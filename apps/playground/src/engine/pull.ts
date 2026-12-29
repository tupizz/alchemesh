/**
 * Takes one side of a part out or in, by a number of the script or by a step of its own. Every corner stays where it is or goes
 * all the way with the side, or there is no answer: a hole keeps its size and its place, and a round its width.
 */
import { type Field, insert, makerOf, PAINT, splice, stepsOf, write } from "../language/change.ts";
import { dot, type Solid, spotBefore } from "./origin.ts";
import type { Spot, Vec3 } from "./types.ts";

/** As many numbers as a person would call the numbers of one part. */
const MOST = 24;
/** Shares of the whole that count as nothing: corners are stored with seven digits. */
const NOISE = 1e-5;
/** Numbers that make no side longer. */
const OTHER = /^(?:move|rot|mat|color)/;
const PLACE = /^(?:center|segs|bottom)/;
/** Steps that leave the shape as it is. */
const PLACES = new Set([...PAINT, "move", "translate", "rot", "rotate"]);
/** The words of the language for the sides, by axis: the one at its end, and the one at its start. */
const SIDES = [["right", "left"], ["back", "front"], ["top", "bottom"]] as const;
/** The narrowest place for a cut, as a share of the part. */
const NARROW = 1e-3;
/** How far a step took a side. */
const isPull = ({ step, label }: Field) => step === "pull" && label === "by";
/** These can be at zero or below it, and a length cannot. */
const isSigned = (field: Field) => field.label === "top" || isPull(field);

interface Asked {
  script: string;
  part: string;
  fields: readonly Field[];
  /** The part that a script makes, or `null`. */
  build: (script: string) => Solid | null;
  /** Gives the answer of an earlier turn, or does the work. It may throw to give the turn to somebody else. */
  once: <T>(question: string, work: () => T) => T;
}

/** A number or a step. */
type Way = Length | Cut;

/** A step that takes all that is beyond the cut along, and makes longer what crosses it. */
interface Cut {
  /** The step goes before this one. */
  index: number;
  side: string;
  from: number;
}

/** Which number is the length up to the side, and how the shape goes along so that the other side stays. */
interface Length {
  /** `null` when the shape starts at a height of its own, and only that one goes. */
  field: Field | null;
  /** The axis of the shape and the way on it, `base` for the height that it starts at, or `null` when the other side stays anyway. */
  shift: { axis: 0 | 1 | 2; sign: 1 | -1 } | "base" | null;
}

/** The script where the side with this spot is `by` further out. `null` when nothing does only that. */
export function pulled(asked: Asked, spot: Spot, by: number): string | null {
  if (!by || !Number.isFinite(by)) return null;
  const way = wayTo(asked, spot);
  const script = way && written(asked, way, by);
  return script && isPulled(asked, script, spot, by) ? script : null;
}

/** The same, or the last place on the way there when the side cannot go all of it. */
export function pulledTo(asked: Asked, spot: Spot, by: number): { script: string; by: number } | null {
  const at = (to: number) => {
    const script = pulled(asked, spot, to);
    return script === null ? null : { script, by: to };
  };
  let [best, far] = [at(by), by];
  if (best || !wayTo(asked, spot)) return best;
  let near = 0;
  for (let i = 0; i < 12; i++) {
    const middle = Number(((near + far) / 2).toPrecision(3));
    const found = middle === near || middle === far ? null : at(middle);
    if (found) [best, near] = [found, middle];
    else far = middle;
  }
  return best;
}

/** Whether a person can pull this side. */
export const canPull = (asked: Asked, spot: Spot): boolean => wayTo(asked, spot) !== null;

function wayTo(asked: Asked, spot: Spot): Way | null {
  const { script, fields, once } = asked;
  return once(`way ${JSON.stringify(spot)}`, () => {
    const now = attempt(() => asked.build(script));
    if (!now) return null;
    const [low, high] = along(now, spot.normal);
    // Little enough to reach nothing else.
    const by = Number(((high - low) * 0.01).toPrecision(1));
    if (!by) return null;
    const isWay = (way: Way) => {
      const text = written(asked, way, by);
      return text !== null && isPulled(asked, text, spot, by);
    };
    const numbers = fields.filter((field) => typeof field.value === "number" && (field.value > 0 || isSigned(field)) && !field.file && !OTHER.test(field.step) && !PLACE.test(field.label));
    // A side that went by a step goes on by that one.
    for (const field of numbers.toSorted((a, b) => Number(isPull(b)) - Number(isPull(a))).slice(0, MOST)) {
      const grown = attempt(() => asked.build(written(asked, { field, shift: null }, by)!));
      if (!grown) continue;
      const [first, last] = along(grown, spot.normal);
      if (Math.abs(last - first - (high - low) - by) > noiseOf(now)) continue;
      const shifts: Length["shift"][] = [null, "base", ...([0, 1, 2] as const).flatMap((axis) => [{ axis, sign: 1 } as const, { axis, sign: -1 } as const])];
      for (const shift of shifts) if (isWay({ field, shift })) return { field, shift };
    }
    const base: Way = { field: null, shift: "base" };
    if (isWay(base)) return base;
    const cut = cutFor(asked, spot);
    return cut && isWay(cut) ? cut : null;
  });
}

/** Where a step can cut the part for this side: as near to it as the part is straight, so that all else stays. */
function cutFor({ script, part, build }: Asked, spot: Spot): Cut | null {
  const steps = stepsOf(script, makerOf(script, part));
  if (!steps?.length) return null;
  // Before the steps that only turn or paint the part, where its sides still have the words of the shape.
  const index = steps.findLastIndex(({ name }) => !PLACES.has(name ?? "")) + 1 || 1;
  const after = (step: number) => attempt(() => build(script.slice(0, steps[step].to)));
  const solid = after(index - 1);
  if (!solid) return null;
  const { at, normal } = spotBefore(steps.length, after, spot, index - 1);
  const axis = normal.findIndex((value) => Math.abs(value) > 1 - LEAN ** 2);
  if (axis < 0) return null;
  const sign = Math.sign(normal[axis]);
  const place = straightPlace(solid, axis, sign, at[axis] * sign);
  return place && { index, side: SIDES[axis][sign > 0 ? 0 : 1], from: roundest(place[0] * sign, place[1] * sign) };
}

/** The last place before the side at `end` where all that is there goes straight to it. `null` when the part goes on after the side. */
function straightPlace({ positions, indices }: Solid, axis: number, sign: number, end: number): [number, number] | null {
  const near = noiseOf({ positions, indices });
  const far = (i: number) => positions[3 * i + axis] * sign;
  const stops: number[] = [];
  for (const value of Array.from(new Set(indices), far).sort((a, b) => a - b)) if (!stops.length || value - stops.at(-1)! > near) stops.push(value);
  if (Math.abs(stops.at(-1)! - end) > 2 * near) return null;
  const stopOf = (value: number) => {
    let [low, high] = [0, stops.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (stops[middle] <= value) low = middle;
      else high = middle - 1;
    }
    return low;
  };
  // How many triangles start and end at each stop, and how many of them lean.
  const [all, leaning] = [new Int32Array(stops.length), new Int32Array(stops.length)];
  for (let i = 0; i < indices.length; i += 3) {
    const own = [0, 1, 2].map((k) => indices[i + k]);
    const [first, last] = [stopOf(Math.min(...own.map(far))), stopOf(Math.max(...own.map(far)))];
    if (first === last) continue;
    const side = sideOf(own.map((k) => Array.from(positions.subarray(3 * k, 3 * k + 3)) as Vec3), near);
    if (!side) continue;
    all[first]++;
    all[last]--;
    if (Math.abs(side.normal[axis]) <= LEAN + side.off) continue;
    leaning[first]++;
    leaning[last]--;
  }
  for (let k = 1; k < stops.length; k++) {
    all[k] += all[k - 1];
    leaning[k] += leaning[k - 1];
  }
  for (let k = stops.length - 2; k >= 0; k--) {
    // Nothing goes over to the rest of the part.
    if (!all[k]) return null;
    if (!leaning[k] && stops[k + 1] - stops[k] > NARROW * (stops.at(-1)! - stops[0])) return [stops[k], stops[k + 1]];
  }
  return null;
}

/** The number with the fewest digits that is well between these two. */
function roundest(a: number, b: number): number {
  const [middle, room] = [(a + b) / 2, 0.4 * Math.abs(b - a)];
  for (let digits = -Math.ceil(Math.log10(Math.abs(b - a))) - 1; ; digits++) {
    const value = Math.round(middle * 10 ** digits) / 10 ** digits;
    if (Math.abs(value - middle) <= room) return value + 0;
  }
}

function written(asked: Asked, way: Way, by: number): string | null {
  const { script, part, fields } = asked;
  if ("side" in way) return insert(script, stepsOf(script, makerOf(script, part))!, way.index, `pull(${way.side}, ${write(by)}, from=${write(way.from)})`);
  const { field, shift } = way;
  const changes: [Pick<Field, "from" | "to">, string][] = [];
  if (field) {
    const length = (field.value as number) + by;
    if (!(length > 0 || isSigned(field))) return null;
    changes.push([field, write(length)]);
  }
  if (shift) {
    const [first] = stepsOf(script, makerOf(script, part)) ?? [];
    if (!first?.name || !first.args.length) return null;
    // Only what stands in the shape itself. The same number can be in another part too.
    const own = fields.filter(({ from, to, variable, file }) => !variable && !file && first.from <= from && to <= first.to);
    if (shift === "base") {
      const base = own.find(({ label }) => label === "bottom");
      if (!base) return null;
      changes.push([base, write((base.value as number) - by)]);
    } else {
      const off = (shift.sign * by) / 2;
      const center = own.find(({ label }) => label === `center ${"xyz"[shift.axis]}`);
      if (center) changes.push([center, write((center.value as number) + off)]);
      else if (first.args.some(({ name }) => name === "at" || name === "center")) return null;
      else {
        const end = first.args.at(-1)!.to;
        changes.push([{ from: end, to: end }, `, at=(${[0, 1, 2].map((k) => write(k === shift.axis ? off : 0)).join(", ")})`]);
      }
    }
  }
  return changes.toSorted(([a], [b]) => b.from - a.from).reduce((text, [range, value]) => splice(text, range, value), script);
}

/** Whether all that is beyond some place went `by` with the side, and all the rest stayed. */
function isPulled({ script, build }: Asked, after: string, { at, normal }: Spot, by: number): boolean {
  const [before, now] = [attempt(() => build(script)), attempt(() => build(after))];
  if (!before || !now) return false;
  const near = Math.max(noiseOf(before), noiseOf(now));
  const [old, moved] = [new Places(before, near), new Places(now, near)];
  if (old.all.length !== moved.all.length) return false;
  let [stays, goes] = [-Infinity, Infinity];
  const side = dot(at, normal);
  for (const place of old.all) {
    const far = dot(place, normal);
    const isStill = moved.has(place);
    const isGone = moved.has(place.map((value, k) => value + by * normal[k]) as Vec3);
    if (!isStill && !isGone) return false;
    // A corner can have another one where it would go to.
    const goesWith = isGone && (!isStill || far > side - near);
    if (goesWith) goes = Math.min(goes, far);
    else stays = Math.max(stays, far);
  }
  // The side itself went, and nothing jumped over what stayed.
  return goes <= side + near && stays < goes && stays < goes + by;
}

/** Two sides of a part lean this much apart, in radians, or they are one side. */
const LEAN = 1e-3;

/**
 * The corners of a part, each of them once. A corner is where three sides or more come together: the
 * engine leaves points on a flat side too, and on a straight edge, and those can be anywhere.
 */
class Places {
  readonly all: Vec3[] = [];
  #cells = new Map<string, Vec3[]>();
  #near: number;

  constructor({ positions, indices }: Solid, near: number) {
    this.#near = near;
    const sides = new Map<Vec3, Side[]>();
    for (let i = 0; i < indices.length; i += 3) {
      const places = [0, 1, 2].map((k) => Array.from(positions.subarray(3 * indices[i + k], 3 * indices[i + k] + 3)) as Vec3);
      const side = sideOf(places, near);
      for (const place of places) {
        const known = this.#find(place) ?? this.#add(place);
        if (!sides.has(known)) sides.set(known, []);
        if (side) sides.get(known)!.push(side);
      }
    }
    this.all = [...sides].flatMap(([place, around]) => (isCorner(around) ? [place] : []));
    const corners = new Set(this.all);
    for (const [cell, places] of this.#cells) this.#cells.set(cell, places.filter((place) => corners.has(place)));
  }

  #add(place: Vec3): Vec3 {
    const cell = place.map((value) => Math.floor(value / (4 * this.#near))).join();
    const others = this.#cells.get(cell);
    if (others) others.push(place);
    else this.#cells.set(cell, [place]);
    return place;
  }

  has(place: Vec3): boolean {
    return this.#find(place) !== undefined;
  }

  #find(place: Vec3): Vec3 | undefined {
    const near = this.#near;
    const [x, y, z] = place.map((value) => [...new Set([-near, near].map((off) => Math.floor((value + off) / (4 * near))))]);
    for (const a of x) for (const b of y) for (const c of z) {
      const found = this.#cells.get(`${a},${b},${c}`)?.find((one) => one.every((value, k) => Math.abs(value - place[k]) <= near));
      if (found) return found;
    }
    return undefined;
  }
}

/** The way that a triangle looks, and how far that can be off. */
interface Side {
  normal: Vec3;
  off: number;
}

/** `null` for a triangle that is only a line. */
function sideOf([a, b, c]: Vec3[], near: number): Side | null {
  const less = (p: Vec3, q: Vec3) => p.map((value, k) => value - q[k]) as Vec3;
  const [u, v] = [less(b, a), less(c, a)];
  const cross: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const area = Math.hypot(...cross);
  const height = area / Math.max(Math.hypot(...u), Math.hypot(...v), Math.hypot(...less(c, b)));
  return height > near ? { normal: cross.map((value) => value / area) as Vec3, off: near / height } : null;
}

function isCorner(around: Side[]): boolean {
  const known: Side[] = [];
  // The widest triangles know best where their side looks.
  for (const side of around.toSorted((a, b) => a.off - b.off)) {
    if (known.every(({ normal, off }) => apart(normal, side.normal) > LEAN + off + side.off)) known.push(side);
    if (known.length === 3) return true;
  }
  return false;
}

/** The angle between two ways. For small ones it is also exact enough. */
const apart = (a: Vec3, b: Vec3) => 2 * Math.asin(Math.min(1, Math.hypot(...a.map((value, k) => value - b[k])) / 2));

function along({ positions, indices }: Solid, way: Vec3): [number, number] {
  let [low, high] = [Infinity, -Infinity];
  for (const i of indices) {
    const far = positions[3 * i] * way[0] + positions[3 * i + 1] * way[1] + positions[3 * i + 2] * way[2];
    low = Math.min(low, far);
    high = Math.max(high, far);
  }
  return [low, high];
}

const noiseOf = ({ positions }: Solid) => NOISE * positions.reduce((most, value) => Math.max(most, Math.abs(value)), 0);

/** A number that the engine refuses makes no part. */
function attempt<T>(work: () => T): T | null {
  try {
    return work();
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error;
    return null;
  }
}
