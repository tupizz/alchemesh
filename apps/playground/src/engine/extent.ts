/**
 * How wide, deep and high a part is, and how the script gives it another measure. It tries each
 * number of the part and looks at what grows, so it knows nothing about any one shape.
 */
import { edit, type Field } from "../language/change.ts";
import { carry } from "../language/parts.ts";
import { heightOf, isDelicate, straight, withHeight, withOneHole } from "../language/shape.ts";
import { corner, dot, minus, type Solid, spanOf, spotThrough, unmoved } from "./origin.ts";
import type { Box, Extent, Side, Sized, Vec3 } from "./types.ts";
import { lastOnWay } from "./way.ts";

/** As many numbers as a person would call the numbers of one part. Lists of points have hundreds. */
const MOST = 24;
/** Shares of the whole that count as nothing: corners are stored with seven digits. */
const NOISE = 2e-6;
/** What a move can take from a corner: four numbers were rounded to the nearest that a corner can have. */
const DIGITS = 2 ** -22;

/** Between two strips of a round surface, in radians: more than noise, and less than between two sides. */
const BENDS = [0.02, 0.6];

/** A part that can be this thin, as a share of what it is now, can be as thin as anybody wants. */
const THIN = 1e-4;
/** Enough to find the end with three digits, also for somebody who types centimetres for metres. */
const TRIES = 20;

const SIDES = [0, 1, 2] as const;

/** A number that makes one side larger, by `slope` for each unit. */
interface Recipe {
  field: Field;
  slope: number;
}

interface Asked {
  script: string;
  part: string;
  fields: readonly Field[];
  /** How long a metre is in the script. */
  metre: number;
  /** The part that a script makes, or `null`. */
  build: (script: string) => Solid | null;
  /** The same with one hole for many, in a small share of the time. `null` when it has no such holes, or when a hole reaches a corner. */
  light: (script: string) => Solid | null;
  /** Gives the answer of an earlier turn, or does the work. It may throw to give the turn to somebody else. */
  once: <T>(question: string, work: () => T) => T;
}

/** `uses` is the number behind each side. */
export function extentOf(asked: Asked): (Omit<Extent, "also"> & { uses: (Field | null)[] }) | null {
  const { script, part, fields, metre } = asked;
  const own = ownBox(asked, script);
  const world = around(asked, script);
  if (!own || !world) return null;
  const height = heightOf(script, part, metre);
  if (height !== null) {
    const [wide, deep, tall] = sizeOf(own);
    return { size: [wide, deep, height || tall], can: [null, null, height > 0], uses: [null, null, null], ways: null, ...world };
  }
  const recipes = recipesOf(asked, fields, own);
  const canScale = recipes.includes(null) && scales(asked);
  return { size: sizeOf(own), can: SIDES.map((side) => recipes[side] !== null || canScale) as Extent["can"], uses: SIDES.map((side) => recipes[side]?.field ?? null), ways: waysOf(asked, own), ...world };
}

/** Where the sides of the part go once it is turned. */
function waysOf(asked: Asked, own: Box): Extent["ways"] {
  const { script, part, once } = asked;
  const { script: before, turns } = straight(script, part);
  // Both from the same source, because the turn is found from corner to corner.
  const build = isLightAsLarge(asked) ? asked.light : asked.build;
  // A number with a name can turn the part and shape it at once.
  if (!turns || /[a-z_]/i.test(turns.replace(/\b(?:rot|rotate|axis|angle|deg|[xyz])\b/g, ""))) return null;
  return once("ways", () => {
    const [made, now] = [before, script].map((text) => attempt(() => build(text)));
    if (!made || !now) return null;
    const turn = unmoved(made, now);
    const ways = SIDES.map((side) => spotThrough(turn, { at: [0, 0, 0], normal: SIDES.map((k) => Number(k === side)) as Vec3 }).normal) as [Vec3, Vec3, Vec3];
    const size = sizeOf(own);
    return SIDES.every((side) => Math.abs(spanOf(now.positions, ways[side]) - size[side]) <= 1e-4 * Math.max(...size)) ? ways : null;
  });
}

/** The script where this side of the part is that long, and the part stands where it stood. `null` when no change does only that. */
export function resized(asked: Asked, side: Side, length: number): string | null {
  const { script, part, fields } = asked;
  if (!(length > 0) || !Number.isFinite(length)) return null;
  if (heightOf(script, part, asked.metre) !== null) {
    const other = side === 2 ? withHeight(script, part, write(length / asked.metre)) : null;
    // Nobody is taller than the engine can make them.
    return other !== null && around(asked, other) ? other : null;
  }
  const [own, world] = [ownBox(asked, script), around(asked, script)];
  if (!own || !world) return null;
  const now = sizeOf(own)[side];
  const recipe = recipesOf(asked, fields, own)[side];
  // The whole part has the last word on what a change does.
  const lengthOf = (text: string | null) => {
    const box = text === null ? null : wholeBox(asked, text);
    return box && sizeOf(box)[side];
  };
  const start = recipe?.field.value as number;
  let value = recipe ? start + (length - now) / recipe.slope : 0;
  let grown = recipe ? byNumber(asked, recipe, value, world) : scales(asked) && now > 0 ? byScale(script, part, side, length / now, world) : null;
  let after = lengthOf(grown);
  // A small change measures the slope, and of a thin part far from the middle it measures the noise too. The whole way knows it better.
  if (recipe && after !== null && after !== now && Math.abs(after - length) > NOISE * Math.max(length, now)) {
    value = start + ((length - now) * (value - start)) / (after - now);
    const better = byNumber(asked, recipe, value, world);
    const there = lengthOf(better);
    if (there !== null && Math.abs(there - length) < Math.abs(after - length)) [grown, after] = [better, there];
  }
  // A number can stop being the longest one on the way.
  return after !== null && Math.abs(after - length) <= 1e-4 * Math.max(length, now) ? grown : null;
}

/**
 * The same, or the last length on the way there when the part cannot have this one. Every length that is too
 * short has the same end. `null` when that is only zero, or when nothing gives this side a length.
 */
export function resizedTo(asked: Asked, side: Side, length: number): Omit<Sized, "size"> | null {
  const script = resized(asked, side, length);
  if (script !== null) return { script, length };
  const now = heightOf(asked.script, asked.part, asked.metre) ?? sizeOf(ownBox(asked, asked.script) ?? NOWHERE)[side];
  if (!(now > 0)) return null;
  const far = length > 0 ? length : now * THIN;
  if (length <= 0 && resized(asked, side, far) !== null) return null;
  const last = lastOnWay(now, far, (to) => resized(asked, side, to), TRIES);
  return last ? { script: last.found, length: last.to } : { script: asked.script, length: now };
}

/** How wide, deep and high the part is after that. Whoever made the script has measured it already. */
export function sizeAfter(asked: Asked, { script, length }: Omit<Sized, "size">, side: Side): Vec3 {
  const size = sizeOf(wholeBox(asked, script) ?? NOWHERE);
  // The one that somebody asked for has their digits, and a person has a height of their own.
  size[side] = length;
  return size;
}

function byScale(script: string, part: string, side: Side, by: number, world: Box): string | null {
  const [x, y] = middle(world);
  return edit(script, part, { kind: "scale", by: SIDES.map((k) => (k === side ? by : 1)) as Vec3, around: [x, y, world.min[2]] });
}

/** Changes the number, and then puts the part back on its base, in the place that the script already gives when it has one. */
function byNumber(asked: Asked, { field }: Recipe, value: number, world: Box): string | null {
  const { script, part, fields } = asked;
  const grown = spliced(script, [[field, value]]);
  const box = around(asked, grown);
  if (!box) return null;
  const [from, to] = [middle(world), middle(box)];
  const least = NOISE * 4 * Math.max(...sizeOf(world), ...sizeOf(box), ...world.min.map(Math.abs));
  const by = [from[0] - to[0], from[1] - to[1], world.min[2] - box.min[2]].map((off) => (Math.abs(off) <= least ? 0 : tidy(off, least))) as Vec3;
  if (by.every((off) => off === 0)) return grown;
  const places = SIDES.flatMap((k) => (by[k] ? [fields.find((one) => one.step === fields[0].step && one.label === `center ${"xyz"[k]}` && !one.variable && !one.file)] : []));
  if (places.every((place) => place !== undefined)) {
    const moved = spliced(script, [[field, value], ...places.map((place): [Field, number] => [place, (place.value as number) + by["xyz".indexOf(place.label.at(-1)!)]])]);
    const there = around(asked, moved);
    if (there && middle(there).every((c, k) => Math.abs(c - from[k]) <= least) && Math.abs(there.min[2] - world.min[2]) <= least) return moved;
  }
  return carry(grown, [part], { kind: "move", by });
}

/** For each side the first number that makes it longer, and with it only what keeps the shape: a circle stays one. */
function recipesOf(asked: Asked, fields: readonly Field[], own: Box): [Recipe | null, Recipe | null, Recipe | null] {
  const found: (Recipe & { isAlone: boolean } | null)[] = [null, null, null];
  const size = sizeOf(own);
  const least = NOISE * Math.max(...size);
  const isKept = isDelicate(asked.script, asked.part);
  const numbers = fields.filter(({ value, file, step, label }) => typeof value === "number" && value > 0 && !file && !/^(?:move|rot|mat|color)/.test(step) && !/^(?:center|segs)/.test(label) && !(isKept && step === "scale"));
  for (const field of numbers.slice(0, MOST)) {
    if (found.every((one) => one?.isAlone)) break;
    const value = field.value as number;
    const boxFor = (by: number) => ownBox(asked, spliced(asked.script, [[field, value * by]]));
    const grown = (box: Box | null) => box && sizeOf(box).map((after, k) => after - size[k]);
    const near = grown(boxFor(1.01));
    if (!near?.some((by) => Math.abs(by) > least)) continue;
    const last = boxFor(1.05);
    const far = grown(last);
    // An angle, or a length that another one hides, does not go on in a straight line.
    if (!last || !far || near.some((by, k) => Math.abs(by * 5 - far[k]) > least * 12)) continue;
    const grows = SIDES.filter((k) => far[k] > least * 4);
    if (SIDES.some((k) => far[k] < -least * 4)) continue;
    const shares = grows.map((k) => far[k] / size[k]);
    if (shares.some((share) => Math.abs(share / shares[0] - 1) > 1e-3)) continue;
    // One of several shapes side by side grows out on its own side, and the part would lose its form.
    const isWhole = (k: Side) => Math.abs(far[k] / 0.05 / size[k] - 1) < 1e-3 || (k !== 2 && Math.abs(middle(last)[k] - middle(own)[k]) < least * 4);
    if (!grows.every(isWhole)) continue;
    for (const k of grows) {
      const isAlone = grows.length === 1;
      if (!found[k] || (isAlone && !found[k].isAlone)) found[k] = { field, slope: far[k] / (value * 0.05), isAlone };
    }
  }
  return found as [Recipe | null, Recipe | null, Recipe | null];
}

/** Whether the scale tool makes one side longer and leaves the rest of the shape as people know it: no oval, no other hole or corner. */
function scales({ script, part, build, once }: Asked): boolean {
  if (straight(script, part).isTurned || isDelicate(script, part)) return false;
  const solid = attempt(() => build(script));
  if (!solid) return false;
  if (!looked || !isMoved(looked.solid, solid)) looked = { solid, isRound: once("round", () => isRound(solid)) };
  return !looked.isRound;
}

/** The last part that `scales` looked at. One that only goes elsewhere bends as before. */
let looked: { solid: Solid; isRound: boolean } | null = null;

/** Whether it is the same shape in another place, as far as the digits of the corners tell. */
function isMoved(before: Solid, now: Solid): boolean {
  const [from, to] = [before.positions, now.positions];
  if (from.length !== to.length || before.indices.length !== now.indices.length) return false;
  const by = SIDES.map((k) => to[k] - from[k]);
  return from.every((value, i) => Math.abs(to[i] - value - by[i % 3]) <= DIGITS * Math.max(Math.abs(value), Math.abs(to[i]), Math.abs(from[i % 3]), Math.abs(to[i % 3]))) && before.indices.every((corner, i) => corner === now.indices[i]);
}

/** Whether some of its surface bends. Two flat sides meet in a sharp edge, and the strips of a round one do not. */
function isRound(solid: Solid): boolean {
  const normals = new Map<string, Vec3 | null>();
  for (let at = 0; at < solid.indices.length; at += 3) {
    const corners = [0, 1, 2].map((k) => corner(solid, at + k));
    const normal = cross(minus(corners[1], corners[0]), minus(corners[2], corners[0]));
    const length = Math.hypot(...normal);
    if (!length) continue;
    const names = corners.map((one) => one.map((value) => value.toPrecision(5)).join());
    for (const k of [0, 1, 2]) {
      const edge = [names[k], names[(k + 1) % 3]].sort().join(" ");
      const [mine, other] = [normal.map((value) => value / length) as Vec3, normals.get(edge)];
      if (other && dot(other, mine) < Math.cos(BENDS[0]) && dot(other, mine) > Math.cos(BENDS[1])) return true;
      // Only the first two faces of an edge count.
      normals.set(edge, other === undefined ? mine : null);
    }
  }
  return false;
}
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The part before somebody turned it. */
const wholeBox = (asked: Asked, script: string) => around(asked, straight(script, asked.part).script);

/** The same, and it comes from the part with one hole for many when that one is as large. */
function ownBox(asked: Asked, script: string): Box | null {
  const text = straight(script, asked.part).script;
  // The part on the screen is there already.
  return (text !== asked.script && isLightAsLarge(asked) ? lightBox(asked, text) : null) ?? around(asked, text);
}

/** Holes that reach no corner leave the part as large as it is. What comes after them can still change that, as smoothing does. */
const isLightAsLarge = (asked: Asked): boolean =>
  // A part without many holes has nothing to ask, and no turn goes into it.
  withOneHole(asked.script, asked.part) !== null &&
  asked.once("light", () => {
    const light = lightBox(asked, asked.script);
    const now = light && around(asked, asked.script);
    if (!light || !now) return false;
    const least = NOISE * Math.max(...sizeOf(now), ...now.min.map(Math.abs));
    return SIDES.every((k) => Math.abs(light.min[k] - now.min[k]) <= least && Math.abs(light.max[k] - now.max[k]) <= least);
  });

const lightBox = ({ light, once }: Asked, script: string): Box | null => once(`light box ${script}`, () => boxOf(attempt(() => light(script))?.positions));

const around = ({ build, once }: Asked, script: string): Box | null => once(`box ${script}`, () => boxOf(attempt(() => build(script))?.positions));

/** Whether a corner of the solid is in the box, or on a side of it. */
export function hasCornerIn({ positions }: Solid, { min, max }: Box): boolean {
  const least = NOISE * Math.max(...min.map(Math.abs), ...max.map(Math.abs));
  for (let i = 0; i < positions.length; i += 3) if (SIDES.every((k) => positions[i + k] >= min[k] - least && positions[i + k] <= max[k] + least)) return true;
  return false;
}

export function boxOf(positions: Solid["positions"] | undefined): Box | null {
  if (!positions?.length) return null;
  const box: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  positions.forEach((value, i) => {
    box.min[i % 3] = Math.min(box.min[i % 3], value);
    box.max[i % 3] = Math.max(box.max[i % 3], value);
  });
  return box;
}

/** A number that the engine refuses makes no part. */
function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error;
    return null;
  }
}

const NOWHERE: Box = { min: [0, 0, 0], max: [0, 0, 0] };
const sizeOf = ({ min, max }: Box): Vec3 => max.map((value, k) => Number((value - min[k]).toPrecision(6))) as Vec3;
const middle = ({ min, max }: Box): [number, number] => [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
const write = (value: number): string => String(Number(value.toPrecision(6)));
/** Without the digits that are only noise. */
const tidy = (value: number, noise: number) => Number(value.toFixed(Math.max(0, Math.min(12, -Math.floor(Math.log10(noise))))));

const spliced = (script: string, changes: [Field, number][]): string =>
  changes.toSorted(([a], [b]) => b.from - a.from).reduce((text, [{ from, to }, value]) => text.slice(0, from) + write(value) + text.slice(to), script);
