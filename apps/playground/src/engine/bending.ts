/** Someone whose hand is dragged: their new body goes into the mesh that the page has, without a run of the script. */
import type { AlchemeshPeople } from "../../../../lib/person";
import type { Bent, Limb, Points, Standing, Vec3 } from "./types.ts";

/** What the module of the people answers, as `answer.rs` writes it. */
const START = "PERSON\0\x03";
/** A corner of the mesh is that point of the body when it is this near, in metres. */
const SAME = 2e-5;
const CELL = 5e-5;
/** The cosine of two degrees. */
const SAME_LIGHT = 0.9994;
/** The engine joins the lips at the ends of the mouth, a few corners. A script that gives someone creases changes many more. */
const OTHER_LIGHT = 0.001;
/** Nobody is as far from their own place, in cells. */
const HALF = 2 ** 16;
/** The script has the points in centimetres of the person. */
const IN_A_METRE = 100;

/** Column-major. The last row is always 0, 0, 0, 1. */
type Matrix = readonly number[];

const times = (m: Matrix, [x, y, z]: Vec3, w = 1): Vec3 => [0, 1, 2].map((side) => m[side] * x + m[4 + side] * y + m[8 + side] * z + m[12 + side] * w) as Vec3;
const rounded = (at: Vec3) => at.map((side) => Math.round(side * IN_A_METRE) / IN_A_METRE + 0) as Vec3;
const column = (m: Matrix, at: number) => m.slice(4 * at, 4 * at + 3) as Vec3;
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** First `b`, then `a`. */
const after = (a: Matrix, b: Matrix): Matrix => [0, 1, 2, 3].flatMap((at) => [...times(a, column(b, at), at === 3 ? 1 : 0), at === 3 ? 1 : 0]);

function inverse(m: Matrix): Matrix {
  const [x, y, z] = [0, 1, 2].map((at) => column(m, at));
  const size = cross(x, y).reduce((sum, value, side) => sum + value * z[side], 0);
  const rows = [cross(y, z), cross(z, x), cross(x, y)].map((row) => row.map((value) => value / size));
  const turn = [0, 1, 2].flatMap((side) => [...rows.map((row) => row[side]), 0]);
  return [...turn, ...times([...turn, 0, 0, 0, 1], column(m, 3)).map((value) => -value), 1];
}

interface Body {
  parts: { name: Limb; at: Vec3; far: number }[];
  /** Three numbers for each point */
  points: Float32Array;
  /** Four points for each face, and in one with three corners the last one twice */
  faces: Uint32Array;
}

function read(answer: Uint8Array): Body | null {
  const text = (from: number, long: number) => String.fromCharCode(...answer.subarray(from, from + long));
  if (text(0, START.length) !== START) return null;
  const view = new DataView(answer.buffer, answer.byteOffset, answer.byteLength);
  const [count, faces, regions] = [8, 12, 16].map((at) => view.getUint32(at, true));
  let at = 20;
  for (let i = 0; i < regions; i++) at += 1 + answer[at];
  const parts = Array.from({ length: answer[at++] }, () => {
    const name = text(at + 1, answer[at]) as Limb;
    at += 1 + answer[at];
    const [x, y, z, far] = [0, 4, 8, 12].map((side) => view.getFloat32(at + side, true));
    at += 16;
    return { name, at: [x, y, z] as Vec3, far };
  });
  const end = at + 12 * count;
  return { parts, points: new Float32Array(answer.slice(at, end).buffer), faces: new Uint32Array(answer.slice(end, end + 16 * faces).buffer) };
}

const near = (value: number) => Math.round(value / CELL);
const cell = (x: number, y: number, z: number) => ((x + HALF) * 2 * HALF + y + HALF) * 2 * HALF + z + HALF;

interface Drawn {
  positions: Float32Array;
  normals: Float32Array;
}

/**
 * For each corner of the mesh its point of the body. Lips that touch have two points in one place, and the light says
 * which one it is. `null` when a corner has none or the light is another one: the script did something else to them.
 */
function pointsOf(corners: Drawn, { positions: points, normals }: Drawn): Int32Array | null {
  const cells = new Map<number, number[]>();
  for (let i = 0; i < points.length; i += 3) {
    const key = cell(near(points[i]), near(points[i + 1]), near(points[i + 2]));
    const there = cells.get(key);
    if (there) there.push(i);
    else cells.set(key, [i]);
  }
  let others = 0;
  const found = new Int32Array(corners.positions.length / 3);
  for (let i = 0; i < found.length; i++) {
    const [x, y, z] = corners.positions.subarray(3 * i, 3 * i + 3);
    const [u, v, w] = corners.normals.subarray(3 * i, 3 * i + 3);
    let [best, most] = [-1, -2];
    // The nearest point can be in the cell beside this one, on the sides that the corner is close to.
    const beside = (value: number) => [...new Set([near(value - SAME), near(value + SAME)])];
    for (const a of beside(x))
      for (const b of beside(y))
        for (const c of beside(z))
          for (const k of cells.get(cell(a, b, c)) ?? []) {
            if (Math.hypot(points[k] - x, points[k + 1] - y, points[k + 2] - z) > SAME) continue;
            const light = normals[k] * u + normals[k + 1] * v + normals[k + 2] * w;
            if (light > most) [best, most] = [k, light];
          }
    if (best < 0) return null;
    if (most < SAME_LIGHT) others++;
    found[i] = best;
  }
  return others > OTHER_LIGHT * found.length ? null : found;
}

function moved(points: Float32Array, m: Matrix): Float32Array {
  const to = new Float32Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = [points[i], points[i + 1], points[i + 2]];
    for (let side = 0; side < 3; side++) to[i + side] = m[side] * x + m[4 + side] * y + m[8 + side] * z + m[12 + side];
  }
  return to;
}

/** The light on each point, as the engine has it on a body without creases: a face counts as much as its corner there is wide. */
function normalsOf(points: Float32Array, faces: Uint32Array): Float32Array {
  const normals = new Float32Array(points.length);
  // It runs for each move of a hand, over tens of thousands of corners, so it makes nothing on the way.
  for (let face = 0; face < faces.length; face += 4) {
    const [a, b, c, d] = [3 * faces[face], 3 * faces[face + 1], 3 * faces[face + 2], 3 * faces[face + 3]];
    const [ax, ay, az] = [points[c] - points[a], points[c + 1] - points[a + 1], points[c + 2] - points[a + 2]];
    const [bx, by, bz] = [points[d] - points[b], points[d + 1] - points[b + 1], points[d + 2] - points[b + 2]];
    const [x, y, z] = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    const large = Math.sqrt(x * x + y * y + z * z);
    if (large === 0) continue;
    const last = c === d ? 2 : 3;
    for (let corner = 0; corner <= last; corner++) {
      const at = 3 * faces[face + corner];
      const before = 3 * faces[face + (corner === 0 ? last : corner - 1)];
      const next = 3 * faces[face + (corner === last ? 0 : corner + 1)];
      const [px, py, pz] = [points[before] - points[at], points[before + 1] - points[at + 1], points[before + 2] - points[at + 2]];
      const [nx, ny, nz] = [points[next] - points[at], points[next + 1] - points[at + 1], points[next + 2] - points[at + 2]];
      const long = Math.sqrt((px * px + py * py + pz * pz) * (nx * nx + ny * ny + nz * nz));
      if (long === 0) continue;
      const wide = Math.acos(Math.max(-1, Math.min(1, (px * nx + py * ny + pz * nz) / long))) / large;
      normals[at] += x * wide;
      normals[at + 1] += y * wide;
      normals[at + 2] += z * wide;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const long = Math.sqrt(normals[i] ** 2 + normals[i + 1] ** 2 + normals[i + 2] ** 2) || 1;
    for (let side = 0; side < 3; side++) normals[i + side] /= long;
  }
  return normals;
}

/** For each corner of the mesh the three numbers of its point. */
function spread(values: Float32Array, pointOf: Int32Array): Float32Array {
  const all = new Float32Array(3 * pointOf.length);
  for (let i = 0; i < pointOf.length; i++) for (let side = 0; side < 3; side++) all[3 * i + side] = values[pointOf[i] + side];
  return all;
}


export class Bending {
  #geometry: string;
  #person: Standing;
  #people: AlchemeshPeople;
  /** From the body to the mesh */
  #own: Matrix;
  #pointOf: Int32Array;

  private constructor(geometry: string, person: Standing, people: AlchemeshPeople, own: Matrix, pointOf: Int32Array) {
    this.#geometry = geometry;
    this.#person = person;
    this.#people = people;
    this.#own = own;
    this.#pointOf = pointOf;
  }

  /** `null` for someone who is not in the scene as the people were made, or in another light. */
  static of(node: { mesh: string; matrix: number[] }, mesh: Drawn, person: Standing, people: AlchemeshPeople): Bending | null {
    const body = read(people.make(person.body));
    if (!body) return null;
    const own = after(inverse(node.matrix), person.matrix);
    const pointOf = pointsOf({ positions: moved(mesh.positions, inverse(own)), normals: mesh.normals }, { positions: body.points, normals: normalsOf(moved(body.points, own), body.faces) });
    return pointOf && new Bending(node.mesh, person, people, own, pointOf);
  }

  at(limb: Limb, at: Vec3): Bent | null {
    const others = this.#person.body.split(";").filter((asked) => !asked.startsWith(`${limb}=`));
    const make = (own: Vec3, word = "") => {
      const body = read(this.#people.make([...others, `${limb}=${own.join(" ")}${word}`].join(";")));
      const part = body?.parts.find(({ name }) => name === limb);
      return body && part && { ...body, part };
    };
    let own = rounded(times(inverse(this.#person.matrix), at));
    // A hand that is dragged stops at the skin of the body.
    let body = make(own, " free");
    const isFar = !!body && body.part.far > 0;
    if (isFar) {
      // The script gets the place where they stop, and that one is rounded too. A hand at the skin is there already.
      const { at: stops } = body!.part;
      own = rounded(stops);
      if (own.some((side, k) => Math.abs(side - stops[k]) > SAME)) body = make(own);
    }
    if (!body) return null;
    const points = Object.fromEntries(body.parts.map(({ name, at }) => [name, times(this.#person.matrix, at)])) as Points;
    const bent = moved(body.points, this.#own);
    return { geometry: this.#geometry, positions: spread(bent, this.#pointOf), normals: spread(normalsOf(bent, body.faces), this.#pointOf), points, own, far: isFar };
  }
}
