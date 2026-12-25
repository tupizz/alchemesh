/**
 * A few free messages a day, paid by the owner of the site. It is off unless the environment says
 * `NEXT_PUBLIC_FREE_TRIAL=on`, and it refuses whenever it cannot count.
 */
import Anthropic from "@anthropic-ai/sdk";
import { cost, modelOf } from "../agent/models.ts";
import { goesOn, systemPrompt } from "../agent/prompt.ts";
import { messageRequest } from "../agent/request.ts";
import { readConversation } from "./conversation.ts";
import { LIMITS } from "./limits.ts";
import { type Limits, Meter, type Refusal } from "./meter.ts";
import { TRIAL_MODEL } from "./model.ts";
import { metered } from "./usage.ts";

export interface TrialEnv {
  NEXT_PUBLIC_FREE_TRIAL?: string;
  /** An Upstash Redis, with the names that Vercel gives to its variables. */
  KV_REST_API_URL?: string;
  KV_REST_API_TOKEN?: string;
  /** Production and previews share the store, and count apart. */
  VERCEL_ENV?: string;
  /** Messages of a person. The requests that the model needs for one of them do not count. */
  FREE_TRIAL_PER_PERSON?: string;
  FREE_TRIAL_PER_DAY?: string;
  FREE_TRIAL_DOLLARS_PER_MONTH?: string;
  /** Another address for the tests. */
  AI_GATEWAY_URL?: string;
}

export interface Services {
  /** The token of the site for the AI Gateway of Vercel. */
  token: string | null;
  reference: () => Promise<string>;
  /** Keeps the server awake for work that goes on after the answer. */
  after: (work: Promise<unknown>) => void;
  fetch?: typeof globalThis.fetch;
}

const GATEWAY = "https://ai-gateway.vercel.sh";
const MOST_OUTPUT = 16_000;
/** The instructions and the tools, in bytes. A test compares it with the real ones. */
export const INSTRUCTIONS = 20_000;
/** The most that Claude reads for one image, whatever its size. */
const IMAGE_TOKENS = 4_784;

/** Every byte counts as a token, although about three make one. */
const mostTokens = INSTRUCTIONS + LIMITS.text + LIMITS.images * IMAGE_TOKENS;
export const mostExpensive = {
  tokens: mostTokens,
  dollars: cost(TRIAL_MODEL, { input_tokens: 0, cache_creation_input_tokens: mostTokens, cache_read_input_tokens: 0, output_tokens: MOST_OUTPUT }),
};

/** What Claude is told before the conversation. */
export const instructions = (reference: string): string => `${systemPrompt(reference)}

# This conversation

The person is trying the playground for free. Only help with 3D modeling in this playground. To anything else, answer in one sentence that you only build 3D models here.`;

export async function trial(request: Request, env: TrialEnv, { token, reference, after, fetch = globalThis.fetch }: Services): Promise<Response> {
  if (env.NEXT_PUBLIC_FREE_TRIAL !== "on") return refuse(404, "trial_closed", "There is no free trial.");
  if (request.headers.get("sec-fetch-site") !== "same-origin") return refuse(403, "permission_error", "This only answers its own page.");
  const { KV_REST_API_URL: url, KV_REST_API_TOKEN: secret, VERCEL_ENV: environment = "local" } = env;
  if (!token || !url || !secret) return closed();

  const read = readConversation(await request.text());
  if (read === "not a conversation") return refuse(400, "invalid_request_error", "This is not a conversation.");
  if ("size" in read) {
    // Only numbers: what people write is theirs.
    console.warn("free trial: too long", JSON.stringify(read.size), "of", JSON.stringify(LIMITS));
    return refuse(413, "trial_too_long", "This conversation is too long for the free trial.");
  }

  try {
    const meter = new Meter({ url, token: secret, environment }, limits(env), fetch);
    const admission = await meter.admit(request.headers.get("x-real-ip"), mostExpensive.dollars, goesOn(read.messages));
    if (typeof admission === "string") return REFUSALS[admission]();

    let answer: Response;
    try {
      const client = new Anthropic({ apiKey: null, authToken: token, baseURL: env.AI_GATEWAY_URL ?? GATEWAY, fetch, maxRetries: 0 });
      answer = await client.messages
        .create({ ...messageRequest(modelOf(TRIAL_MODEL).routed, instructions(await reference()), read.messages, MOST_OUTPUT), stream: true }, { signal: request.signal })
        .asResponse();
    } catch (error) {
      // A request that was refused was not charged. One that got lost may have been.
      await admission.settle(error instanceof Anthropic.APIError && error.status ? 0 : mostExpensive.dollars);
      throw error;
    }
    const settled = Promise.withResolvers<void>();
    after(settled.promise);
    const stream = metered(answer.body!, TRIAL_MODEL, (dollars) => {
      const work = admission.settle(dollars ?? mostExpensive.dollars).catch(report);
      settled.resolve(work);
      return work;
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  } catch (error) {
    report(error);
    return closed();
  }
}

/** What went wrong with the owner's account or with the counter is not for the visitor. */
function report(error: unknown): void {
  console.error("free trial:", error instanceof Anthropic.APIError ? `the gateway answered ${error.status}` : (error as Error).name);
}

/** A limit that is not a number closes the trial instead of opening it. */
const limit = (value: string | undefined, otherwise: number) => (value === undefined ? otherwise : Number(value) || 0);
/** A new scene costs about 0.6 cents, so 80 messages a day last for a month of 18 dollars. */
const limits = (env: TrialEnv): Limits => ({
  perPerson: limit(env.FREE_TRIAL_PER_PERSON, 10),
  perDay: limit(env.FREE_TRIAL_PER_DAY, 80),
  dollarsPerMonth: limit(env.FREE_TRIAL_DOLLARS_PER_MONTH, 18),
});

const DAY_SECONDS = 86_400;
const refuse = (status: number, type: string, message: string, headers: Record<string, string> = {}) =>
  Response.json({ type: "error", error: { type, message } }, { status, headers: { "x-should-retry": "false", ...headers } });
const closed = () => refuse(503, "trial_closed", "The free trial is closed right now.");
/** The counters start again at midnight in UTC. */
const untilTomorrow = () => ({ "retry-after": String(Math.ceil(DAY_SECONDS - ((Date.now() / 1000) % DAY_SECONDS))) });
const REFUSALS: Record<Refusal, () => Response> = {
  busy: () => refuse(429, "trial_busy", "Your last message is still being answered."),
  person: () => refuse(429, "trial_person_used_up", "You used your free messages for today.", untilTomorrow()),
  day: () => refuse(429, "trial_day_used_up", "The free messages for everyone are used up for today.", untilTomorrow()),
  month: () => refuse(429, "trial_month_used_up", "The free messages of this month are used up."),
};
