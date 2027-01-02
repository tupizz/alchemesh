/** Finds the step of the script that made a face, by building the part one step at a time. */
import { apart } from "./apart.ts";
import { Faces } from "./faces.ts";
import type { Origin, Spot, Vec3 } from "./types.ts";

/** A part after some of its steps, in the scene. */
export interface Solid {
  positions: Float32Array;
  indices: Uint32Array;
}

/** Where a spot is on a solid: the triangle, and how much each of its corners counts. */
interface Hold {
  triangle: number;
  weights: Vec3;
}

/**
 * The first step whose surface has the spot. `build` gives the part after that many steps, or `null`
 * when it is not a solid yet. A step that only moves or bends the part takes the spot with it.
 */
export function originOf(count: number, build: (step: number) => Solid | null, spot: Spot, isRepeated: (step: number) => boolean): Origin | null {
  let now = build(count - 1);
  let hold = now && find(now, spot);
  if (!now || !hold) return null;
  let place = spot;
  for (let step = count - 1; step > 0; step--) {
    const before = build(step - 1);
    if (!before) return { step, alike: 1 };
    place = carriedBack(before, now, hold, place);
    const held = find(before, place);
    if (!held) return { step, alike: isRepeated(step) ? countPlaces(now, before) : 1 };
    [now, hold] = [before, held];
  }
  return { step: 0, alike: 1 };
}

/**
 * Takes a place of the scene to where the statement of the part made it. A joint that comes later can
 * have moved the part from there to where it is `now`.
 */
export function unmoved(now: Solid | null, made: Solid | null): (point: Vec3) => Vec3 {
  if (!now || !made || (now.positions.length === made.positions.length && now.positions.every((value, i) => value === made.positions[i]))) return (point) => point;
  return motionOf(now, made) ?? ((point) => point);
}

/** How far the points go along a way. */
export function spanOf(positions: Solid["positions"], [x, y, z]: Vec3): number {
  let [low, high] = [Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    const far = positions[i] * x + positions[i + 1] * y + positions[i + 2] * z;
    low = Math.min(low, far);
    high = Math.max(high, far);
  }
  return high - low;
}

/** The same for a spot, which also turns. */
export function spotThrough(move: (point: Vec3) => Vec3, { at, normal }: Spot): Spot {
  const moved = move(at);
  const way = minus(move([at[0] + normal[0], at[1] + normal[1], at[2] + normal[2]]), moved);
  const length = Math.hypot(...way) || 1;
  return { at: moved, normal: way.map((value) => value / length) as Vec3 };
}

/** Where a spot was after an earlier step, before the later ones moved it. */
export function spotBefore(count: number, build: (step: number) => Solid | null, spot: Spot, step: number): Spot {
  let place = spot;
  let now = build(count - 1);
  for (let k = count - 1; k > step; k--) {
    const before = build(k - 1);
    const hold = now && find(now, place);
    if (now && before && hold) place = carriedBack(before, now, hold, place);
    now = before;
  }
  return place;
}

/** How many separate places a step changed. */
function countPlaces(now: Solid, before: Solid): number {
  const faces = new Faces(now);
  const first = new Map<number, number>();
  for (let triangle = 0; triangle < now.indices.length / 3; triangle++) if (!first.has(faces.of(triangle))) first.set(faces.of(triangle), triangle);
  const made = [...first].filter(([, triangle]) => !find(before, spotAt(now, { triangle, weights: [1 / 3, 1 / 3, 1 / 3] })));
  return faces.pieces(new Set(made.map(([face]) => face)));
}

/** Where a spot was before a step that moves or bends the part. Another step leaves it where it is. */
function carriedBack(before: Solid, now: Solid, hold: Hold, spot: Spot): Spot {
  // Paint on some of the faces lists the same triangles in another order.
  if (isSameSurface(before, now)) return spot;
  if (sameItems(before.indices, now.indices)) return spotAt(before, hold);
  // A moved part can have some of its flat sides cut into other triangles.
  const back = motionOf(now, before);
  if (!back) return spot;
  const [a, b, c] = [0, 1, 2].map((k) => back(corner(now, 3 * hold.triangle + k)));
  const normal = cross(minus(b, a), minus(c, a));
  const length = Math.hypot(...normal) || 1;
  return { at: back(spot.at), normal: normal.map((value) => value / length) as Vec3 };
}

/** What takes nearly all corners of one solid to those of the other, when they are listed in the same order. */
function motionOf(from: Solid, to: Solid): ((point: Vec3) => Vec3) | null {
  const count = from.positions.length / 3;
  if (to.positions.length !== from.positions.length || count < 4) return null;
  const at = ({ positions }: Solid, i: number): Vec3 => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
  const size = from.positions.reduce((most, value) => Math.max(most, Math.abs(value)), 0) + to.positions.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  // Four corners give the motion, and any of them can be of a side that is cut in another way.
  for (let attempt = 0; attempt < 40; attempt++) {
    const [start, second, third, fourth] = [0, 7919, 104729, 1299709].map((step) => (attempt * (step + 31) + (step % 97) * Math.ceil(count / 97)) % count);
    const o = at(from, start);
    const [u, v, w] = [second, third, fourth].map((i) => minus(at(from, i), o));
    const across = cross(u, v);
    const volume = dot(across, w);
    if (Math.abs(volume) <= 1e-3 * Math.hypot(...u) * Math.hypot(...v) * Math.hypot(...w)) continue;
    const goal = at(to, start);
    const [p, q, r] = [second, third, fourth].map((i) => minus(at(to, i), goal));
    const [vw, wu] = [cross(v, w), cross(w, u)];
    const move = (point: Vec3): Vec3 => {
      const way = minus(point, o);
      const [x, y, z] = [dot(vw, way), dot(wu, way), dot(across, way)].map((part) => part / volume);
      return goal.map((value, k) => value + x * p[k] + y * q[k] + z * r[k]) as Vec3;
    };
    let same = 0;
    for (let i = 0; i < count; i++) if (Math.hypot(...minus(move(at(from, i)), at(to, i))) < 2e-5 * size) same++;
    if (same > 0.8 * count) return move;
  }
  return null;
}

function isSameSurface(a: Solid, b: Solid): boolean {
  if (a.indices.length !== b.indices.length) return false;
  // Telling most of the others apart takes no time.
  const sum = ({ positions, indices }: Solid) => indices.reduce((total, i) => total + Math.abs(positions[3 * i]) + 2 * Math.abs(positions[3 * i + 1]) + 3 * Math.abs(positions[3 * i + 2]), 0);
  const total = sum(a);
  return Math.abs(total - sum(b)) <= 1e-9 * total && !apart(a, b).indices.length;
}

function sameItems(a: Uint32Array, b: Uint32Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

export const corner = ({ positions, indices }: Solid, at: number): Vec3 => [positions[3 * indices[at]], positions[3 * indices[at] + 1], positions[3 * indices[at] + 2]];
export const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function spotAt(solid: Solid, { triangle, weights }: Hold): Spot {
  const [a, b, c] = [0, 1, 2].map((k) => corner(solid, 3 * triangle + k));
  const normal = cross(minus(b, a), minus(c, a));
  const length = Math.hypot(...normal) || 1;
  return {
    at: [0, 1, 2].map((k) => a[k] * weights[0] + b[k] * weights[1] + c[k] * weights[2]) as Vec3,
    normal: normal.map((value) => value / length) as Vec3,
  };
}

/** The triangle that the spot lies on and that looks the same way. */
export function find(solid: Solid, { at, normal }: Spot, size = 0): Hold | null {
  const { positions, indices } = solid;
  for (const value of positions) size = Math.max(size, Math.abs(value));
  // The corners have the precision of 32 bits.
  const near = size * 2e-6;
  const [nx, ny, nz] = normal;
  for (let triangle = 0; triangle < indices.length / 3; triangle++) {
    // Nearly all of them look another way, and a part can have a hundred thousand, so no lists until here.
    const [i, j, k] = [3 * indices[3 * triangle], 3 * indices[3 * triangle + 1], 3 * indices[3 * triangle + 2]];
    const ux = positions[j] - positions[i], uy = positions[j + 1] - positions[i + 1], uz = positions[j + 2] - positions[i + 2];
    const vx = positions[k] - positions[i], vy = positions[k + 1] - positions[i + 1], vz = positions[k + 2] - positions[i + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const area = Math.sqrt(x * x + y * y + z * z);
    if (!area || x * nx + y * ny + z * nz < area * 0.9999) continue;
    const across: Vec3 = [x, y, z];
    const [a, b, c] = [0, 1, 2].map((k) => corner(solid, 3 * triangle + k));
    if (Math.abs(dot(minus(at, a), across)) > near * area) continue;
    const weights = [cross(minus(c, b), minus(at, b)), cross(minus(a, c), minus(at, c)), cross(minus(b, a), minus(at, a))].map((part) => dot(part, across) / area ** 2) as Vec3;
    if (weights.every((weight) => weight > -1e-4)) return { triangle, weights };
  }
  return null;
}

/** The corners of a mesh, where a matrix puts them. */
export function placed(positions: Float32Array, m: readonly number[]): Float32Array {
  const moved = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
    for (let k = 0; k < 3; k++) moved[i + k] = m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12];
  }
  return moved;
}
