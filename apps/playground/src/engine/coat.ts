/** Finds what the script calls one side of a part, by painting it and looking at what else got the colour. */
import { apart, sizeOf } from "./apart.ts";
import type { Faces } from "./faces.ts";
import { corner, cross, dot, find, minus, type Solid, spotAt } from "./origin.ts";
import type { Vec3 } from "./types.ts";

/** The words of the language for each axis: what looks that way, and what is the farthest there. */
const SIDES = [
  [["left", "min_x"], ["right", "max_x"]],
  [["front", "min_y"], ["back", "max_y"]],
  [["bottom", "min_z"], ["top", "max_z"]],
] as const;
/** How much of its normal a side has along an axis when the engine says that it looks that way. */
const STEEP = 0.7;
/** What the engine still calls upright. */
const UPRIGHT = 0.3;

/** Every short word of the language that chooses this face and no other. `ends` are farthest one way, and stay the same side when an edge beside it gets round. */
export function wordsOf(solid: Solid, faces: Faces, face: number): { sides: string[]; ends: string[] } {
  const own = new Set(faces.triangles(face));
  const all = Array.from({ length: solid.indices.length / 3 }, (_, triangle) => {
    const { at, normal } = spotAt(solid, { triangle, weights: [1 / 3, 1 / 3, 1 / 3] });
    return { triangle, at, normal };
  });
  const isOnly = (found: typeof all) => found.length === own.size && found.every(({ triangle }) => own.has(triangle));
  const near = sizeOf(solid) * 1e-4;
  const [sides, ends]: [string[], string[]] = [[], []];
  for (const [axis, [low, high]] of SIDES.entries()) {
    for (const [sign, [side, end]] of [[-1, low], [1, high]] as const) {
      if (isOnly(all.filter(({ normal }) => sign * normal[axis] > STEEP))) sides.push(side);
      const most = all.reduce((far, { at }) => Math.max(far, sign * at[axis]), -Infinity);
      if (isOnly(all.filter(({ at }) => most - sign * at[axis] < near))) ends.push(end);
    }
  }
  if (isOnly(all.filter(({ normal }) => Math.abs(normal[2]) < UPRIGHT))) sides.push("sides");
  return { sides, ends };
}

/** Which of the six ways all of these triangles look. `null` when they do not agree. */
export function wayOf(side: Solid): string | null {
  const normals = Array.from({ length: side.indices.length / 3 }, (_, triangle) => spotAt(side, { triangle, weights: [1, 0, 0] }).normal);
  for (const [axis, [[low], [high]]] of SIDES.entries()) {
    if (normals.every((normal) => normal[axis] < -STEEP)) return low;
    if (normals.every((normal) => normal[axis] > STEEP)) return high;
  }
  return null;
}

/** Whether both are the same piece of surface, also when it is cut into other triangles. */
export function isSame(one: Solid, other: Solid): boolean {
  if (!one.indices.length) return false;
  const rest = apart(one, other);
  if (!rest.indices.length && one.indices.length === other.indices.length) return true;
  if (Math.abs(areaOf(one) - areaOf(other)) > 1e-4 * areaOf(other)) return false;
  const size = sizeOf(other);
  return Array.from({ length: rest.indices.length / 3 }, (_, triangle) => triangle).every((triangle) => find(other, spotAt(rest, { triangle, weights: [1 / 3, 1 / 3, 1 / 3] }), size));
}

/** Only these triangles. */
export const partOf = ({ positions, indices }: Solid, triangles: number[]): Solid => ({ positions, indices: Uint32Array.from(triangles.flatMap((one) => [0, 1, 2].map((k) => indices[3 * one + k]))) });

function areaOf(solid: Solid): number {
  let area = 0;
  for (let at = 0; at < solid.indices.length; at += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => corner(solid, at + k));
    const across: Vec3 = cross(minus(b, a), minus(c, a));
    area += Math.sqrt(dot(across, across)) / 2;
  }
  return area;
}
