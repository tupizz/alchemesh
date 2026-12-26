/** Names for what a person adds to a script. */

/** The names that a script cannot give away, or that stop meaning an axis. */
const TAKEN = ["pi", "PI", "true", "True", "false", "False", "x", "y", "z"];
const WORDS = /#[^\n]*|"[^"]*"?|'[^']*'?|\d[\w.]*|[A-Za-z_]\w*/g;

/** `Pé de trás` becomes `Pe_de_tras`. Empty when nothing of it can be in a name. */
const toName = (written: string): string =>
  written
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\W+/g, "_")
    .replace(/^[\d_]+|_+$/g, "");

/** A name that the script does not use, close to what a person wrote. `other` is for when nothing of that can be in a name. */
export function freeName(script: string, written: string, other: string): string {
  const used = new Set([...TAKEN, ...(script.match(WORDS) ?? [])]);
  // The scene does not show a name that starts with `_`.
  const name = toName(written) || other;
  if (!used.has(name)) return name;
  const [, base, number] = /^(.*?)(?:_(\d+))?$/.exec(name)!;
  let next = Number(number ?? 1) + 1;
  while (used.has(`${base}_${next}`)) next++;
  return `${base}_${next}`;
}
