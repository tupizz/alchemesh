/** Names for what a person adds to a script. */

/** The names that a script cannot give away, or that a call needs for itself, as `align(x, min, 0)` does. */
const TAKEN = ["pi", "PI", "true", "True", "false", "False", "x", "y", "z", "min", "center", "max"];
const WORDS = /#[^\n]*|"[^"]*"?|'[^']*'?|\d[\w.]*|[A-Za-z_]\w*/g;

/** `Pé de trás` becomes `Pe_de_tras`. Empty when nothing of it can be in a name. */
export const toName = (written: string): string =>
  written
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\W+/g, "_")
    .replace(/^[\d_]+|_+$/g, "");

/** Every name that the script uses for anything. */
export const namesIn = (script: string): Set<string> => new Set([...TAKEN, ...(script.match(WORDS) ?? [])]);

/** This name, or the next one that is not used. */
export function free(used: ReadonlySet<string>, name: string): string {
  if (!used.has(name)) return name;
  // A longer number is part of the name, because adding one to it changes nothing.
  const [, base, number] = /^(.*?)(?:_(\d{1,9}))?$/.exec(name)!;
  let next = Number(number ?? 1) + 1;
  while (used.has(`${base}_${next}`)) next++;
  return `${base}_${next}`;
}
