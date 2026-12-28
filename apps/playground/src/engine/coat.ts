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

/**
 * Every short word of the language that chooses the face with this triangle and no other. `ends` are
 * farthest one way, and stay the same side when an edge beside it gets round. Knowing the faces takes
 * long in a fine mesh, so nobody asks for them before a word has the triangle.
 */
export function wordsOf(solid: Solid, triangle: number, facesOf: () => Faces): { sides: string[]; ends: string[] } {
  const total = solid.indices.length / 3;
  const { normals, middles } = looksOf(solid);
  const isOnly = (has: (one: number) => boolean) => {
    if (!has(triangle)) return false;
    const faces = facesOf();
    const face = faces.of(triangle);
    for (let one = 0; one < total; one++) if (has(one) !== (faces.of(one) === face)) return false;
    return true;
  };
  const near = sizeOf(solid) * 1e-4;
  const [sides, ends]: [string[], string[]] = [[], []];
  for (const [axis, [low, high]] of SIDES.entries()) {
    for (const [sign, [side, end]] of [[-1, low], [1, high]] as const) {
      if (isOnly((one) => sign * normals[3 * one + axis] > STEEP)) sides.push(side);
      let most = -Infinity;
      for (let one = 0; one < total; one++) most = Math.max(most, sign * middles[3 * one + axis]);
      if (isOnly((one) => most - sign * middles[3 * one + axis] < near)) ends.push(end);
    }
  }
  if (isOnly((one) => Math.abs(normals[3 * one + 2]) < UPRIGHT)) sides.push("sides");
  return { sides, ends };
}

/** Which way each triangle looks, and where its middle is. */
function looksOf(solid: Solid): { normals: Float64Array; middles: Float64Array } {
  const { positions, indices } = solid;
  const normals = new Float64Array(indices.length);
  const middles = new Float64Array(indices.length);
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [3 * indices[i], 3 * indices[i + 1], 3 * indices[i + 2]];
    for (let k = 0; k < 3; k++) {
      const [l, m] = [(k + 1) % 3, (k + 2) % 3];
      normals[i + k] = (positions[b + l] - positions[a + l]) * (positions[c + m] - positions[a + m]) - (positions[b + m] - positions[a + m]) * (positions[c + l] - positions[a + l]);
      middles[i + k] = (positions[a + k] + positions[b + k] + positions[c + k]) / 3;
    }
    const length = Math.sqrt(normals[i] ** 2 + normals[i + 1] ** 2 + normals[i + 2] ** 2) || 1;
    for (let k = 0; k < 3; k++) normals[i + k] /= length;
  }
  return { normals, middles };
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
