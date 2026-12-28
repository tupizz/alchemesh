/** What two solids do not share. */
import type { Solid } from "./origin.ts";

/** The triangles that the other solid does not have. */
export function apart(solid: Solid, other: Solid): Solid {
  const keys = ({ positions, indices }: Solid) =>
    Array.from({ length: indices.length / 3 }, (_, triangle) => [0, 1, 2].map((k) => positions.subarray(3 * indices[3 * triangle + k], 3 * indices[3 * triangle + k] + 3).join()).sort().join(";"));
  const known = new Set(keys(other));
  const own = keys(solid);
  return { positions: solid.positions, indices: solid.indices.filter((_, i) => !known.has(own[Math.floor(i / 3)])) };
}

/** From corner to corner. */
export function sizeOf({ positions }: Pick<Solid, "positions">): number {
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  positions.forEach((value, i) => {
    low[i % 3] = Math.min(low[i % 3], value);
    high[i % 3] = Math.max(high[i % 3], value);
  });
  return Math.hypot(...high.map((value, k) => value - low[k]));
}
