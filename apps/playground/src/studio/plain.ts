import type { State } from "./state.ts";

const ON_SIDE = "A model may lie on its side. Turn on “Y up” for it";
const NOT_PRINT = "so it may not print in 3D";

/**
 * What a warning of the engine says to somebody who does not write code. Nothing when only the script
 * can do something about it, and there it is told in full.
 */
export function plain(warning: string): string[] {
  const [, format, leftOut] = /(\w+) features not kept on import: (.+)$/s.exec(warning) ?? [];
  const [, from, hidden] = /(\w+) hides these shapes, and they came in too: (.+?)(?=\. \w+ features not kept|$)/s.exec(warning) ?? [];
  const [, unseen] = /features that only a \.glb keeps, and nothing here shows: (.+?)(?=\. \w+ features not kept|$)/s.exec(warning) ?? [];
  const [, copy] = /\| (?:change|without)\((\d+)\) changed nothing/.exec(warning) ?? [];
  const ofPart = plainOfPart(warning);
  return [...(warning.includes("set yup=true") ? [ON_SIDE] : []), ...(copy ? [`Copy ${copy} is not in its old place any more, so its change by hand does nothing`] : []), ...(hidden ? [`Hidden in the ${from}, and here all the same: ${hidden}`] : []), ...(unseen ? [`Not shown here, and only the .glb keeps it: ${unseen}`] : []), ...(leftOut ? [`Left out of the ${format}: ${leftOut}`] : []), ...(ofPart ? [ofPart] : [])];
}

function plainOfPart(warning: string): string | null {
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
