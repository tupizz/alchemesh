import type { ChangeSet } from "@codemirror/state";

export interface Difference {
  from: number;
  to: number;
  insert: string;
}

/** The one piece to replace in `before` to get `after`. */
export function difference(before: string, after: string): Difference {
  const shorter = Math.min(before.length, after.length);
  let from = 0;
  while (from < shorter && before[from] === after[from]) from++;
  // Half of a character is none.
  if (/[\uD800-\uDBFF]/.test(before[from - 1] ?? "")) from--;
  let end = 0;
  while (end < shorter - from && before.at(-1 - end) === after.at(-1 - end)) end++;
  if (end && /[\uDC00-\uDFFF]/.test(before.at(-end)!)) end--;
  return { from, to: before.length - end, insert: after.slice(from, after.length - end) };
}

/** The text with these pieces replaced. They are in order, and count in the text as it is. */
export function replaceAll(text: string, pieces: readonly Difference[]): string {
  let at = 0;
  let made = "";
  for (const { from, to, insert } of pieces) {
    made += text.slice(at, from) + insert;
    at = to;
  }
  return made + text.slice(at);
}

/** The same as the editor says it. */
export function piecesOf(changes: ChangeSet): Difference[] {
  const pieces: Difference[] = [];
  changes.iterChanges((from, to, _from, _to, insert) => void pieces.push({ from, to, insert: insert.toString() }));
  return pieces;
}

export type Replaced = { script: string } | { error: string };

/** Replaces text that must appear exactly once, so that an edit never lands in the wrong place. */
export function replaceOnce(script: string, oldText: string, newText: string, field = "old_text"): Replaced {
  const times = oldText ? script.split(oldText).length - 1 : 0;
  if (times === 0) return { error: `${field} is not in the script. Copy it exactly, with its spaces.` };
  if (times > 1) return { error: `${field} appears ${times} times. Include more of the text around it.` };
  const at = script.indexOf(oldText);
  return { script: script.slice(0, at) + newText + script.slice(at + oldText.length) };
}
