import { type Box3, Vector3 } from "three";

/** A shape in the scene, and what is around it. */
export interface Solid {
  /** x, y and z of each corner, one after the other. */
  positions: Float32Array;
  /** Column-major. One for each copy. */
  matrices: number[][];
  box: Box3;
}

/** How far the shapes go in a direction, from the origin. A box around them would say more than they fill. */
export function reach(solids: Solid[], direction: Vector3): number {
  let most = -Infinity;
  const corner = new Vector3();
  const { x, y, z } = direction;
  for (const { positions, matrices, box } of solids) {
    corner.set(x > 0 ? box.max.x : box.min.x, y > 0 ? box.max.y : box.min.y, z > 0 ? box.max.z : box.min.z);
    // Nothing in the box can go further, so most shapes need no look.
    if (corner.dot(direction) <= most) continue;
    for (const m of matrices) {
      const [a, b, c] = [0, 4, 8].map((k) => m[k] * x + m[k + 1] * y + m[k + 2] * z);
      const start = m[12] * x + m[13] * y + m[14] * z;
      for (let i = 0; i < positions.length; i += 3) most = Math.max(most, start + a * positions[i] + b * positions[i + 1] + c * positions[i + 2]);
    }
  }
  return most;
}
