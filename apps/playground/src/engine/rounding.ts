/** Finds what the script calls one edge, by rounding it a little and looking at what else changed. */
import { corner, dot, find, minus, originOf, type Solid, spotAt, spotBefore } from "./origin.ts";
import type { EdgePlace, Rounding, Spot, Vec3 } from "./types.ts";

/** The first width to try, in sizes of the part. */
const TRIAL = 1e-3;
/** What a person who does not see the script can do about an edge that has no name of its own. */
const ALONE = "Ask in the chat to change only this edge";
/** The order that people say them in. */
const SPOKEN = ["front", "back", "left", "right", "top", "bottom", "sides"];

/** `build` gives the part after that many steps, and `round` the whole part with one edge rounded after a step. */
export function roundingOf(
  count: number,
  build: (step: number) => Solid | null,
  round: (step: number, name: string, width: number) => Solid | null,
  { sides, round: middle, lines }: EdgePlace,
): Rounding | null {
  const before = build(count - 1);
  const made = [...sides, ...(middle ? [middle] : [])].map((spot) => originOf(count, build, spot, () => false)?.step);
  if (!before || made.some((step) => step === undefined)) return null;
  const [a, b] = made as number[];
  const step = middle ? made[2]! : Math.max(a, b);
  const width = middle ? widthOf(sides, lines) : 0;
  const [first, second] = sides.map((spot) => namesOf(spotBefore(count, build, spot, step).normal));
  const names = first.flatMap((one) => second.map((other) => `between(${[one, other].sort((p, q) => SPOKEN.indexOf(p) - SPOKEN.indexOf(q)).join(", ")})`));
  // The rim of a cut keeps its name when the cut moves, and does not take the rims of other cuts.
  if (!middle && a !== b) names.unshift(...(a < b ? first : second).map((old) => `seam(${old})`));

  const trial = middle ? width / 2 : sizeOf(before) * TRIAL;
  const reach = middle ? width * 2 : trial * 3;
  let why: string | null = null;
  if (trial > 0) {
    for (const name of names) {
      try {
        const after = round(step, name, trial);
        const trouble = after ? troubleOf(before, after, lines, reach, middle !== null) : "The part would be gone";
        if (!trouble) return { step, name, why: null, width };
        why ??= trouble;
      } catch (error) {
        if (error instanceof WebAssembly.RuntimeError) throw error;
        // `matched 0 edges` says only that the name is a wrong guess.
        const words = (error as Error).message;
        if (words.includes("matched 0 edges")) continue;
        why ??= plain(words);
      }
    }
  }
  return { step, name: null, why: why ?? ALONE, width };
}

/** What the engine says, for a person who does not see the script. */
function plain(words: string): string {
  if (words.includes("already round")) return words.includes("other round edges") ? `Another round edge would change too. ${ALONE}` : ALONE;
  // The rest is about the trial, which nobody asked for, or about the mesh.
  return "The engine cannot round this edge";
}

/** What the engine calls a side that looks this way, the narrowest name first. */
function namesOf([x, y, z]: Vec3): string[] {
  if (z > 0.7) return ["top"];
  if (z < -0.7) return ["bottom"];
  const own = y < -0.7 ? ["front"] : y > 0.7 ? ["back"] : x < -0.7 ? ["left"] : x > 0.7 ? ["right"] : [];
  return Math.abs(z) < 0.3 ? [...own, "sides"] : own;
}

/** Why this is not the edge alone, or `null`. */
function troubleOf(before: Solid, after: Solid, lines: [Vec3, Vec3][], reach: number, wasRound: boolean): string | null {
  const [old, now] = [apart(before, after), apart(after, before)];
  if (!now.indices.length) return "The engine cannot round this edge";
  for (let triangle = 0; triangle < now.indices.length / 3; triangle++) {
    const spot = spotAt(now, { triangle, weights: [1 / 3, 1 / 3, 1 / 3] });
    if (!find(old, spot, sizeOf(before)) && distance(spot.at, lines) > reach) return `Other edges would change too. ${ALONE}`;
  }
  const isThere = ([a, b]: [Vec3, Vec3]) => holds(after, a.map((value, k) => (value + b[k]) / 2) as Vec3);
  return !wasRound && lines.some(isThere) ? `Only a piece of this edge would change. ${ALONE}` : null;
}

/** The triangles that the other solid does not have. */
function apart(solid: Solid, other: Solid): Solid {
  const keys = ({ positions, indices }: Solid) =>
    Array.from({ length: indices.length / 3 }, (_, triangle) => [0, 1, 2].map((k) => positions.subarray(3 * indices[3 * triangle + k], 3 * indices[3 * triangle + k] + 3).join()).sort().join(";"));
  const known = new Set(keys(other));
  const own = keys(solid);
  return { positions: solid.positions, indices: solid.indices.filter((_, i) => !known.has(own[Math.floor(i / 3)])) };
}

function sizeOf({ positions }: Solid): number {
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  positions.forEach((value, i) => {
    low[i % 3] = Math.min(low[i % 3], value);
    high[i % 3] = Math.max(high[i % 3], value);
  });
  return Math.hypot(...high.map((value, k) => value - low[k]));
}

/** Whether the surface goes through a place, whatever way it looks there. */
function holds(solid: Solid, at: Vec3): boolean {
  const near = sizeOf(solid) * 1e-5;
  for (let triangle = 0; triangle < solid.indices.length / 3; triangle++) {
    const { normal } = spotAt(solid, { triangle, weights: [1, 0, 0] });
    const [a, b, c] = [0, 1, 2].map((k) => corner(solid, 3 * triangle + k));
    if (Math.abs(dot(minus(at, a), normal)) > near) continue;
    const inside = [[a, b], [b, c], [c, a]].every(([p, q]) => {
      const [u, v] = [minus(q, p), minus(at, p)];
      const side = dot([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], normal);
      return side > -near * Math.hypot(...u);
    });
    if (inside) return true;
  }
  return false;
}

function distance(at: Vec3, lines: [Vec3, Vec3][]): number {
  return lines.reduce((least, [a, b]) => {
    const way = minus(b, a);
    const t = Math.min(1, Math.max(0, dot(minus(at, a), way) / (dot(way, way) || 1)));
    return Math.min(least, Math.hypot(...minus(at, a.map((value, k) => value + t * way[k]) as Vec3)));
  }, Infinity);
}

/** How far a round goes from where its two flat sides would meet. 0 when one of them is not flat. */
function widthOf([a, b]: [Spot, Spot], lines: [Vec3, Vec3][]): number {
  const cos = dot(a.normal, b.normal);
  if (Math.abs(cos) > 0.999) return 0;
  // Into side `a`, across the edge.
  const into = a.normal.map((value, k) => (value * cos - b.normal[k]) / Math.sqrt(1 - cos * cos)) as Vec3;
  const on = lines.flat().filter((point) => Math.abs(dot(minus(point, a.at), a.normal)) < 1e-4 * Math.hypot(...minus(point, a.at)));
  const from = dot(a.at, into) + dot(minus(b.at, a.at), b.normal) / dot(into, b.normal);
  const widths = on.map((point) => dot(point, into) - from);
  const [least, most] = [Math.min(...widths), Math.max(...widths)];
  // Rounds that run into each other are one face, and have no width.
  return most > 0 && most - least < 0.02 * most ? most : 0;
}
