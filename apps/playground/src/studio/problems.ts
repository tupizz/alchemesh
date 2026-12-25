import { SENTENCES, type TrialError } from "../trial/sentences.ts";
import { AgentError } from "../agent/agent.ts";
import { loadClient } from "../agent/providers.ts";

export interface Problem {
  text: string;
  /** What the person can do about it. */
  fix: "connect" | "retry" | null;
}

/** Who was asked, in the words of the person. */
export interface Asked {
  maker: string;
  /** `null` for the free trial. */
  provider: string | null;
}

const agentProblem = (reason: AgentError["reason"], maker: string): Problem =>
  ({
    refusal: { text: `${maker} declined this request.`, fix: null },
    length: { text: "The answer was too long and was cut. Ask for it in smaller steps.", fix: null },
    steps: { text: `${maker} stopped after 24 steps. Send a message to go on.`, fix: null },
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
  trial_busy: "retry",
};
/** By the type of its error. */
const TRIAL: Record<string, Problem> = Object.fromEntries(Object.entries(SENTENCES).map(([type, text]) => [type, { text, fix: TRIAL_FIXES[type as TrialError] }]));

const MINUTE = 60_000;

/** When it works again, on the clock of whoever reads it. */
function comesBack(seconds: number, locale?: string): string {
  const now = new Date();
  // The answer took a moment to arrive, and the counters start again at a full minute.
  const then = new Date(Math.round((now.getTime() + seconds * 1000) / MINUTE) * MINUTE);
  const day = then.getDate() === now.getDate() ? "" : "tomorrow ";
  return ` They come back ${day}at ${then.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}.`;
}

/** Turns an error from the API into words. `null` means that the person stopped it. */
export async function explain(error: unknown, stopped: boolean, { maker, provider }: Asked, locale?: string): Promise<Problem | null> {
  if (stopped) return null;
  if (error instanceof AgentError) return agentProblem(error.reason, maker);
  const service = provider ?? "Alchemesh";
  // Without a network the client itself may be what did not arrive.
  const api = await loadClient().catch(() => null);
  if (!api || error instanceof api.APIConnectionError || !(error instanceof api.APIError)) return { text: `The connection to ${service} was lost.`, fix: "retry" };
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
