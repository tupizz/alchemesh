/** What changed between two scripts, line by line. */
import { type Difference, difference } from "./replace.ts";
import { wholes } from "./values.ts";

export interface Row {
  kind: "same" | "added" | "removed";
  text: string;
}

/** More comparisons than this take long to see, and longer to do. */
const MOST = 2_000_000;

export function diff(before: string, after: string): Row[] {
  const [a, b] = [before.split("\n"), after.split("\n")];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const same = (lines: string[]) => lines.map((text): Row => ({ kind: "same", text }));
  return [...same(a.slice(0, start)), ...middle(a.slice(start, a.length - end), b.slice(start, b.length - end)), ...same(a.slice(a.length - end))];
}

/** Keeps the longest run of lines that both have, in order. */
function middle(a: string[], b: string[]): Row[] {
  const removed = (text: string): Row => ({ kind: "removed", text });
  const added = (text: string): Row => ({ kind: "added", text });
  if (a.length * b.length > MOST) return [...a.map(removed), ...b.map(added)];
  // common[i][j]: how many lines `a` from i and `b` from j share.
  const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const rows: Row[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      rows.push({ kind: "same", text: a[i++] });
      j++;
    } else if (j === b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) rows.push(removed(a[i++]));
    else rows.push(added(b[j++]));
  }
  return rows;
}

/**
 * The pieces to replace in `before` to get `after`, in order. The lines that stay are in none of them, so
 * what somebody else changes there at the same time stays too. A value is in one piece or in none.
 */
export function differences(before: string, after: string): Difference[] {
  const rows = diff(before, after);
  if (!rows.some(({ kind }) => kind === "same")) return before === after ? [] : oneByOne(0, before, after);
  const pieces: Difference[] = [];
  let at = 0;
  for (let i = 0; i < rows.length; ) {
    if (rows[i].kind === "same") {
      at += rows[i++].text.length + 1;
      continue;
    }
    const lines: Record<"removed" | "added", string[]> = { removed: [], added: [] };
    for (; i < rows.length && rows[i].kind !== "same"; i++) lines[rows[i].kind as "removed" | "added"].push(rows[i].text);
    const { removed, added } = lines;
    if (removed.length && added.length) pieces.push(...oneByOne(at, removed.join("\n"), added.join("\n")));
    else {
      // Whole lines come and go with the end of one: their own, or that of the line before when they are the last.
      const text = [...removed, ...added].join("\n");
      const isLast = i === rows.length;
      const from = isLast ? at - 1 : at;
      const whole = isLast ? `\n${text}` : `${text}\n`;
      pieces.push(removed.length ? { from, to: from + whole.length, insert: "" } : { from, to: from, insert: whole });
    }
    at += removed.reduce((sum, line) => sum + line.length + 1, 0);
  }
  return pieces;
}

/** Lines that take the place of as many others change each on its own. */
function oneByOne(at: number, before: string, after: string): Difference[] {
  const [a, b] = [before.split("\n"), after.split("\n")];
  const between = (old: string, now: string, by: number) => wholes(old, now).map(({ from, to, insert }) => ({ from: from + by, to: to + by, insert }));
  const all = difference(before, after);
  if (a.length !== b.length || (all.from === 0 && all.to === before.length)) return between(before, after, at);
  let start = at;
  return a.flatMap((line, i) => {
    const piece = line === b[i] ? [] : between(line, b[i], start);
    start += line.length + 1;
    return piece;
  });
}

/** Leaves two lines around each change. `null` is a gap. */
export function shorten(rows: Row[], around = 2): (Row | null)[] {
  const near = rows.map((_, at) => rows.slice(Math.max(0, at - around), at + around + 1).some(({ kind }) => kind !== "same"));
  return rows.flatMap((row, at) => (near[at] ? [row] : at === 0 || near[at - 1] ? [null] : []));
}
