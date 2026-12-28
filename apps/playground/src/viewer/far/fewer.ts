/** The same shape with fewer triangles, for where nobody can see the difference. */
import type { MeshoptSimplifier } from "meshoptimizer/simplifier";
import type { Geometry } from "../../engine/types.ts";

/** A choice among the corners of a shape. They stay as they are, so a skin that bends takes these triangles along. */
export type Few = Pick<Geometry, "indices" | "groups">;
export type Whole = Pick<Geometry, "positions" | "normals" | "colors" | "uvs" | "indices" | "groups">;

/** With more than this share of the triangles, two lists are not worth their memory. */
const WORTH = 0.75;
/**
 * How much a normal, a colour and a place in the image count beside the places of the corners. The
 * simplifier takes the mean over each triangle, so what the eye sees is some 30 times as much. With
 * a normal that counts a tenth of this, the form is as good and a face gets blotches.
 */
const LIGHT = 2000;
const IMAGE = 20;

/**
 * No place of the surface moves by more than about `error`, in the unit of the shape. Each colour keeps
 * its border, corner by corner, so nothing opens between two of them. `null` when it is not worth it.
 */
export function fewer(simplifier: typeof MeshoptSimplifier, shape: Whole, error: number): Few | null {
  const { positions, indices, groups } = shape;
  // The simplifier measures everything in the largest side of the shape.
  const share = error / simplifier.getScale(positions, 3);
  const { values, weights } = looks(shape, [
    [shape.normals, 3, share * LIGHT],
    [shape.colors, 4, share * LIGHT],
    // An image that covers the shape once moves as far as the surface does.
    [shape.uvs, 2, IMAGE],
  ]);
  const lists = groups.map(({ start, count }) => {
    const list = indices.slice(start, start + count);
    return simplifier.simplifyWithAttributes(list, positions, 3, values, weights.length, weights, null, 0, error, ["LockBorder", "ErrorAbsolute"])[0];
  });
  const count = lists.reduce((sum, { length }) => sum + length, 0);
  if (count > indices.length * WORTH) return null;
  const few: Few = { indices: new Uint32Array(count), groups: [] };
  let start = 0;
  lists.forEach((list, i) => {
    few.indices.set(list, start);
    few.groups.push({ start, count: list.length, material: groups[i].material });
    start += list.length;
  });
  return few;
}

/** What the light and the image need of each corner, side by side. */
function looks({ positions }: Whole, all: [list: Float32Array | null, size: number, weight: number][]): { values: Float32Array; weights: number[] } {
  const there = all.flatMap(([list, size, weight]) => (list ? [{ list, size, weight }] : []));
  const weights = there.flatMap(({ size, weight }) => Array<number>(size).fill(weight));
  const corners = positions.length / 3;
  const values = new Float32Array(corners * weights.length);
  let first = 0;
  for (const { list, size } of there) {
    for (let i = 0; i < corners; i++) for (let k = 0; k < size; k++) values[i * weights.length + first + k] = list[i * size + k];
    first += size;
  }
  return { values, weights };
}
