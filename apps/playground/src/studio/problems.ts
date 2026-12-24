import { AgentError } from "../agent/agent.ts";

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

/** What the free trial answers, by the type of its error. */
const TRIAL: Record<string, Problem> = {
  trial_day_used_up: { text: "The free messages of today are used up.", fix: "connect" },
  trial_month_used_up: { text: "The free messages of this month are used up.", fix: "connect" },
  trial_closed: { text: "The free trial is closed right now.", fix: "connect" },
  trial_busy: { text: "Your last message is still being answered.", fix: "retry" },
  trial_too_long: { text: "This conversation got too long for the free trial. The next one starts from your script.", fix: "retry" },
};

/** Turns an error from the API into words. `null` means that the person stopped it. */
export async function explain(error: unknown, stopped: boolean, { maker, provider }: Asked): Promise<Problem | null> {
  if (stopped) return null;
  if (error instanceof AgentError) return agentProblem(error.reason, maker);
  const service = provider ?? "Alchemesh";
  const { APIConnectionError, APIError } = await import("@anthropic-ai/sdk");
  if (error instanceof APIConnectionError || !(error instanceof APIError)) return { text: `The connection to ${service} was lost.`, fix: "retry" };
  const trial = TRIAL[error.type ?? ""];
  if (trial && !provider) return trial;
  switch (error.status) {
    case 401:
      return { text: `${service} did not accept this key.`, fix: "connect" };
    case 402:
      return { text: "This key has no credit left.", fix: "connect" };
    case 403:
      return { text: "This key is not allowed to use this model.", fix: "connect" };
    case 404:
      return { text: "This key has no access to this model. Choose another one.", fix: null };
    case 429: {
      const seconds = Number(error.headers?.get("retry-after"));
      return { text: seconds ? `Rate limit reached. Try again in ${seconds} seconds.` : "Rate or spend limit reached for this key.", fix: "retry" };
    }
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
