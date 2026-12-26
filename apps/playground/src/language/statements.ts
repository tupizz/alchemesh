/**
 * Where each statement of an Alchemesh script starts and ends.
 *
 * This is not a parser. The engine reads the language; this only finds boundaries, so that the
 * page can run the finished lines of a script that is still being written, and can link a part to
 * the text that made it.
 */
export interface Statement {
  /** The name on the left of `=`, or the macro after `def`. */
  name: string | null;
  from: number;
  /** One past the last character, without trailing spaces or comments. */
  to: number;
}

const ASSIGNED = /^(?:def\s+([A-Za-z_]\w*)|([A-Za-z_]\w*)\s*=(?!=))/;

/** Calls `end` at every line break or `;` that is outside brackets and strings. */
function scan(script: string, end: (at: number, lastCode: number) => void): { open: boolean; lastCode: number } {
  let depth = 0;
  let quote = "";
  let comment = false;
  let lastCode = 0;
  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    if (comment) {
      if (c !== "\n") continue;
      comment = false;
    } else if (quote) {
      if (c === quote) quote = "";
      lastCode = i + 1;
      continue;
    } else if (c === "#") {
      comment = true;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    if ((c === "\n" || c === ";") && depth === 0) end(i, lastCode);
    else if (!/\s/.test(c)) lastCode = i + 1;
  }
  return { open: depth > 0 || quote !== "", lastCode };
}

/** Whether a macro starts here. The name of a part can start with the same letters. */
export const isDefinition = (script: string, from: number): boolean => /^def\s/.test(script.slice(from, from + 4));

export function statements(script: string): Statement[] {
  const found: Statement[] = [];
  let start = 0;
  const close = (at: number, lastCode: number) => {
    if (lastCode > start) {
      const lead = script.slice(start, lastCode).match(/^(?:\s|#[^\n]*(?:\n|$))*/)?.[0].length ?? 0;
      const from = start + lead;
      const previous = found.at(-1);
      if (script[from] === "|" && previous) previous.to = lastCode;
      else {
        const match = ASSIGNED.exec(script.slice(from, lastCode));
        found.push({ name: match?.[1] ?? match?.[2] ?? null, from, to: lastCode });
      }
    }
    start = at + 1;
  };
  const { lastCode } = scan(script, close);
  close(script.length, lastCode);
  return found;
}

/** A line without its comment and the spaces around it. */
export const codeOf = (line: string): string => line.slice(0, scan(line, () => {}).lastCode).trim();

/** The longest beginning of the script that ends with a finished line. */
export function runnablePrefix(script: string): string {
  let to = 0;
  scan(script, (at) => {
    to = at + 1;
  });
  return script.slice(0, to);
}
