/** How far one solid goes into another. */
import type { Solid } from "./origin.ts";

/** Pairs of a corner and a triangle. A pair of parts takes some milliseconds with this many. */
const MOST_TESTS = 200_000;

/** The way from the corner of `inner` that is deepest in `outer` to the surface of `outer`, or 0 when none is in it. */
export function depthOf(inner: Solid, outer: Solid): number {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  outer.positions.forEach((value, i) => {
    min[i % 3] = Math.min(min[i % 3], value);
    max[i % 3] = Math.max(max[i % 3], value);
  });
  // Each corner is there once for every face that it belongs to.
  const corners = new Map<string, [number, number, number]>();
  const { positions } = inner;
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
    if (x > min[0] && x < max[0] && y > min[1] && y < max[1] && z > min[2] && z < max[2]) corners.set(`${x} ${y} ${z}`, [x, y, z]);
  }
  const all = [...corners.values()];
  const step = Math.max(1, (all.length * outer.indices.length) / 3 / MOST_TESTS);
  let deepest = 0;
  for (let i = 0; i < all.length; i += step) deepest = Math.max(deepest, depthAt(all[Math.floor(i)], outer));
  return deepest;
}

/** The way from a point in a solid to its surface, or 0 when the point is not in it. */
export function depthAt([x, y, z]: [number, number, number], { positions, indices }: Solid): number {
  let turn = 0;
  let nearest = Infinity;
  // Hundreds of thousands of times, so no lists in here.
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [3 * indices[t], 3 * indices[t + 1], 3 * indices[t + 2]];
    const ax = positions[a] - x, ay = positions[a + 1] - y, az = positions[a + 2] - z;
    const bx = positions[b] - x, by = positions[b + 1] - y, bz = positions[b + 2] - z;
    const cx = positions[c] - x, cy = positions[c + 1] - y, cz = positions[c + 2] - z;
    const la = Math.sqrt(ax * ax + ay * ay + az * az), lb = Math.sqrt(bx * bx + by * by + bz * bz), lc = Math.sqrt(cx * cx + cy * cy + cz * cz);
    // The part of the view that the triangle fills. Around a point inside, all of them fill the whole view.
    const volume = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    turn += Math.atan2(volume, la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (bx * cx + by * cy + bz * cz) * la + (cx * ax + cy * ay + cz * az) * lb);
    nearest = Math.min(nearest, toTriangle(ax, ay, az, bx, by, bz, cx, cy, cz));
  }
  return Math.abs(turn) > Math.PI ? Math.sqrt(nearest) : 0;
}

/** The square of the way from zero to a triangle. */
function toTriangle(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): number {
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const size = nx * nx + ny * ny + nz * nz;
  if (size) {
    // Straight above the triangle its plane is nearest. Otherwise one of its sides is.
    const v = ((ay * uz - az * uy) * nx + (az * ux - ax * uz) * ny + (ax * uy - ay * ux) * nz) / size;
    const u = ((vy * az - vz * ay) * nx + (vz * ax - vx * az) * ny + (vx * ay - vy * ax) * nz) / size;
    if (u >= 0 && v >= 0 && u + v <= 1) return (ax * nx + ay * ny + az * nz) ** 2 / size;
  }
  return Math.min(toSide(ax, ay, az, bx, by, bz), toSide(bx, by, bz, cx, cy, cz), toSide(cx, cy, cz, ax, ay, az));
}

function toSide(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const length = ux * ux + uy * uy + uz * uz;
  const along = length ? Math.min(1, Math.max(0, -(ax * ux + ay * uy + az * uz) / length)) : 0;
  return (ax + along * ux) ** 2 + (ay + along * uy) ** 2 + (az + along * uz) ** 2;
}
