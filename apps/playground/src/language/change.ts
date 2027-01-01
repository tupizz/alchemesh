/**
 * Writes what a hand does in the editor into the script. The text stays the only source of truth,
 * so every change is a change of the text, as small as a person would make it.
 */
import type { Coated, Vec3 } from "../engine/types.ts";
import { sized } from "./sized.ts";
import { coat, isAnywhere, paintsSome } from "./coat.ts";
import { baseOf, copyIn, isSet, placesCopies, setNameIn } from "./copies.ts";
import { Follower, OUTSIDE, type Scope, type Tables, type Written } from "./follow.ts";
import { widen } from "./image.ts";
import { givenBy } from "./material.ts";
import { changeCopy, stepOf } from "./one-copy.ts";
import type { Operations } from "./operations.ts";
import { wear, type Worn } from "./person.ts";
import { type Argument, call, closing, NUMBER, type Range, skipSpace, split, type Step, tuple, walk } from "./reading.ts";
import { isDefinition, type Statement, statements } from "./statements.ts";

export type Axis = 0 | 1 | 2;

/** A number in the script that shapes a part, or the words that it says. */
export interface Field {
  step: string;
  label: string;
  value: number | string;
  from: number;
  to: number;
  /** The step that it was read from, for the numbers that are deeper in the text. */
  within?: number;
  /** Where the step takes it from, when that is another place: a variable, or an item such as `rows[5][1]`. */
  variable?: string;
  /** The file that it comes from. Nobody can change it here. */
  file?: string;
}

export type Change =
  | { kind: "number"; field: Field; value: number }
  | { kind: "text"; field: Field; value: string }
  /** One edge, after the step that made it. */
  | { kind: "round"; step: number; name: string; width: number; isRound: boolean }
  /** sRGB from 0 to 1, as scripts write it. `on` is for some sides only, and there `null` gives them the colour of the part again. */
  | { kind: "color"; color: Vec3; on?: undefined; name?: undefined }
  | { kind: "color"; color: Vec3 | null; on: Coated; name?: undefined }
  /** A material by its name takes the place of the one that is there. `null` leaves only the colour. */
  | { kind: "color"; color: Vec3; on?: Coated; name: string | null }
  /** A colour that a person wears, sRGB too. */
  | { kind: "wear"; what: Worn; color: Vec3 }
  /** A hand, a foot, the hips or the head goes back to where the pose has it. */
  | { kind: "release"; point: string }
  /** How wide the image on the part is. */
  | { kind: "image"; width: number }
  /** Which way is up in the file that the part comes from. */
  | { kind: "up"; isY: boolean }
  /** What the file that the part comes from does. */
  | { kind: "clip"; clip: string }
  | { kind: "move"; by: Vec3 }
  | { kind: "rotate"; axis: Axis; degrees: number; around: Vec3 }
  | { kind: "scale"; by: Vec3; around: Vec3 }
  /** Around the vertical, with every side as many times as long. `step` is how fine the place is that it goes to. */
  | { kind: "turn"; degrees: number; factor: number; around: Vec3; step?: number };

/** A comment, a string, the start of a call, or a bracket. */
const TOKENS = /#[^\n]*|"[^"]*"?|'[^']*'?|([A-Za-z_]\w*)\(|[([{)\]}]/g;
const AXES = ["x", "y", "z"];
const LIGHTS = ["red", "green", "blue"];
/** What `person()` takes as a colour. The reference has no kinds of arguments. */
const COLOURS = new Set(["skin", "top", "trousers", "shoes", "hair", "eyes"]);
/** Where a shape is, by both of its names. */
const PLACE = new Set(["at", "center"]);
export const PAINT = new Set(["mat", "material", "color"]);
/** The operations that write their first argument in the scene. */
const WRITES = new Set(["text3d", "text"]);
/** Functions that call each other have no end. */
const DEEPEST = 8;

/** The last statement that gives the part its shape, or that places the set, also for one copy of it. */
export function makerOf(script: string, part: string, all = statements(script)): Statement | undefined {
  if (isSet(part)) return all.findLast((statement) => setOf(script, statement) === baseOf(part));
  const own = all.findLast(({ name }) => name === part);
  const copy = own ? null : copyIn(part);
  return own ?? (copy ? makerOf(script, copy.set, all) : undefined);
}

/** The number of a copy, when the script has no part with that name. */
export const numberOf = (script: string, part: string): number | null => (statements(script).some(({ name }) => name === part) ? null : (copyIn(part)?.number ?? null));

/** The set of copies that this statement places, when it does nothing else. */
export function setOf(script: string, statement: Statement): string | null {
  if (!/\binst/.test(script.slice(statement.from, statement.to))) return null;
  const [call] = stepsOf(script, statement) ?? [];
  return placesCopies(call) ? setNameIn(call.args) : null;
}

/**
 * The new script, or `null` when no statement makes the part. Only the text of `maker` changes. A copy of a set
 * needs its `place` in the scene.
 */
export function edit(script: string, part: string, change: Change, maker = makerOf(script, part), place?: Vec3): string | null {
  if (change.kind === "number") return splice(script, change.field, write(change.value));
  if (change.kind === "text") return splice(script, change.field, quote(change.value, script[change.field.from]));
  // A statement that defines the part by name already rules out a numbered copy.
  // During a group move the text changes after every part, so rescanning it here is costly.
  const copy = maker?.name === part ? null : numberOf(script, part);
  // The statement can be longer by now, after another copy of the set.
  if (copy !== null) return place && isTransform(change) ? changeCopy(script, stepsOf(script, makerOf(script, part)) ?? [], copy, change, place) : null;
  if (change.kind === "round") return change.width > 0 ? roundAfter(script, part, change.step, change.name, change.width, change.isRound) : script;
  if (change.kind === "turn") {
    const turned = turnAndSize(script, change, maker);
    return turned === null || change.factor === 1 ? turned : sized(turned, maker!.from);
  }
  const steps = stepsOf(script, maker);
  if (!steps) return null;
  if (change.kind === "image") return widen(script, steps, change.width);
  if (change.kind === "wear") return wear(script, steps, change.what, change.color);
  if (change.kind === "release") return removeArgument(script, steps[0], change.point);
  if (change.kind === "color") return change.on ? coat(script, steps, change.on, change.color, change.name) : paint(script, steps, change.color, change.name);
  if (change.kind === "up") return stand(script, steps, change.isY);
  if (change.kind === "clip") return splice(script, clipOf(steps[0])!, quote(change.clip, '"'));
  const text = transform(script, steps, change);
  return change.kind === "scale" ? sized(text, maker!.from) : text;
}

/** Whether the script reads the height of a model along Y. `null` when that is no question: every other file says it. */
export function isYUp(script: string, part: string): boolean | null {
  const [load] = stepsOf(script, makerOf(script, part)) ?? [];
  if (load?.name !== "load" || !/\.obj["']$/i.test(load.args[0]?.text ?? "")) return null;
  return upOf(load)?.text === "true";
}
const upOf = ({ args }: Step) => args.find(({ name }) => name === "yup") ?? (args[1]?.name === null ? args[1] : undefined);

/** The clip that the script plays from the file of a part. `null` when it plays none. */
export const clipIn = (script: string, part: string): string | null => clipOf(stepsOf(script, makerOf(script, part))?.[0])?.text.slice(1, -1) ?? null;
const clipOf = (load: Step | undefined) => (load?.name === "load" ? load.args.find(({ name, text }) => name === "clip" && /^(["']).*\1$/.test(text)) : undefined);

/** The script with another value in this field, to see what goes with it. */
export const another = (script: string, field: Field): string =>
  splice(script, field, typeof field.value === "number" ? write(field.value + 1) : quote(`${field.value}.`, script[field.from]));

/** Where the steps of the part are: `shape | step | step` has three. `null` when no statement makes it. */
export const steps = (script: string, part: string): { from: number; to: number; name: string | null }[] | null =>
  stepsOf(script, makerOf(script, part))?.map(({ from, to, name }) => ({ from, to, name })) ?? null;

/** Rounds an edge, or cuts it flat, right after the step that made it. */
export function roundAfter(script: string, part: string, step: number, name: string, width: number, isRound: boolean): string | null {
  const all = stepsOf(script, makerOf(script, part));
  return all?.[step] ? insert(script, all, step + 1, `bevel(${name}, ${write(width)}${isRound ? ", segs=8" : ""})`) : null;
}

/** The text of one step without its numbers, which is what stays when a person changes one. */
export function patternOf(script: string, part: string, step: number): string | null {
  const at = steps(script, part)?.[step];
  return at ? script.slice(at.from, at.to).replace(/(?<![\w.])-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g, "0").replace(/\s+/g, " ") : null;
}

/** How often the statement of the part reads a variable. */
export function readsOf(script: string, part: string, variable: string): number {
  const maker = makerOf(script, part);
  const text = maker ? script.slice(maker.from, maker.to).replace(/#[^\n]*|"[^"]*"|'[^']*'/g, "") : "";
  return text.match(new RegExp(`(?<![\\w.])${variable}(?!\\w|\\s*=[^=])`, "g"))?.length ?? 0;
}

/**
 * The numbers and the words that a person can change to shape the part, in the order of the text.
 * `within` asks for one step only, and then for everything in it, such as the radius in `cut(cyl(4, 20))`.
 */
export function fields(script: string, part: string, operations: Operations, within?: number, tables?: Tables): Field[] {
  const follower = new Follower(script, tables);
  const found: Field[] = [];
  const add = (step: string, label: string, written: Written | null) => {
    if (!written || found.some((field) => (written.file ? field.variable === written.variable : field.from === written.from))) return;
    const { value, from, to, variable, file } = written;
    // The name of a variable says more than the place in the call.
    const name = variable && /^\w+$/.test(variable) && typeof value === "number" ? variable : label;
    found.push({ step, label: name, value, from, to, ...(within !== undefined && { within }), ...(variable && { variable }), ...(file && { file }) });
  };
  const said = (step: string, words: Range | undefined, { scope, owner }: Reach) => {
    const written = words && follower.words(words, scope);
    if (written) add(step, "text", owner ? { variable: owner, ...written } : written);
  };
  const number = (step: string, label: string, range: Range, { scope, isInside }: Reach) => {
    const written = follower.find(range, scope);
    // What a function writes itself is the same for all that it makes.
    if (typeof written?.value === "number" && (!isInside || (written.variable ?? "").includes("[") || isGiven(script, range, scope))) add(step, label, written);
  };
  const read = (step: Step, reach: Reach, isPiped: boolean) => {
    const { name, args } = step;
    if (reach.depth > DEEPEST) return;
    if (!name) return follow(step, reach);
    if (PAINT.has(name)) return;
    const operation = operations.get(name);
    const places = (isPiped ? operation?.piped : operation?.places) ?? follower.names(name, isPiped);
    const words = WRITES.has(name) ? wordsOf(args) : undefined;
    if (words) said(name, words, reach);
    // `align(x, min, 2)` says itself what its number is.
    const against = name === "align" ? args.slice(0, 2).map(({ text }) => text.replace(/["']/g, "")).join(" ") : null;
    // `z0` puts the lowest point of a shape at a height, after `at`. Next to `z1` it is where an extrusion starts.
    const isGrounded = !!operation?.words.has("z0") && !operation.words.has("z1") && args.some((argument) => argument.name === "z0");
    args.forEach((argument, i) => {
      // The panel has one number for the size of an image, beside the image.
      if (argument === words || (name === "box_uv" && ["size", "rect"].includes(argument.name ?? ""))) return;
      const label = against ?? (argument.name === null ? (places[i] ?? "") : (operation?.words.get(argument.name) ?? argument.name));
      const items = tuple(script, argument);
      const names = name === "person" && COLOURS.has(argument.name ?? "") ? LIGHTS : AXES;
      const inside = stagesOf(script, argument);
      if (inside[0]?.name && within !== undefined) inside.forEach((stage, k) => read(stage, reach, k > 0));
      else if (inside[0]?.name || inside.length > 1) inside.forEach((stage) => follow(stage, reach));
      else if (items) items.slice(0, isGrounded && PLACE.has(argument.name ?? "") ? 2 : 3).forEach((item, k) => number(name, `${label} ${names[k]}`.trim(), item, reach));
      else {
        number(name, label, argument, reach);
        follow({ ...argument, name: null, args: [] }, reach);
      }
    });
    const macro = follower.inside(step, reach.scope, isPiped);
    if (macro) stagesOf(script, macro.body).forEach((stage, k) => read(stage, { scope: macro.scope, isInside: true, owner: `${name}()`, depth: reach.depth + 1 }, k > 0));
  };
  /** The words of a shape that the scene does not show on its own, such as the one in `cut(_name)`. */
  const follow = ({ name, args, from, to }: Step, reach: Reach) => {
    if (reach.depth > DEEPEST) return;
    const next = { ...reach, depth: reach.depth + 1 };
    if (name) {
      if (WRITES.has(name)) said(name, wordsOf(args), reach);
      else if (!PAINT.has(name)) args.forEach((argument) => stagesOf(script, argument).forEach((stage) => follow(stage, next)));
      return;
    }
    const text = script.slice(from, to);
    const range = /^_\w+$/.test(text) && !reach.scope.has(text) ? follower.valueOf(text) : text.startsWith("(") && closing(script, from + 1, to) === to - 1 ? { from: from + 1, to: to - 1 } : null;
    if (range) stagesOf(script, range).forEach((stage) => follow(stage, text.startsWith("(") ? next : { ...next, scope: OUTSIDE, owner: text }));
  };
  const own = within === undefined ? ownSteps(script, part) : [stepsOf(script, makerOf(script, part))?.[within] ?? []].flat();
  own.forEach((step, i) => read(step, { scope: OUTSIDE, isInside: false, depth: 0 }, i > 0 || !!within));
  return found;
}

/** The numbers of the step for one copy of a set. The rest of the line is about all of them. */
export function fieldsOfCopy(script: string, part: string, place: Vec3 | undefined, operations: Operations): Field[] {
  const [steps, number] = [stepsOf(script, makerOf(script, part)), numberOf(script, part)];
  const at = steps && number !== null && place ? stepOf(script, steps, number, place) : -1;
  return at < 0 ? [] : fields(script, part, operations, at).filter(({ label }) => /^(?:move|rot|scale)\b/.test(label));
}

/** From where a step is read: the part itself, or a function that it calls. */
interface Reach {
  scope: Scope;
  isInside: boolean;
  /** What has the words, when that is not the part itself: `_name`, or `sign()`. */
  owner?: string;
  depth: number;
}

const isGiven = (script: string, { from, to }: Range, scope: Scope) => scope.has(script.slice(from, to));
const wordsOf = (args: Argument[]) => args.find(({ name }) => name === "text") ?? (args[0]?.name === null ? args[0] : undefined);
const stagesOf = (script: string, range: Range): Step[] => split(script, range, "|").map((stage) => ({ ...stage, ...call(script, stage) }));

/** Where that number is after somebody else changed the script. `null` when nobody can tell. */
export function find(script: string, part: string, field: Field, operations: Operations, tables?: Tables): Field | null {
  const alike = fields(script, part, operations, field.within, tables).filter(({ step, label, value }) => step === field.step && label === field.label && value === field.value);
  return alike.length === 1 ? alike[0] : (alike.find(({ from }) => from === field.from) ?? null);
}

/** The call that holds this place of the text, also when the place is in its name. */
export function callAround(script: string, at: number): { name: string; from: number } | null {
  const open: ({ name: string; from: number } | null)[] = [];
  for (const token of script.matchAll(TOKENS)) {
    if (token.index > at || (token.index === at && !token[1])) break;
    const [text, name] = token;
    if (name) {
      const call = { name, from: token.index };
      if (at <= token.index + name.length) return call;
      open.push(call);
    } else if ("([{".includes(text)) open.push(null);
    else if (")]}".includes(text)) open.pop();
    else if (at < token.index + text.length) return text.startsWith("#") ? null : (open.findLast(Boolean) ?? null);
  }
  return open.findLast(Boolean) ?? null;
}

// Reading

/** The steps that make this part and no other. */
function ownSteps(script: string, part: string): Step[] {
  const steps = stepsOf(script, makerOf(script, part)) ?? [];
  const earlier = earlierOf(script, part);
  return earlier ? [...ownSteps(script, earlier), ...steps] : steps;
}

/** The name of what a part was before it went somewhere together with others, like `_leg` for `leg`. */
export function earlierOf(script: string, part: string): string | null {
  const [first] = stepsOf(script, makerOf(script, part)) ?? [];
  const name = first ? script.slice(first.from, first.to) : "";
  // Another name can be something that several parts share.
  return new RegExp(`^_${part}(?:_\\d+)?$`).test(name) ? name : null;
}

/** The steps of a statement, with their arguments. */
export function stepsOf(script: string, statement: Statement | undefined): Step[] | null {
  if (!statement || isDefinition(script, statement.from)) return null;
  return stagesOf(script, valueOf(script, statement));
}

/** What comes after the name and its `=`, when the statement has them. */
export const valueOf = (script: string, { name, from, to }: Statement): Range => ({ from: name === null ? from : skipSpace(script, script.indexOf("=", from) + 1), to });

// Writing

export const splice = (script: string, { from, to }: Range, text: string) => script.slice(0, from) + text + script.slice(to);

export function removeArgument(script: string, { args }: Step, name: string): string | null {
  const at = args.findIndex((argument) => argument.name === name);
  if (at < 0) return null;
  const [before, own, next] = [args[at - 1], args[at], args[at + 1]];
  // The comma after it goes too, or the one before it when it is the last.
  return splice(script, next ? { from: own.start, to: next.start } : { from: before?.to ?? own.start, to: own.to }, "");
}

/** The language has no way to write a quote inside the same quotes. */
function quote(words: string, mark: string): string {
  const free = [mark, '"', "'"].find((one) => (one === '"' || one === "'") && !words.includes(one));
  return free ? `${free}${words}${free}` : `"${words.replaceAll('"', "”")}"`;
}

/** Short, and without the noise of floating point. */
export function write(value: number): string {
  const rounded = Number(value.toPrecision(6));
  if (Math.abs(rounded) < 1e-9) return "0";
  const text = String(rounded);
  return text.includes("e") ? rounded.toFixed(10).replace(/\.?0+$/, "") : text;
}
export const list = (values: readonly number[]): string => values.map(write).join(", ");

/** Whether the step paints the whole part, and not some of its faces. */
export const paintsAll = ({ name, args }: Step) => !!name && PAINT.has(name) && !facesOf(args);
export const facesOf = (args: Argument[]) => args.find(({ name }) => name === "faces" || name === "tag");

/** Brings another shape into the part, which has no colour from the steps before it. */
const JOINS = new Set(["add", "union"]);

function paint(script: string, steps: Step[], color: Vec3, name?: string | null): string {
  const last = steps.findLast(paintsAll);
  if (last) return repaint(script, last, color, name);
  // The sides with a colour of their own keep it.
  const side = steps.findIndex(paintsSome);
  const at = side < 1 || steps.slice(side).some(({ name }) => JOINS.has(name ?? "")) ? steps.length : side;
  return insert(script, steps, at, painting(color, name));
}

/** The step that gives a colour or a material to the whole part, or to `faces=top`. */
export const painting = (color: Vec3, name?: string | null, faces?: string) => `${name ? `mat("${name}"` : `color(${list(color)}`}${faces ? `, ${faces}` : ""})`;

/** Another colour in the material of a step, or another material in its place. */
export function repaint(script: string, step: Step, color: Vec3, name?: string | null): string {
  if (name === undefined) return recolor(script, step, color);
  const faces = facesOf(step.args);
  return splice(script, step, painting(color, name, faces && `${faces.name}=${faces.text}`));
}

/** Changes the colour that a step gives. */
function recolor(script: string, last: Step, color: Vec3): string {
  if (last.name === "color") {
    const values = last.args.filter(({ name }) => name === null || name === "color");
    if (values.length === 1) return splice(script, values[0], `(${list(color)})`);
    return splice(script, { from: values[0].from, to: values[Math.min(2, values.length - 1)].to }, list(color));
  }
  const old = last.args.find(({ name }) => name === "color") ?? last.args.filter(({ name }) => name === null)[1];
  if (old) return splice(script, old, `(${list(color)})`);
  const given = [`color=(${list(color)})`, ...givenBy(last.args)].join(", ");
  return splice(script, { from: last.to - 1, to: last.to - 1 }, `${last.args.length ? ", " : ""}${given}`);
}

function stand(script: string, [load]: Step[], isY: boolean): string {
  const old = upOf(load);
  if (old) return splice(script, old, String(isY));
  const { to } = load.args[0];
  return splice(script, { from: to, to }, `, yup=${isY}`);
}

/** Puts a step before `steps[index]`, on a line of its own if the others have theirs. */
export function insert(script: string, steps: Step[], index: number, text: string): string {
  const before = steps[index - 1];
  let base = script;
  let at = before.to;
  if (index === 1 && /\b(?:if|else|for)\b/.test(outside(script, before))) {
    base = `${script.slice(0, before.from)}(${script.slice(before.from, before.to)})${script.slice(before.to)}`;
    at += 2;
  }
  const pipe = steps[1] && script.lastIndexOf("|", steps[1].from);
  const line = pipe ? /\n[ \t]*$/.exec(script.slice(steps[0].to, pipe))?.[0] : script.slice(before.from, before.to).includes("\n") ? "\n  " : null;
  if (!line) return `${base.slice(0, at)} | ${text}${base.slice(at)}`;
  at += /^[ \t]*#[^\n]*/.exec(base.slice(at))?.[0].length ?? 0;
  return `${base.slice(0, at)}${line}| ${text}${base.slice(at)}`;
}

function outside(script: string, range: Range): string {
  let text = "";
  walk(script, range, (_, c) => {
    text += c;
  });
  return text;
}

type Transform = Extract<Change, { kind: "move" | "rotate" | "scale" }>;
export type Placing = Transform | Extract<Change, { kind: "turn" }>;
const isTransform = (change: Change): change is Placing => ["move", "rotate", "scale", "turn"].includes(change.kind);

const numbers = (step: Step | undefined, name: string): Vec3 | null =>
  step?.name === name && step.args.length === 3 && step.args.every((argument) => argument.name === null && NUMBER.test(argument.text))
    ? (step.args.map(({ text }) => Number(text)) as Vec3)
    : null;

function turnAndSize(script: string, { degrees, factor, around, step }: Extract<Change, { kind: "turn" }>, maker: Statement | undefined): string | null {
  const steps = stepsOf(script, maker);
  if (!steps) return null;
  const parts: Exclude<Transform, { kind: "move" }>[] = [];
  if (factor !== 1) parts.push({ kind: "scale", by: [factor, factor, factor], around });
  if (degrees !== 0) parts.push({ kind: "rotate", axis: 2, degrees, around });
  // The statement is longer after the first one, and starts where it did.
  return parts.reduce((text, one, i) => transform(text, i ? stepsOf(text, statements(text).find(({ from }) => from === maker!.from))! : steps, one, step), script);
}

/**
 * The engine turns and scales around the origin of the world. Around another point, that is the
 * same turn followed by a move. The last such pair in the script takes the new one in, so ten
 * gestures leave two steps and not twenty.
 */
function transform(script: string, steps: Step[], change: Transform, fine?: number): string {
  let end = steps.length;
  // After a turn, the words for a side mean another one.
  while (end > 1 && (paintsAll(steps[end - 1]) || (change.kind === "move" && paintsSome(steps[end - 1]) && isAnywhere(steps[end - 1])))) end--;
  const last = steps[end - 1];

  if (change.kind === "move") {
    if (last.name === "move" && last.args.length === 3 && last.args.every(({ name }) => name === null)) {
      return last.args.reduceRight((text, argument, i) => (change.by[i] ? splice(text, argument, plus(argument.text, change.by[i])) : text), script);
    }
    return insert(script, steps, end, `move(${list(change.by)})`);
  }

  const name = change.kind === "rotate" ? "rot" : "scale";
  const now: Vec3 = change.kind === "scale" ? change.by : ([0, 1, 2].map((axis) => (axis === change.axis ? change.degrees : 0)) as Vec3);
  const moved = numbers(last, "move");
  const { around } = change;
  const offset = apply(change, around.map((c, i) => (moved?.[i] ?? 0) - c) as Vec3).map((value, i) => value + around[i]) as Vec3;
  // The height is exact, because a rounded one leaves a gap.
  if (fine) for (const i of [0, 1]) offset[i] = Math.round(offset[i] / fine) * fine;

  let earlier = steps[end - (moved ? 2 : 1)];
  // A size that is the same on every side does not care whether a turn comes before or after it.
  const beside = steps[end - (moved ? 3 : 2)];
  const size = change.kind === "scale" ? change.by : numbers(earlier, "scale");
  if (numbers(beside, name) && numbers(earlier, change.kind === "scale" ? "rot" : "scale") && size!.every((value) => value === size![0])) earlier = beside;
  const before = numbers(earlier, name);
  const joins = before && (change.kind === "scale" || before.every((value, axis) => axis === change.axis || value === 0));
  const total = joins ? (before.map((value, i) => (change.kind === "scale" ? value * now[i] : value + now[i])) as Vec3) : now;

  const still = offset.every((value) => Math.abs(value) < 1e-9 * Math.max(1, ...around.map(Math.abs)));
  let text = script;
  if (moved) text = still ? remove(text, steps, end - 1) : splice(text, last, `move(${list(offset)})`);
  else if (!still) text = insert(text, steps, end, `move(${list(offset)})`);
  if (joins) return splice(text, earlier, `${name}(${list(total)})`);
  return insert(text, steps, moved ? end - 1 : end, `${name}(${list(total)})`);
}

export function apply(change: Exclude<Transform, { kind: "move" }>, point: Vec3): Vec3 {
  if (change.kind === "scale") return point.map((value, i) => value * change.by[i]) as Vec3;
  const angle = (change.degrees * Math.PI) / 180;
  const [a, b] = [(change.axis + 1) % 3, (change.axis + 2) % 3];
  const turned = [...point] as Vec3;
  turned[a] = point[a] * Math.cos(angle) - point[b] * Math.sin(angle);
  turned[b] = point[a] * Math.sin(angle) + point[b] * Math.cos(angle);
  return turned;
}

export function remove(script: string, steps: Step[], index: number): string {
  return splice(script, { from: steps[index - 1].to, to: steps[index].to }, "");
}

/** `reach + 20` and 5 make `reach + 25`. */
function plus(text: string, by: number): string {
  if (NUMBER.test(text)) return write(Number(text) + by);
  if (/\b(?:if|else|and|or|not)\b|[<>=]/.test(outside(text, { from: 0, to: text.length }))) return `(${text}) ${sign(by)}`;
  const [, head, operator, number] = /^(.*[\w)\]])\s*([+-])\s*(\d+\.?\d*|\.\d+)$/s.exec(text) ?? [];
  if (!head || closes(head)) return `${text} ${sign(by)}`;
  const total = Number(`${operator}${number}`) + by;
  return Math.abs(total) < 1e-9 ? head : `${head} ${sign(total)}`;
}
const sign = (value: number) => (value < 0 ? `- ${write(-value)}` : `+ ${write(value)}`);
/** True when a bracket that opens in the text does not close in it. */
const closes = (text: string) => text.split(/[([]/).length !== text.split(/[)\]]/).length;
