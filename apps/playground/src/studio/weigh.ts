/** What the failures in a conversation come to, once the steps after them are known. */
import { isEdit } from "../agent/tools.ts";
import type { Entry } from "./state.ts";

export type StepEntry = Extract<Entry, { kind: "step" }>;

/** The model corrected it, or it looked and measured after it and there was only the scene of before. */
export type Outcome = "fixed" | "blind";

/** `joined` has the steps that say nothing of their own: what failed before them says it. */
export function weigh(log: readonly Entry[]): { outcomes: ReadonlyMap<string, Outcome>; joined: ReadonlySet<string> } {
  const outcomes = new Map<string, Outcome>();
  const joined = new Set<string>();
  /** The failures of this answer that nothing corrected yet. */
  let open: StepEntry[] = [];
  let lastEdit: StepEntry | null = null;
  for (const step of log) {
    if (step.kind === "person") [open, lastEdit] = [[], null];
    if (step.kind !== "step") continue;
    if (step.isEarlier && lastEdit?.state === "failed") {
      joined.add(step.id);
      if (!outcomes.has(lastEdit.id)) outcomes.set(lastEdit.id, "blind");
      continue;
    }
    if (isEdit(step.tool)) lastEdit = step;
    if (step.state === "failed") open.push(step);
    if (step.state !== "done") continue;
    for (const failed of open) if (isFixedBy(failed, step)) outcomes.set(failed.id, "fixed");
    open = open.filter(({ id }) => outcomes.get(id) !== "fixed");
  }
  return { outcomes, joined };
}

/**
 * A script that is in the page and does not run is right once a later one runs. A change that was
 * never made, or a look that failed, needs a step that the model wrote after it knew.
 */
function isFixedBy(failed: StepEntry, step: StepEntry): boolean {
  if (isEdit(failed.tool) ? !isEdit(step.tool) : failed.tool !== step.tool) return false;
  const isInPage = failed.after !== null && failed.after.script !== failed.before.script;
  return step.request > failed.request || (isEdit(failed.tool) && isInPage);
}
