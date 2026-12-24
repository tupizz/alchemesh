/**
 * A few free messages a day, paid by the owner of the site. It is off unless the environment says
 * `NEXT_PUBLIC_FREE_TRIAL=on`, and it refuses whenever it cannot count.
 */
import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { systemPrompt } from "../agent/prompt.ts";
import { messageRequest } from "../agent/request.ts";
import { TRIAL_MODEL } from "./model.ts";

export interface TrialEnv {
  NEXT_PUBLIC_FREE_TRIAL?: string;
  ANTHROPIC_API_KEY?: string;
  /** An Upstash Redis, with the names that Vercel gives to its variables. */
  KV_REST_API_URL?: string;
  KV_REST_API_TOKEN?: string;
  /** Requests to Claude, not messages: one message of a person takes about four. */
  FREE_TRIAL_PER_PERSON?: string;
  FREE_TRIAL_PER_DAY?: string;
}

const PER_PERSON = 30;
const PER_DAY = 200;
const MAX_TOKENS = 16_000;
const MAX_BYTES = 1_000_000;
const TWO_DAYS = 172_800;

export async function trial(request: Request, env: TrialEnv, reference: () => Promise<string>, fetch = globalThis.fetch): Promise<Response> {
  if (env.NEXT_PUBLIC_FREE_TRIAL !== "on") return refuse(404, "not_found_error", "There is no free trial.");
  if (request.headers.get("sec-fetch-site") !== "same-origin") return refuse(403, "permission_error", "This only answers its own page.");
  const { ANTHROPIC_API_KEY: apiKey, KV_REST_API_URL: url, KV_REST_API_TOKEN: token } = env;
  if (!apiKey || !url || !token) return closed();

  const text = await request.text();
  if (text.length > MAX_BYTES) return refuse(413, "request_too_large", "This conversation is too long for the free trial.");
  const messages = readMessages(text);
  if (!messages) return refuse(400, "invalid_request_error", "There are no messages.");

  try {
    const count = counter(url, token, fetch);
    const day = new Date().toISOString().slice(0, 10);
    const address = request.headers.get("x-real-ip") ?? "unknown";
    const person = createHash("sha256").update(`${day} ${token} ${address}`).digest("hex").slice(0, 32);
    // A person over their limit does not use up the day of the others.
    if ((await count(`trial:${day}:${person}`)) > limit(env.FREE_TRIAL_PER_PERSON, PER_PERSON)) return usedUp();
    if ((await count(`trial:${day}`)) > limit(env.FREE_TRIAL_PER_DAY, PER_DAY)) return usedUp();

    const client = new Anthropic({ apiKey, fetch, maxRetries: 0 });
    const upstream = await client.messages
      .create({ ...messageRequest(TRIAL_MODEL, systemPrompt(await reference()), messages, MAX_TOKENS), stream: true }, { signal: request.signal })
      .asResponse();
    return new Response(upstream.body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  } catch (error) {
    // What went wrong with the owner's account or with the counter is not for the visitor.
    console.error("free trial:", error instanceof Anthropic.APIError ? `Anthropic answered ${error.status}` : (error as Error).name);
    return closed();
  }
}

function readMessages(text: string): Anthropic.MessageParam[] | null {
  try {
    const { messages } = JSON.parse(text);
    return Array.isArray(messages) && messages.length > 0 ? messages : null;
  } catch {
    return null;
  }
}

/** A limit that is not a number closes the trial instead of opening it. */
const limit = (value: string | undefined, otherwise: number) => (value === undefined ? otherwise : Number(value) || 0);

function counter(url: string, token: string, fetch: typeof globalThis.fetch) {
  return async (key: string): Promise<number> => {
    const body = JSON.stringify([["INCR", key], ["EXPIRE", key, TWO_DAYS]]);
    const response = await fetch(`${url}/pipeline`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body });
    const [{ result }] = (await response.json()) as [{ result?: unknown }];
    if (typeof result !== "number") throw new Error("The counter did not answer with a number.");
    return result;
  };
}

const refuse = (status: number, type: string, message: string) => Response.json({ type: "error", error: { type, message } }, { status, headers: { "x-should-retry": "false" } });
const closed = () => refuse(503, "trial_closed", "The free trial is closed right now.");
const usedUp = () => refuse(429, "trial_used_up", "The free messages of today are used up.");
