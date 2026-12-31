/** What the steps in a conversation come to, once the ones after them are known. */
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
    // What an agent beside the page did says nothing about the answer of the chat.
    if (step.kind !== "step" || step.by) continue;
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

/** The work on a message that ended, as one line. */
export interface Folded {
  /** The line that stands for it. */
  id: string;
  steps: number;
  /** What the line hides. A failure that stayed is not in it, and neither are the words of the model. */
  hides: ReadonlySet<string>;
}

/** One line in the place of another one would only hide it. */
const FEWEST = 2;

export function fold(log: readonly Entry[], { outcomes, joined }: ReturnType<typeof weigh>): Folded[] {
  return log.flatMap((work, at) => {
    if (work.kind !== "work" || work.seconds === null) return [];
    const end = log.findIndex(({ kind }, i) => i > at && kind === "person");
    const all = log.slice(at, end < 0 ? undefined : end).filter((entry) => !joined.has(entry.id) && !(entry.kind === "step" && entry.by));
    const steps = all.filter((entry) => entry.kind === "step");
    const hidden = all.filter((entry) => entry.kind === "thinking" || (entry.kind === "step" && (entry.state === "done" || outcomes.get(entry.id) === "fixed")));
    return steps.length && hidden.length >= FEWEST ? [{ id: work.id, steps: steps.length, hides: new Set(hidden.map(({ id }) => id)) }] : [];
  });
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
