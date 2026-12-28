/**
 * A size by hand that goes into the numbers of a simple shape, and not into a `scale` behind them.
 * People read the numbers as the size of the part, and `box(30, 20, 10) | scale(1.5, 1.5, 1.5)` is 45 wide.
 */
import type { Vec3 } from "../engine/types.ts";
import { facesOf, PAINT, remove, splice, stepsOf, write } from "./change.ts";
import { isAnywhere, isImage } from "./coat.ts";
import { type Argument, NUMBER, type Range, type Step, tuple } from "./reading.ts";
import { statements } from "./statements.ts";

/** The lengths of each shape, in their order, by all of their names. */
const RADIUS = ["r", "radius"];
const LENGTH = ["h", "height", "len", "length"];
const SHAPES: Record<string, string[][]> = {
  box: [["sx", "x", "w", "width"], ["sy", "y", "d", "depth"], ["sz", "z", "h", "height"]],
  cyl: [RADIUS, LENGTH],
  cylinder: [RADIUS, LENGTH],
  capsule: [RADIUS, LENGTH],
  cone: [["r0", "r_bot", "r_bottom"], ["r1", "r_top"], ["h", "height"]],
  sphere: [RADIUS],
  torus: [["R", "major"], ["r", "minor"]],
  ellipsoid: [["rx"], ["ry"], ["rz"]],
};
const PLACE = new Set(["at", "center"]);
const TURN = new Set(["rot", "rotate"]);
/** They say how fine or which way the shape is, and not how large. */
const OTHER = new Set(["segs", "segments", "rings", "axis"]);

/** The script with the scale of the statement that starts at `from` in the numbers of its shape, or as it is. */
export function sized(script: string, from: number): string {
  const steps = stepsOf(script, statements(script).find((one) => one.from === from));
  const at = steps?.findIndex(({ name }) => name === "scale") ?? -1;
  if (!steps || at < 1) return script;
  const { args } = steps[at];
  if (args.length !== 3 || !args.every(({ name, text }) => name === null && NUMBER.test(text))) return script;
  const by = args.map(({ text }) => Number(text)) as Vec3;
  // A size that is the same on every side does not care whether a turn comes before or after it.
  const isEven = by[0] === by[1] && by[1] === by[2];
  if (!steps.slice(1, at).every((step) => isPlainPaint(step) || (isEven && TURN.has(step.name ?? "") && step.args.every(({ name }) => name === null)))) return script;
  const changes = by.every((one) => one > 0) ? changesOf(script, steps[0], by) : null;
  if (!changes) return script;
  // The scale is behind the numbers, so it goes first.
  return changes.toSorted(([a], [b]) => b.from - a.from).reduce((text, [range, value]) => splice(text, range, write(value)), remove(script, steps, at));
}

/** `null` when the shape is another one after that, or when a length is not a number that is written there. */
function changesOf(script: string, { name, args }: Step, by: Vec3): [Range, number][] | null {
  const lengths = SHAPES[name ?? ""];
  if (!lengths) return null;
  const isEven = by[0] === by[1] && by[1] === by[2];
  if (!isEven && (name !== "box" || args.some((one) => TURN.has(one.name ?? "")))) return null;
  const found: [Range, number][] = [];
  const take = (range: Range, factor: number) => {
    const text = script.slice(range.from, range.to);
    if (NUMBER.test(text)) found.push([range, Number(text) * factor]);
    return NUMBER.test(text);
  };
  const named = new Map(args.flatMap((one): [string, Argument][] => (one.name === null ? [] : [[one.name, one]])));
  const placed = args.filter((one) => one.name === null);
  if (placed.length > lengths.length) return null;
  for (const [i, names] of lengths.entries()) {
    const length = placed[i] ?? args.find((one) => names.includes(one.name ?? ""));
    // One that is not written has a size of its own.
    if (!length || !take(length, by[i])) return null;
    if (length.name) named.delete(length.name);
  }
  for (const [word, argument] of named) {
    if (PLACE.has(word)) {
      const places = tuple(script, argument);
      if (places?.length !== 3 || !places.every((one, k) => take(one, by[k]))) return null;
    } else if (word === "z0") {
      if (!take(argument, by[2])) return null;
    } else if (!OTHER.has(word) && !TURN.has(word)) return null;
  }
  return found;
}

/** Paint that is the same on a larger shape. */
const isPlainPaint = (step: Step): boolean => PAINT.has(step.name ?? "") && !isImage(step) && (!facesOf(step.args) || isAnywhere(step));
