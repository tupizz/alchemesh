/** The line of a person: the colours that they wear, and the points that a hand gave them. */
import type { Vec3 } from "../engine/types.ts";
import { makerOf, paintsAll, splice, stepsOf, write } from "./change.ts";
import type { Step } from "./reading.ts";

/** What `person()` takes as a colour, in the order of the panel. The first four have a place there even when the script says nothing. */
const COLOURS = ["skin", "hair", "top", "trousers", "shoes", "eyes"] as const;
const ALWAYS = 4;

export type Worn = (typeof COLOURS)[number];
/** The names of these are what the script calls the points, with spaces. */
export const POINTS = ["left hand", "right hand", "left foot", "right foot", "hips", "head"];

/** The colours of a person that the panel shows. `null` for a part with one colour for everything. */
export function wornBy(script: string, part: string): Worn[] | null {
  const [person, ...more] = stepsOf(script, makerOf(script, part)) ?? [];
  if (person?.name !== "person" || more.some(paintsAll)) return null;
  return COLOURS.filter((name, i) => i < ALWAYS || argumentOf(person, name));
}

const argumentOf = ({ args }: Step, name: string) => args.find((argument) => argument.name === name);

export function wear(script: string, [person]: Step[], what: Worn, color: Vec3): string {
  const text = `(${color.map(write).join(", ")})`;
  const old = argumentOf(person, what);
  if (old) return splice(script, old, text);
  const last = person.args.at(-1);
  const at = last?.to ?? person.to - 1;
  return splice(script, { from: at, to: at }, `${last ? ", " : ""}${what}=${text}`);
}
