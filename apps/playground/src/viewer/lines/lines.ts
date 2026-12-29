/** The sharp edges of a part with many triangles: the lines of `EdgesGeometry` of three.js, in a quarter of the time. */
import type { Geometry } from "../../engine/types.ts";

export type Solid = Pick<Geometry, "positions" | "indices">;

/** Corners that are nearer than this are the same one. */
const FINE = 1e4;

/** Both ends of each line: where two triangles turn by more than `degrees`, and where one ends without another. */
export function linesOf({ positions, indices }: Solid, degrees = 1): Float32Array<ArrayBuffer> {
  const flat = Math.cos((degrees * Math.PI) / 180);
  const names = weld(positions);
  const normals = new Float64Array(indices.length);
  const next = (i: number) => (i % 3 === 2 ? i - 2 : i + 1);
  // A line that waits for the triangle at its other side, at a number made of its two ends.
  const size = 2 ** Math.ceil(Math.log2(indices.length + 1));
  const table = new Int32Array(size).fill(-1);
  const isMet = new Uint8Array(indices.length);
  const find = (from: number, to: number) => {
    let at = hash(from, to, 0) & (size - 1);
    while (table[at] >= 0 && (names[indices[table[at]]] !== from || names[indices[next(table[at])]] !== to)) at = (at + 1) & (size - 1);
    return at;
  };
  const sharp: number[] = [];
  for (let first = 0; first < indices.length; first += 3) {
    const [a, b, c] = [names[indices[first]], names[indices[first + 1]], names[indices[first + 2]]];
    if (a === b || b === c || c === a) continue;
    setNormal(positions, indices, first, normals);
    for (let i = first; i < first + 3; i++) {
      const [from, to] = [names[indices[i]], names[indices[next(i)]]];
      const other = table[find(to, from)];
      // A third triangle at a line starts it again.
      if (other >= 0 && !isMet[other]) {
        isMet[other] = 1;
        const there = other - (other % 3);
        if (normals[first] * normals[there] + normals[first + 1] * normals[there + 1] + normals[first + 2] * normals[there + 2] <= flat) sharp.push(i);
        continue;
      }
      const own = find(from, to);
      if (table[own] < 0) table[own] = i;
    }
  }
  for (const i of table) if (i >= 0 && !isMet[i]) sharp.push(i);
  const lines = new Float32Array(6 * sharp.length);
  sharp.forEach((i, line) => {
    [indices[i], indices[next(i)]].forEach((corner, end) => lines.set(positions.subarray(3 * corner, 3 * corner + 3), 6 * line + 3 * end));
  });
  return lines;
}

const hash = (x: number, y: number, z: number) => {
  const mixed = Math.imul(Math.imul(Math.imul(x, 73856093) ^ y, 19349663) ^ z, 83492791);
  return mixed ^ (mixed >>> 15);
};

/** One number for each place. A corner is there once for each way that it looks. */
function weld(positions: Float32Array): Uint32Array {
  const places = Float64Array.from(positions, (value) => Math.round(value * FINE) + 0);
  const names = new Uint32Array(positions.length / 3);
  const size = 2 ** Math.ceil(Math.log2(2 * names.length + 2));
  const table = new Int32Array(size).fill(-1);
  for (let i = 0; i < names.length; i++) {
    const [x, y, z] = [places[3 * i], places[3 * i + 1], places[3 * i + 2]];
    let at = hash(x, y, z) & (size - 1);
    while (table[at] >= 0 && (places[3 * table[at]] !== x || places[3 * table[at] + 1] !== y || places[3 * table[at] + 2] !== z)) at = (at + 1) & (size - 1);
    if (table[at] < 0) table[at] = i;
    names[i] = table[at];
  }
  return names;
}

/** Writes the normal of the triangle that starts at `first`. */
function setNormal(positions: Float32Array, indices: Uint32Array, first: number, normals: Float64Array): void {
  const [a, b, c] = [3 * indices[first], 3 * indices[first + 1], 3 * indices[first + 2]];
  const [ux, uy, uz] = [positions[c] - positions[b], positions[c + 1] - positions[b + 1], positions[c + 2] - positions[b + 2]];
  const [vx, vy, vz] = [positions[a] - positions[b], positions[a + 1] - positions[b + 1], positions[a + 2] - positions[b + 2]];
  const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const length = Math.hypot(x, y, z);
  if (!length) return;
  normals[first] = x / length;
  normals[first + 1] = y / length;
  normals[first + 2] = z / length;
}
