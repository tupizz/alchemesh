import type { ModelId } from "../agent/models.ts";

/** The model that the owner of the site pays for. */
export const TRIAL_MODEL: ModelId = "claude-haiku-5-5";

/** Next.js writes the variable into the page when it builds it. */
export const HAS_TRIAL = process.env.NEXT_PUBLIC_FREE_TRIAL === "on";
