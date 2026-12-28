/** The faces of a part, as a person sees them: a flat side, the wall of a hole, a round. */
import type { Geometry } from "./types.ts";

/** Two triangles that turn less than this are one flat side. */
const FLAT = Math.cos((0.5 * Math.PI) / 180);
/** Two flat sides that turn more than this meet in an edge. */
const SMOOTH = Math.cos((40 * Math.PI) / 180);
/** The strips of one round are equally wide, and the side that it ends in is not. */
const ALIKE = 1.6;
/** A flat side turns into the first strip of its round about half as far as the strips turn into each other. */
const HALF = [0.45, 0.55];
/** Two turns are the same way when the cosine between their axes is more than this. */
const STRAIGHT = 0.999;

/** Where two faces meet. */
export interface Edge {
  /** For an edge that is round already, the sides that it is between. */
  faces: [number, number];
  /** The round itself. `null` when the edge is sharp. */
  round: number | null;
  /** Both ends of each line of it, as places in the positions of the geometry. */
  lines: [number, number][];
}

/** From one flat side to the next. */
interface Turn {
  to: number;
  angle: number;
  /** The axis, of length 1. */
  way: number[];
}

/** A line that two faces share. */
interface Border {
  faces: [number, number];
  isSharp: boolean;
  line: [number, number];
  corners: [number, number];
  length: number;
}

export class Faces {
  readonly count: number;
  #borders: Border[] = [];
  /** The face of each triangle. */
  #faces: Uint32Array;
  #neighbours: Set<number>[];

  constructor({ positions, indices }: Pick<Geometry, "positions" | "indices">) {
    const total = indices.length / 3;
    const corners = weld(positions, indices);
    const normals = new Float64Array(total * 3);
    const areas = new Float64Array(total);
    for (let i = 0; i < total; i++) {
      const [a, b, c] = [3 * indices[3 * i], 3 * indices[3 * i + 1], 3 * indices[3 * i + 2]];
      const [ux, uy, uz] = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
      const [vx, vy, vz] = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
      const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const length = Math.hypot(x, y, z);
      areas[i] = length / 2;
      if (length) normals.set([x / length, y / length, z / length], 3 * i);
    }
    const cos = (a: number, b: number) => normals[3 * a] * normals[3 * b] + normals[3 * a + 1] * normals[3 * b + 1] + normals[3 * a + 2] * normals[3 * b + 2];

    const borders = shared(corners, positions, indices);
    const flat = new Groups(total);
    for (const [a, b] of borders) if (cos(a, b) > FLAT) flat.join(a, b);
    const sizes = new Float64Array(total);
    areas.forEach((area, i) => (sizes[flat.of(i)] += area));

    // How long two flat sides touch says how wide each of them is there.
    const touching = new Map<number, { a: number; b: number; one: number; other: number; length: number }>();
    for (const [one, other, length] of borders) {
      const [a, b] = [flat.of(one), flat.of(other)].sort((x, y) => x - y);
      if (a === b) continue;
      const known = touching.get(a * total + b);
      if (known) known.length += length;
      else touching.set(a * total + b, { a, b, one, other, length });
    }
    // Which way the surface turns from each flat side to the next ones, and how far.
    const turns = new Map<number, Turn[]>();
    const turnsOf = (side: number) => turns.get(side) ?? turns.set(side, []).get(side)!;
    for (const { a, b, one, other } of touching.values()) {
      if (cos(one, other) <= SMOOTH) continue;
      const [p, q] = [one, other].map((triangle) => normals.subarray(3 * triangle, 3 * triangle + 3));
      const axis = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
      const sin = Math.hypot(...axis);
      const angle = Math.atan2(sin, cos(one, other));
      const way = axis.map((value) => value / sin);
      const [from, to] = flat.of(one) === a ? [a, b] : [b, a];
      turnsOf(from).push({ to, angle, way });
      turnsOf(to).push({ to: from, angle, way: way.map((value) => -value) });
    }
    const along = (a: Turn, b: Turn) => a.way.reduce((sum, value, k) => sum + value * b.way[k], 0);
    const isStart = (turn: Turn) => turnsOf(turn.to).some((next) => along(turn, next) > STRAIGHT && turn.angle > HALF[0] * next.angle && turn.angle < HALF[1] * next.angle);
    /** Whether `a` is a side that a round begins at, and `b` the first strip of it. The strips behind a strip turn as far as the ones before it. */
    const begins = (a: number, b: number) => {
      const turn = turnsOf(a).find(({ to }) => to === b)!;
      return isStart(turn) && turnsOf(a).every((other) => along(turn, other) > -STRAIGHT || isStart(other));
    };
    const round = new Groups(total);
    for (let i = 0; i < total; i++) round.join(i, flat.of(i));
    for (const { a, b, one, other } of touching.values()) {
      const [small, large] = [sizes[a], sizes[b]].sort((x, y) => x - y);
      if (cos(one, other) > SMOOTH && large < small * ALIKE && !begins(a, b) && !begins(b, a)) round.join(a, b);
    }

    const names = new Map<number, number>();
    this.#faces = Uint32Array.from({ length: total }, (_, i) => {
      const root = round.of(i);
      if (!names.has(root)) names.set(root, names.size);
      return names.get(root)!;
    });
    this.count = names.size;
    for (const [one, other, length, ...ends] of borders) {
      const faces = [this.#faces[one], this.#faces[other]].sort((x, y) => x - y) as [number, number];
      if (faces[0] === faces[1]) continue;
      this.#borders.push({ faces, isSharp: cos(one, other) <= SMOOTH, line: [indices[ends[0]], indices[ends[1]]], corners: [corners[ends[0]], corners[ends[1]]], length });
    }
    this.#neighbours = Array.from({ length: this.count }, () => new Set());
    for (const { one, other } of touching.values()) {
      const [a, b] = [this.#faces[one], this.#faces[other]];
      if (a === b) continue;
      this.#neighbours[a].add(b);
      this.#neighbours[b].add(a);
    }
  }

  of(triangle: number): number {
    return this.#faces[triangle];
  }

  triangles(face: number): number[] {
    const found: number[] = [];
    this.#faces.forEach((one, triangle) => one === face && found.push(triangle));
    return found;
  }

  /** The sharp edges around a face. */
  around(face: number): Edge[] {
    const left = new Map<number, Border[]>();
    for (const border of this.#borders) {
      if (!border.isSharp || !border.faces.includes(face)) continue;
      const other = border.faces[0] === face ? border.faces[1] : border.faces[0];
      left.set(other, [...(left.get(other) ?? []), border]);
    }
    // Two faces can meet in several places, as the sides of a slot and the top do.
    return [...left.values()].flatMap((borders) => {
      const ends = new Map<number, number>();
      const groups = new Groups(borders.length);
      borders.forEach(({ corners }, i) => {
        for (const corner of corners) {
          if (ends.has(corner)) groups.join(i, ends.get(corner)!);
          else ends.set(corner, i);
        }
      });
      const edges = new Map<number, Edge>();
      borders.forEach(({ faces, line }, i) => {
        const edge = edges.get(groups.of(i));
        if (edge) edge.lines.push(line);
        else edges.set(groups.of(i), { faces, round: null, lines: [line] });
      });
      return [...edges.values()];
    });
  }

  /** The edge that a face rounds. `null` for a face that does not run smoothly into two others. */
  roundedBy(face: number): Edge | null {
    const sides = new Map<number, { length: number; lines: [number, number][] }>();
    for (const { faces, isSharp, line, length } of this.#borders) {
      if (isSharp || !faces.includes(face)) continue;
      const other = faces[0] === face ? faces[1] : faces[0];
      const side = sides.get(other) ?? { length: 0, lines: [] };
      side.length += length;
      side.lines.push(line);
      sides.set(other, side);
    }
    const [one, other] = [...sides].sort(([, a], [, b]) => b.length - a.length);
    return one && other ? { faces: [one[0], other[0]], round: face, lines: [...one[1].lines, ...other[1].lines] } : null;
  }

  /** How many pieces these faces are, when the ones that touch are one piece. */
  pieces(faces: ReadonlySet<number>): number {
    const left = new Set(faces);
    let count = 0;
    for (const first of left) {
      count++;
      const next = [first];
      while (next.length) {
        const face = next.pop()!;
        if (left.delete(face)) next.push(...this.#neighbours[face]);
      }
    }
    return count;
  }
}

/** What belongs together, by one of its members. */
class Groups {
  #parents: Uint32Array;
  constructor(count: number) {
    this.#parents = Uint32Array.from({ length: count }, (_, i) => i);
  }
  of(item: number): number {
    const parents = this.#parents;
    while (parents[item] !== item) item = parents[item] = parents[parents[item]];
    return item;
  }
  join(a: number, b: number): void {
    this.#parents[this.of(a)] = this.of(b);
  }
}

/** One number for each place. A corner is in the triangles once for each way that it looks. */
function weld(positions: Float32Array, indices: Uint32Array): Uint32Array {
  const names = new Uint32Array(positions.length / 3);
  // A table with room to spare, where each place starts to look for itself at a number made of its bits.
  const size = 2 ** Math.ceil(Math.log2(2 * names.length + 2));
  const table = new Int32Array(size).fill(-1);
  // Adding nothing makes one zero of both.
  const places = positions.map((value) => value + 0);
  const bits = new Int32Array(places.buffer);
  let count = 0;
  for (let i = 0; i < names.length; i++) {
    const [x, y, z] = [bits[3 * i], bits[3 * i + 1], bits[3 * i + 2]];
    let at = Math.imul(Math.imul(Math.imul(x, 73856093) ^ y, 19349663) ^ z, 83492791);
    at = (at ^ (at >>> 15)) & (size - 1);
    let other = table[at];
    while (other >= 0 && (bits[3 * other] !== x || bits[3 * other + 1] !== y || bits[3 * other + 2] !== z)) other = table[(at = (at + 1) & (size - 1))];
    if (other < 0) table[at] = i;
    names[i] = other < 0 ? count++ : names[other];
  }
  return indices.map((index) => names[index]);
}

/** The triangles on both sides of each line, how long the line is, and where its ends are in `indices`. */
function shared(corners: Uint32Array, positions: Float32Array, indices: Uint32Array): [number, number, number, number, number][] {
  const open = new Map<number, number>();
  const found: [number, number, number, number, number][] = [];
  const scale = corners.reduce((most, corner) => Math.max(most, corner), 0) + 1;
  for (let i = 0; i < corners.length; i++) {
    const next = i % 3 === 2 ? i - 2 : i + 1;
    const [a, b] = [corners[i], corners[next]];
    const key = Math.min(a, b) * scale + Math.max(a, b);
    const triangle = Math.floor(i / 3);
    const other = open.get(key);
    if (other === undefined) {
      open.set(key, triangle);
      continue;
    }
    const [p, q] = [3 * indices[i], 3 * indices[next]];
    found.push([other, triangle, Math.hypot(positions[p] - positions[q], positions[p + 1] - positions[q + 1], positions[p + 2] - positions[q + 2]), i, next]);
  }
  return found;
}
