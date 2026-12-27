/** How thin the walls of a solid are, and where. */
import type { Solid } from "./origin.ts";
import type { Vec3 } from "./types.ts";

export interface Wall {
  thickness: number;
  at: Vec3;
  /** The axis that is nearest to the way through the wall. */
  across: "x" | "y" | "z";
}

export interface Walls {
  /** Between two faces that run along each other, as in a plate: one for each axis that has any, the thinnest first. */
  thinnest: Wall[];
  /** Between two faces that meet at an angle, if that is thinner still. It gets thinner towards the edge and is no fault by itself. */
  wedge: Wall | null;
  typical: number;
}

const MOST_RAYS = 300;
const FEWEST_RAYS = 64;
/** A cut leaves slivers at its edge. A face with less than this part of the surface is no wall. */
const SLIVER = 1e-6;
/** Triangles that all the rays together meet. It keeps the largest part that the engine makes under half a second. */
const MOST_TESTS = 20_000_000;
/** The cosine of 10 degrees. */
const ALONG = 0.985;

/** Goes straight in from the middle of many faces until the other side. */
export function wallsOf({ positions, indices }: Solid): Walls | null {
  const count = indices.length / 3;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  positions.forEach((value, i) => {
    min[i % 3] = Math.min(min[i % 3], value);
    max[i % 3] = Math.max(max[i % 3], value);
  });
  const skin = 1e-5 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);

  // One corner, two sides and the normal of each triangle.
  const shape = new Float64Array(12 * count);
  const areas = new Float64Array(count);
  let total = 0;
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [3 * indices[3 * t], 3 * indices[3 * t + 1], 3 * indices[3 * t + 2]];
    for (let k = 0; k < 3; k++) {
      shape[12 * t + k] = positions[a + k];
      shape[12 * t + 3 + k] = positions[b + k] - positions[a + k];
      shape[12 * t + 6 + k] = positions[c + k] - positions[a + k];
    }
    const [ux, uy, uz, vx, vy, vz] = shape.subarray(12 * t + 3, 12 * t + 9);
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(...normal);
    for (let k = 0; k < 3; k++) shape[12 * t + 9 + k] = length ? normal[k] / length : 0;
    total += areas[t] = length / 2;
  }

  // The largest faces, and some of all the others, so that a small rib counts too.
  const faces = [...areas.keys()].filter((t) => areas[t] > total * SLIVER).sort((a, b) => areas[b] - areas[a] || a - b);
  const rays = Math.max(FEWEST_RAYS, Math.min(MOST_RAYS, Math.floor(MOST_TESTS / count)));
  const largest = faces.slice(0, Math.floor(rays / 3));
  const others = faces.slice(largest.length);
  const step = Math.max(1, others.length / (rays - largest.length));
  for (let i = 0; i < others.length; i += step) largest.push(others[Math.floor(i)]);

  const walls: (Wall & { isAlong: boolean })[] = [];
  for (const face of largest) {
    const own = shape.subarray(12 * face, 12 * face + 12);
    const inward: Vec3 = [-own[9], -own[10], -own[11]];
    const start = [0, 1, 2].map((k) => own[k] + (own[3 + k] + own[6 + k]) / 3) as Vec3;
    const hit = firstHit(shape, start, inward, skin);
    if (!hit) continue;
    const across = -(shape[12 * hit.triangle + 9] * own[9] + shape[12 * hit.triangle + 10] * own[10] + shape[12 * hit.triangle + 11] * own[11]);
    if (across <= 0.5) continue;
    const [x, y, z] = inward.map(Math.abs);
    walls.push({
      thickness: hit.distance,
      at: start.map((value, k) => value + (inward[k] * hit.distance) / 2) as Vec3,
      across: z >= x && z >= y ? "z" : x >= y ? "x" : "y",
      isAlong: across >= ALONG,
    });
  }
  if (!walls.length) return null;
  walls.sort((a, b) => a.thickness - b.thickness);
  const strip = ({ thickness, at, across }: Wall): Wall => ({ thickness, at, across });
  const along = walls.filter(({ isAlong }) => isAlong);
  const thinnest = along.filter(({ across }, i) => along.findIndex((one) => one.across === across) === i).map(strip);
  const wedge = walls.find(({ isAlong }) => !isAlong);
  const isThinner = wedge && (!thinnest.length || wedge.thickness < thinnest[0].thickness - skin);
  return { thinnest, wedge: isThinner ? strip(wedge) : null, typical: walls[walls.length >> 1].thickness };
}

function firstHit(shape: Float64Array, [sx, sy, sz]: Vec3, [dx, dy, dz]: Vec3, skin: number): { triangle: number; distance: number } | null {
  let triangle = -1;
  let distance = Infinity;
  // Millions of times, so no lists in here.
  for (let i = 0; i < shape.length; i += 12) {
    const ux = shape[i + 3], uy = shape[i + 4], uz = shape[i + 5];
    const vx = shape[i + 6], vy = shape[i + 7], vz = shape[i + 8];
    const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx;
    const size = ux * px + uy * py + uz * pz;
    if (!size) continue;
    const tx = sx - shape[i], ty = sy - shape[i + 1], tz = sz - shape[i + 2];
    const u = (tx * px + ty * py + tz * pz) / size;
    // A little more than the triangle, so that nothing passes between two of them.
    if (!(u >= -1e-9 && u <= 1 + 1e-9)) continue;
    const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux;
    const v = (dx * qx + dy * qy + dz * qz) / size;
    if (!(v >= -1e-9 && u + v <= 1 + 1e-9)) continue;
    const t = (vx * qx + vy * qy + vz * qz) / size;
    if (t > skin && t < distance) [triangle, distance] = [i / 12, t];
  }
  return triangle < 0 ? null : { triangle, distance };
}
