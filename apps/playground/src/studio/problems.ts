import { SENTENCES, type TrialError } from "../trial/sentences.ts";
import { AgentError } from "../agent/agent.ts";
import { loadClient } from "../agent/providers.ts";
import { EngineError } from "../engine/engine.ts";
import { MAX_REQUESTS } from "../agent/request.ts";
import type { Stays } from "./built.ts";

export interface Problem {
  text: string;
  /** What the person can do about it. */
  fix: "connect" | "retry" | null;
}

/** Who was asked, in the words of the person, and what came of it. */
export interface Asked {
  maker: string;
  /** `null` for the free trial. */
  provider: string | null;
  /** The script that is on the page now. `null` when there is nothing to say about it. */
  stays?: Stays | null;
}

const SCENE: Record<Stays, string> = {
  version: "but the last version that worked stays",
  lines: "but the parts that were finished stay",
  before: "so the scene is as it was before your message",
};

/** The first sentence says why the answer ended, and what is on the page after it. */
const withScene = (text: string, stays: Stays | null) => (stays ? text.replace(/\.(?=\s|$)/, `, ${SCENE[stays]}.`) : text);

const agentProblem = (reason: AgentError["reason"], maker: string): Problem =>
  ({
    refusal: { text: `${maker} declined this request.`, fix: null },
    length: { text: "The answer was too long and was cut. Ask for it in smaller steps.", fix: null },
    steps: { text: `${maker} stopped after ${MAX_REQUESTS} steps. Send a message to go on.`, fix: null },
    script: { text: "The last script did not run.", fix: null },
    input: { text: `${maker} sent a change that could not be read.`, fix: "retry" as const },
  })[reason];

/** What a person can do when the free trial does not answer. */
const TRIAL_FIXES: Record<TrialError, Problem["fix"]> = {
  trial_person_used_up: "connect",
  trial_day_used_up: "connect",
  trial_month_used_up: "connect",
  trial_closed: "connect",
  trial_too_long: "connect",
  // The same conversation would be refused again, and an account starts a new one.
  trial_refused: "connect",
  trial_unavailable: "retry",
  trial_too_many: "connect",
  trial_busy: "retry",
};
/** By the type of its error. */
const TRIAL: Record<string, Problem> = Object.fromEntries(Object.entries(SENTENCES).map(([type, text]) => [type, { text, fix: TRIAL_FIXES[type as TrialError] }]));

export const lost = (service: string): Problem => ({ text: `The connection to ${service} was lost.`, fix: "retry" });

/** The words about a file of this page that the network lost, or `null` for another error. */
export function explainLostFile(error: unknown, next = "Copy the link to your scene to keep it, then reload the page."): Problem | null {
  if ((error as { name?: unknown } | null)?.name !== "ChunkLoadError") return null;
  // Without a network there would be no page after that.
  return navigator.onLine === false ? lost("Alchemesh") : { text: `Part of this page did not arrive. ${next}`, fix: "retry" };
}

const MINUTE = 60_000;

/** When it works again, on the clock of whoever reads it. */
function comesBack(seconds: number, locale?: string): string {
  const now = new Date();
  // The answer took a moment to arrive, and the counters start again at a full minute.
  const then = new Date(Math.round((now.getTime() + seconds * 1000) / MINUTE) * MINUTE);
  const day = then.getDate() === now.getDate() ? "" : "tomorrow ";
  return ` They come back ${day}at ${then.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}.`;
}

/** Says how an answer ended. `null` means that the person stopped it, and that there is nothing to say about the scene. */
export async function explain(error: unknown, stopped: boolean, asked: Asked, locale?: string): Promise<Problem | null> {
  const { stays = null } = asked;
  if (stopped) return stays && { text: withScene("You stopped the answer.", stays), fix: null };
  const { text, fix } = await reason(error, asked, locale);
  return { text: withScene(text, stays), fix };
}

async function reason(error: unknown, { maker, provider }: Asked, locale?: string): Promise<Problem> {
  if (error instanceof AgentError) return agentProblem(error.reason, maker);
  if (error instanceof EngineError) return { text: error.message, fix: "retry" };
  // The client itself may be what did not arrive.
  const missing = explainLostFile(error);
  if (missing) return missing;
  const service = provider ?? "Alchemesh";
  const api = await loadClient();
  if (error instanceof api.APIConnectionError) return lost(service);
  if (!(error instanceof api.APIError)) {
    // The client also has its own error for an answer that ends before its time.
    if (error instanceof api.AnthropicError) return lost(service);
    console.error(error);
    return { text: "Something went wrong in Alchemesh.", fix: "retry" };
  }
  // Claude can also say it inside an answer, which has another status.
  const isOverloaded = error.type === "overloaded_error";
  const trial = TRIAL[isOverloaded ? "trial_unavailable" : (error.type ?? "")];
  const seconds = Number(error.headers?.get("retry-after"));
  if (trial && !provider) return seconds ? { ...trial, text: trial.text + comesBack(seconds, locale) } : trial;
  switch (isOverloaded ? 529 : error.status) {
    case 401:
      return { text: `${service} did not accept this key.`, fix: "connect" };
    case 402:
      return { text: "This key has no credit left.", fix: "connect" };
    case 403:
      return { text: "This key is not allowed to use this model.", fix: "connect" };
    case 404:
      return { text: "This key has no access to this model. Choose another one.", fix: null };
    case 429:
      return { text: seconds ? `Rate limit reached. Try again in ${seconds} seconds.` : "Rate or spend limit reached for this key.", fix: "retry" };
    case 529:
      return { text: `${maker} is overloaded right now.`, fix: "retry" };
    case undefined:
      return { text: `${maker} stopped in the middle of the answer.`, fix: "retry" };
    default:
      return error.status >= 500
        ? { text: `${service} had a problem with this request.`, fix: "retry" }
        : { text: `${service} refused the request: ${error.message}`, fix: null };
  }
}
