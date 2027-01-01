/** The colour of some sides of a part: `color(1, 1, 1, faces=top)`, after what gives the part its shape. */
import type { Coated, Vec3 } from "../engine/types.ts";
import { facesOf, insert, makerOf, PAINT, painting, paintsAll, remove, removeArgument, repaint, splice, stepsOf } from "./change.ts";
import { NUMBER, type Step, tuple } from "./reading.ts";

export const TEXTURES = new Set(["texture", "map", "base_color_texture", "label"]);
/** What people call the sides that the language has a short word for. */
const SPOKEN: Record<string, string> = {
  top: "Top", bottom: "Bottom", front: "Front", back: "Back", left: "Left", right: "Right", sides: "Sides",
  max_z: "Top", min_z: "Bottom", min_y: "Front", max_y: "Back", min_x: "Left", max_x: "Right",
};

const wordOf = (text: string) => text.replace(/^["']|["']$/g, "");
/** Whether the step gives some of the faces a colour or an image. */
export const paintsSome = ({ name, args }: Step) => !!name && (PAINT.has(name) || name === "box_uv") && !!facesOf(args);
/** The same sides wherever the part is, but not when it is turned. */
export const isAnywhere = ({ args }: Step) => wordOf(facesOf(args)?.text ?? "") in SPOKEN;
const isLabel = (step: Step) => step.args.some(({ name }) => name === "label");
/** A label can change its background. Ordinary textures keep their own tint. */
const isColor = (step: Step) => paintsSome(step) && step.name !== "box_uv" && (!isImage(step) || isLabel(step));
export const isImage = ({ args }: Step): boolean => args.some(({ name }) => TEXTURES.has(name ?? ""));

/** The material that a trial paints with. */
export const TRIAL = "trial of a side";
const trial = (faces: string) => `mat("${TRIAL}", (0, 0, 0), faces=${faces})`;
const MOVES = new Set(["move", "rot", "scale"]);

/**
 * What to try for the colour of one side: the steps that paint some already, the last one first, and the
 * places for a new one. The best place is before the part goes somewhere, because its own sides stay the
 * same there, and behind the steps that make edges round.
 */
export function trials(script: string, part: string): { own: { text: string; faces: string; step: number }[]; places: number[] } {
  const steps = stepsOf(script, makerOf(script, part)) ?? [];
  const own = coatsIn(steps).toReversed().map(({ step, faces }) => ({ step, faces, text: splice(script, steps[step], trial(faces)) }));
  let best = steps.length;
  while (best > 1 && MOVES.has(steps[best - 1].name ?? "")) best--;
  const earlier = Array.from({ length: best - 1 }, (_, i) => best - 1 - i);
  return { own, places: [...new Set([best, steps.length, ...earlier])] };
}

/** The script with these sides painted there. */
export const tried = (script: string, part: string, faces: string, at: number): string => insert(script, stepsOf(script, makerOf(script, part))!, at, trial(faces));

/** The steps with a colour for some sides that the last colour of the whole part does not cover. */
export function coatsIn(steps: Step[]): { step: number; faces: string }[] {
  const whole = steps.findLastIndex(paintsAll);
  return steps.flatMap((step, i) => (i > whole && isColor(step) ? [{ step: i, faces: facesOf(step.args)!.text }] : []));
}

/** The step that paints these sides, with nothing but other sides painted before `at`. */
function ownOf(steps: Step[], faces: string, at: number): number {
  for (let i = at - 1; i > 0 && paintsSome(steps[i]); i--) if (isColor(steps[i]) && wordOf(facesOf(steps[i].args)!.text) === wordOf(faces)) return i;
  return -1;
}

/** The step at the end that paints all the sides that look one way. */
export function coatOf(script: string, part: string, faces: string): number | null {
  const steps = stepsOf(script, makerOf(script, part));
  const own = steps ? ownOf(steps, faces, steps.length) : -1;
  return own < 0 ? null : own;
}

/** `null` takes the colour away, and the sides have that of the part again. */
export function coat(script: string, steps: Step[], { faces, step, at = steps.length }: Coated, color: Vec3 | null, name?: string | null): string {
  const own = step ?? ownOf(steps, faces, at);
  if (own >= 0 && isLabel(steps[own]) && name === undefined) {
    if (!color) return removeArgument(script, steps[own], "color") ?? script;
    if (step !== undefined || own === at - 1) return repaint(script, steps[own], color);
    // Different selectors can cover the same face. Bring the label and its own
    // projection above the intervening coats, just as we do for plain paint.
    const before = steps[own - 1];
    const mapped = before.name === "box_uv" && wordOf(facesOf(before.args)?.text ?? "") === wordOf(faces);
    const first = mapped ? own - 1 : own;
    const painted = repaint(script.slice(0, steps[own].to), steps[own], color);
    const text = insert(script, steps, at, painted.slice(steps[first].from));
    return splice(text, { from: steps[first - 1].to, to: steps[own].to }, "");
  }
  if (step !== undefined) return color ? repaint(script, steps[step], color, name) : remove(script, steps, step);
  if (!color) return own < 0 ? script : remove(script, steps, own);
  if (own >= 0 && own === at - 1) return repaint(script, steps[own], color, name);
  // Later paint is on top. What it covers goes away, and is before it in the text.
  const text = insert(script, steps, at, painting(color, name, `faces=${faces}`));
  return own < 0 ? text : splice(text, { from: steps[own - 1].to, to: steps[own].to }, "");
}

/** What the engine calls the material of a step. `null` when the script calculates it. */
export function materialOf(script: string, part: string, step: number): string | null {
  const at = stepsOf(script, makerOf(script, part))?.[step];
  return at ? nameOf(script, at) : null;
}

/** What the engine calls each material that paints sides with a short word, and those sides for a person. */
export function paintedSides(script: string, part: string): Map<string, string> {
  const steps = stepsOf(script, makerOf(script, part)) ?? [];
  const found = new Map<string, string[]>();
  for (const { step, faces } of coatsIn(steps)) {
    const side = SPOKEN[wordOf(faces)];
    const material = nameOf(script, steps[step]);
    if (!side || !material) continue;
    const sides = found.get(material) ?? found.set(material, []).get(material)!;
    if (!sides.includes(side)) sides.push(side);
  }
  return new Map([...found].map(([name, [first, ...others]]) => [name, [first, ...others.map((side) => side.toLowerCase())].join(", ")]));
}

function nameOf(script: string, { name, args }: Step): string | null {
  const own = args.filter((argument) => argument.name === null || argument.name === "color");
  if (name !== "color") return own[0] && /^["']/.test(own[0].text) ? wordOf(own[0].text) : null;
  const values = (own.length === 1 ? (tuple(script, own[0]) ?? []).map(({ from, to }) => script.slice(from, to)) : own.map(({ text }) => text)).slice(0, 3);
  return values.length === 3 && values.every((value) => NUMBER.test(value)) ? nameOfColor(values.map(Number)) : null;
}

/** What the engine calls a colour without a name. It has seven digits of each value, and rounds a half to the even one. */
export const nameOfColor = (color: readonly number[]): string => `rgb_${color.map((value) => twoDigits(Math.fround(value))).join("_")}`;

function twoDigits(value: number): string {
  const whole = Math.floor(value * 100);
  return (value * 100 - whole === 0.5 ? (whole + (whole % 2)) / 100 : value).toFixed(2);
}
