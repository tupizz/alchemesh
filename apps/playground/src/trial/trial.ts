/**
 * A few free messages a day, paid by the owner of the site. It is off unless the environment says
 * `NEXT_PUBLIC_FREE_TRIAL=on`, and it refuses whenever it cannot count.
 */
import Anthropic from "@anthropic-ai/sdk";
import { cost, modelOf } from "../agent/models.ts";
import { systemPrompt } from "../agent/prompt.ts";
import { messageRequest } from "../agent/request.ts";
import { readConversation } from "./conversation.ts";
import { GOES_ON, LIMITS } from "./limits.ts";
import { type Admission, type Limits, Meter, type Refusal } from "./meter.ts";
import { TRIAL_MODEL } from "./model.ts";
import { report } from "./report.ts";
import { allowanceOf, type Counters } from "../allowance.ts";
import { untilNextDay } from "../next-day.ts";
import { SENTENCES, type TrialError } from "./sentences.ts";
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
  /** What this server remembers of each address. */
  counters?: Counters;
}

const GATEWAY = "https://ai-gateway.vercel.sh";
const MOST_OUTPUT = 16_000;
/** The instructions and the tools, in bytes. A test compares it with the real ones. */
export const INSTRUCTIONS = 24_000;
/** The most that Claude reads for one image, whatever its size. */
const IMAGE_TOKENS = 4_784;

/**
 * A person can write anything, so each byte of theirs counts as a token. We know our instructions:
 * Haiku 5.5 read 19,758 bytes of them, without the paragraph that only the free trial adds, as
 * 9,196 tokens. That is 0.47 token a byte, and two for every three bytes leaves room above it.
 * Another TRIAL_MODEL needs a new measurement.
 */
const mostTokens = Math.ceil((INSTRUCTIONS * 2) / 3) + LIMITS.text + LIMITS.images * IMAGE_TOKENS;
export const mostExpensive = {
  tokens: mostTokens,
  dollars: cost(TRIAL_MODEL, { input_tokens: 0, cache_creation_input_tokens: mostTokens, cache_read_input_tokens: 0, output_tokens: MOST_OUTPUT }),
};

/** What Claude is told before the conversation. */
export const instructions = (reference: string): string => `${systemPrompt(reference)}

# This conversation

The person is trying the playground for free. Only help with 3D modeling in this playground. To anything else, answer in one sentence that you only build 3D models here.`;

export async function trial(request: Request, env: TrialEnv, { token, reference, after, fetch = globalThis.fetch, counters }: Services): Promise<Response> {
  if (env.NEXT_PUBLIC_FREE_TRIAL !== "on") return refuse(404, "trial_closed", "There is no free trial.");
  if (request.headers.get("sec-fetch-site") !== "same-origin") return refuse(403, "permission_error", "This only answers its own page.");
  const { KV_REST_API_URL: url, KV_REST_API_TOKEN: secret, VERCEL_ENV: environment = "local" } = env;
  if (!token || !url || !secret) {
    const missing = Object.entries({ VERCEL_OIDC_TOKEN: token, KV_REST_API_URL: url, KV_REST_API_TOKEN: secret }).filter(([, value]) => !value);
    console.error("free trial: closed without", missing.map(([name]) => name).join(", "));
    return trialError(503, "trial_closed");
  }

  const read = readConversation(await request.text());
  if (read === "not a conversation") return refuse(400, "invalid_request_error", "This is not a conversation.");
  if ("size" in read) {
    // Only numbers: what people write is theirs.
    console.warn("free trial: too long", JSON.stringify(read.size), "of", JSON.stringify(LIMITS));
    return trialError(413, "trial_too_long");
  }

  const { messages } = read;
  const store = { url, token: secret, environment };

  // Before anything is counted: a server that ends with the visit of a person still has to give back their lock.
  const over = Promise.withResolvers<void>();
  after(over.promise);
  // The day can end while the store counts.
  const now = Date.now();
  const outcome = await ask();
  if (typeof outcome !== "string") return new Response(outcome, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
  over.resolve();
  return REFUSALS[outcome](now);

  /** The answer of Claude as it arrives, or why there is none. */
  async function ask(): Promise<ReadableStream<Uint8Array> | keyof typeof REFUSALS> {
    let told: string;
    try {
      told = instructions(await reference());
    } catch (error) {
      report("reference", error, "did not load");
      return "unavailable";
    }

    let admission: Admission | Refusal;
    try {
      const meter = new Meter(store, limits(env), fetch, after);
      const address = request.headers.get("x-real-ip");
      admission = await meter.admit(address, allowanceOf(address, counters), mostExpensive.dollars, request.headers.has(GOES_ON), now);
    } catch (error) {
      report("counter", error);
      return "unavailable";
    }
    if (typeof admission === "string") return admission;
    const { settle } = admission;

    try {
      const client = new Anthropic({ apiKey: null, authToken: token, baseURL: env.AI_GATEWAY_URL ?? GATEWAY, fetch, maxRetries: 0 });
      const answer = await client.messages.create({ ...messageRequest(modelOf(TRIAL_MODEL).routed, told, messages, MOST_OUTPUT), stream: true }, { signal: request.signal }).asResponse();
      return metered(answer.body!, TRIAL_MODEL, request.signal, (dollars, isAnswered) => settle(dollars ?? mostExpensive.dollars, isAnswered).then(over.resolve));
    } catch (error) {
      const status = error instanceof Anthropic.APIError ? error.status : undefined;
      if (!request.signal.aborted) report("gateway", error);
      // A request that was refused was not charged. One that got lost may have been, and so may one that the gateway did not wait for.
      const isLost = !status || status === 504;
      // A wrong one counts, and so does one that its person stopped.
      await settle(isLost ? mostExpensive.dollars : 0, status === 400 || request.signal.aborted);
      if (status === 400) return "refused";
      return OF_THE_OWNER.includes(status ?? 0) ? "closed" : "unavailable";
    }
  }
}

/** The account of the site has no credit, or is not set up. Trying again does not help. */
const OF_THE_OWNER = [401, 402, 403];

/** A limit that is not a number closes the trial instead of opening it. */
const limit = <T>(value: string | undefined, otherwise: T) => (value === undefined ? otherwise : Number(value) || 0);
/**
 * 80 messages a day last for a month of 18 dollars when one costs up to 0.7 cents. In the last week of December
 * 2026 the gateway charged 0.11 cents for a request, as the mean of 648, and a message takes a few of them.
 */
const limits = (env: TrialEnv): Limits => ({
  perPerson: limit(env.FREE_TRIAL_PER_PERSON, null),
  perDay: limit(env.FREE_TRIAL_PER_DAY, 80),
  dollarsPerMonth: limit(env.FREE_TRIAL_DOLLARS_PER_MONTH, 18),
});

const refuse = (status: number, type: string, message: string, headers: Record<string, string> = {}) =>
  Response.json({ type: "error", error: { type, message } }, { status, headers: { "x-should-retry": "false", ...headers } });
const trialError = (status: number, type: TrialError, headers?: Record<string, string>) => refuse(status, type, SENTENCES[type], headers);
/** The counters start again at midnight in UTC. */
const untilTomorrow = (now: number) => ({ "retry-after": String(Math.ceil(untilNextDay(now) / 1000)) });
const REFUSALS: Record<Refusal | "closed" | "unavailable" | "refused", (now: number) => Response> = {
  busy: () => trialError(429, "trial_busy"),
  network: () => trialError(429, "trial_too_many"),
  person: (now) => trialError(429, "trial_person_used_up", untilTomorrow(now)),
  day: (now) => trialError(429, "trial_day_used_up", untilTomorrow(now)),
  month: () => trialError(429, "trial_month_used_up"),
  closed: () => trialError(503, "trial_closed"),
  unavailable: () => trialError(503, "trial_unavailable"),
  refused: () => trialError(400, "trial_refused"),
};
