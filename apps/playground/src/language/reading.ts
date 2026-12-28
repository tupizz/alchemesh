/** Takes the calls, lists and steps of a script apart. Like `statements.ts`, it only finds boundaries. */

export interface Range {
  from: number;
  to: number;
}

/** `from` is where the value starts, and `start` is where the name before it does. */
export interface Argument extends Range {
  start: number;
  name: string | null;
  text: string;
}

/** One stage of `shape | step | step`. */
export interface Step extends Range {
  name: string | null;
  args: Argument[];
}

export const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

export function call(script: string, { from, to }: Range): Pick<Step, "name" | "args"> {
  const [head, name] = /^([A-Za-z_]\w*)\s*\(/.exec(script.slice(from, to)) ?? [];
  if (!head) return { name: null, args: [] };
  const inside = { from: from + head.length, to: to - 1 };
  // `f(a) + g(b)` starts and ends like a call but is not one.
  if (script[to - 1] !== ")" || closing(script, inside.from, to) !== to - 1) return { name: null, args: [] };
  const args = split(script, inside, ",").map((range): Argument => {
    const [prefix, key] = /^([A-Za-z_]\w*)\s*=(?!=)\s*/.exec(script.slice(range.from, range.to)) ?? [""];
    const from = range.from + prefix.length;
    return { name: key ?? null, start: range.from, from, to: range.to, text: script.slice(from, range.to) };
  });
  return { name, args };
}

export function tuple(script: string, { from, to }: Range): Range[] | null {
  if (script[from] !== "(" || closing(script, from + 1, to) !== to - 1) return null;
  const items = split(script, { from: from + 1, to: to - 1 }, ",");
  return items.length > 1 ? items : null;
}

/** The pieces between separators, without the spaces and comments around them. */
export function split(script: string, range: Range, separator: string): Range[] {
  const pieces: Range[] = [];
  let { from } = range;
  let to = from;
  const close = () => {
    const start = skipSpace(script, from);
    if (start < to) pieces.push({ from: start, to });
  };
  walk(script, range, (at, c) => {
    if (c === separator) {
      close();
      from = to = at + 1;
    } else if (!/\s/.test(c)) to = at + 1;
  });
  close();
  return pieces;
}

/**
 * Calls `visit` for each character that is outside brackets and comments. A bracket counts, a
 * string counts as one character, and `depth` is -1 at the bracket that closes the range.
 */
export function walk(script: string, { from, to }: Range, visit: (at: number, char: string, depth: number) => boolean | void): void {
  let depth = 0;
  for (let i = from; i < to; i++) {
    const c = script[i];
    if (c === "#") {
      while (i + 1 < to && script[i + 1] !== "\n") i++;
      continue;
    }
    if (c === '"' || c === "'") while (++i < to && script[i] !== c);
    if (")]}".includes(c)) depth--;
    if (depth <= 0 && visit(i, c, depth)) return;
    if ("([{".includes(c)) depth++;
  }
}

export function closing(script: string, from: number, to: number): number {
  let found = -1;
  walk(script, { from, to }, (at, _, depth) => {
    if (depth === 0) return false;
    found = at;
    return true;
  });
  return found;
}

export function skipSpace(script: string, from: number): number {
  return from + (/^(?:\s|#[^\n]*(?:\n|$))*/.exec(script.slice(from))?.[0].length ?? 0);
}
