/** What changed between two scripts, line by line. */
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

/** Leaves two lines around each change. `null` is a gap. */
export function shorten(rows: Row[], around = 2): (Row | null)[] {
  const near = rows.map((_, at) => rows.slice(Math.max(0, at - around), at + around + 1).some(({ kind }) => kind !== "same"));
  return rows.flatMap((row, at) => (near[at] ? [row] : at === 0 || near[at - 1] ? [null] : []));
}
