import type { State } from "./state.ts";

const ON_SIDE = "A model may lie on its side. Turn on “Y up” for it";
const NOT_PRINT = "so it may not print in 3D";

/**
 * A warning of the engine for somebody who does not write code. `null` when only the script can do
 * something about it, and there it is told in full.
 */
export function plain(warning: string): string | null {
  if (warning.includes("set yup=true")) return ON_SIDE;
  const [, part, rest] = /^part '(.+?)'(.*)$/s.exec(warning) ?? [];
  if (!part) return null;
  if (rest.startsWith(" is empty")) return `Nothing is left of ${part}`;
  if (rest.startsWith(" invalid solid")) return /\bB=0\b/.test(rest) ? `${part} is not a clean solid, ${NOT_PRINT}` : `${part} has open edges, ${NOT_PRINT}`;
  if (/^ has (?:overlapping|a self-intersecting)/.test(rest)) return `${part} passes through itself, ${NOT_PRINT}`;
  return null;
}

/** Which images the page does not have, for whoever sees grey in their place. */
export const greyIn = ({ absent, absentWhy }: Pick<State, "absent" | "absentWhy">): string =>
  `${absentWhy ? `${absentWhy} ` : ""}This page does not have ${absent.join(", ")}, so ${absent.length > 1 ? "they are" : "it is"} grey.`;
