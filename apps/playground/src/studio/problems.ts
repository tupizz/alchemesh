import { AgentError } from "../agent/agent.ts";

export interface Problem {
  text: string;
  /** What the person can do about it. */
  fix: "key" | "retry" | null;
}

const AGENT: Record<AgentError["reason"], Problem> = {
  refusal: { text: "Claude declined this request.", fix: null },
  length: { text: "The answer was too long and was cut. Ask for it in smaller steps.", fix: null },
  steps: { text: "Claude stopped after 24 steps. Send a message to go on.", fix: null },
  input: { text: "Claude sent a change that could not be read.", fix: "retry" },
};

/** Turns an error from the API into words. `null` means that the person stopped it. */
export async function explain(error: unknown, stopped: boolean): Promise<Problem | null> {
  if (stopped) return null;
  if (error instanceof AgentError) return AGENT[error.reason];
  const { APIConnectionError, APIError } = await import("@anthropic-ai/sdk");
  if (error instanceof APIConnectionError) return { text: "The connection to Anthropic was lost.", fix: "retry" };
  if (!(error instanceof APIError)) return { text: "The connection to Anthropic was lost.", fix: "retry" };
  const type: string | null = error.type;
  if (type === "trial_used_up") return { text: "The free messages of today are used up. Use your own key to go on.", fix: "key" };
  if (type === "trial_closed") return { text: "The free trial is closed right now. Use your own key to go on.", fix: "key" };
  switch (error.status) {
    case 401:
      return { text: "Anthropic did not accept this key.", fix: "key" };
    case 402:
      return { text: "This key has no credit left.", fix: "key" };
    case 403:
      return { text: "This key is not allowed to use this model.", fix: "key" };
    case 404:
      return { text: "This key has no access to this model. Choose another one.", fix: null };
    case 429: {
      const seconds = Number(error.headers?.get("retry-after"));
      return { text: seconds ? `Rate limit reached. Try again in ${seconds} seconds.` : "Rate or spend limit reached for this key.", fix: "retry" };
    }
    case 529:
      return { text: "Claude is overloaded right now.", fix: "retry" };
    case undefined:
      return { text: "Claude stopped in the middle of the answer.", fix: "retry" };
    default:
      return error.status >= 500
        ? { text: "Anthropic had a problem with this request.", fix: "retry" }
        : { text: `Anthropic refused the request: ${error.message}`, fix: null };
  }
}
