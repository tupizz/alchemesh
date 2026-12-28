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

const BREAK = 10;
const ASSIGNED = /^(?:def\s+([A-Za-z_]\w*)|([A-Za-z_]\w*)\s*=(?!=))/;

/** Calls `end` at every line break or `;` that is outside brackets and strings. */
function scan(script: string, end: (at: number, lastCode: number) => void): { open: boolean; lastCode: number } {
  let depth = 0;
  let quote = 0;
  let comment = false;
  let lastCode = 0;
  // A script with a long motion has millions of characters, and this is the page that people draw on.
  for (let i = 0; i < script.length; i++) {
    const c = script.charCodeAt(i);
    if (comment) {
      if (c !== BREAK) continue;
      comment = false;
    } else if (quote) {
      if (c === quote) quote = 0;
      lastCode = i + 1;
      continue;
    } else if (c === 35) {
      comment = true;
      continue;
    }
    if (c === 34 || c === 39) quote = c;
    // ( [ {
    else if (c === 40 || c === 91 || c === 123) depth++;
    // ) ] }
    else if (c === 41 || c === 93 || c === 125) depth = Math.max(0, depth - 1);
    if ((c === BREAK || c === 59) && depth === 0) end(i, lastCode);
    else if (c > 32 ? c < 127 || !/\s/.test(script[i]) : c !== 32 && (c < 9 || c > 13)) lastCode = i + 1;
  }
  return { open: depth > 0 || quote !== 0, lastCode };
}

/** Whether a macro starts here. The name of a part can start with the same letters. */
export const isDefinition = (script: string, from: number): boolean => /^def\s/.test(script.slice(from, from + 4));

/** The last script. Many readers ask about the same one, one after the other. */
let last: { script: string; found: readonly Statement[] } = { script: "", found: [] };

export function statements(script: string): readonly Statement[] {
  if (last.script !== script) last = { script, found: read(script) };
  return last.found;
}

function read(script: string): Statement[] {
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
