/** Finds the step of the script that made a face, by building the part one step at a time. */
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
    const isCarried = sameItems(before.indices, now.indices);
    if (isCarried) place = spotAt(before, hold);
    const held = find(before, place);
    if (!held) return { step, alike: isRepeated(step) ? countPlaces(now, before) : 1 };
    [now, hold] = [before, held];
  }
  return { step: 0, alike: 1 };
}

/** How many separate places a step changed. */
function countPlaces(now: Solid, before: Solid): number {
  const faces = new Faces(now);
  const first = new Map<number, number>();
  for (let triangle = 0; triangle < now.indices.length / 3; triangle++) if (!first.has(faces.of(triangle))) first.set(faces.of(triangle), triangle);
  const made = [...first].filter(([, triangle]) => !find(before, spotAt(now, { triangle, weights: [1 / 3, 1 / 3, 1 / 3] })));
  return faces.pieces(new Set(made.map(([face]) => face)));
}

function sameItems(a: Uint32Array, b: Uint32Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

const corner = ({ positions, indices }: Solid, at: number): Vec3 => [positions[3 * indices[at]], positions[3 * indices[at] + 1], positions[3 * indices[at] + 2]];
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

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
function find(solid: Solid, { at, normal }: Spot): Hold | null {
  const { positions, indices } = solid;
  let size = 0;
  for (const value of positions) size = Math.max(size, Math.abs(value));
  // The corners have the precision of 32 bits.
  const near = size * 2e-6;
  for (let triangle = 0; triangle < indices.length / 3; triangle++) {
    const a = corner(solid, 3 * triangle);
    const [b, c] = [corner(solid, 3 * triangle + 1), corner(solid, 3 * triangle + 2)];
    const across = cross(minus(b, a), minus(c, a));
    const area = Math.hypot(...across);
    if (!area || dot(across, normal) < area * 0.9999) continue;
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
