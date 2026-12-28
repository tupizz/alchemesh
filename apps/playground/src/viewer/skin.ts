/** The skin of someone who moves. The view, a photo and a video each draw it at a second of their own, so each asks for that before it draws. */
import { Box3, BufferAttribute, BufferGeometry, DynamicDrawUsage, EdgesGeometry, Matrix4, Sphere, Vector3 } from "three";
import type { AlchemeshPersonData } from "../../../../lib/index";
import type { AlchemeshPerson } from "../../../../lib/motion";
import { openPerson } from "../../../../lib/motion.mjs";
import type { Geometry } from "../engine/types.ts";

const POINT = new Vector3();

/** One vertex in so many is enough to see where someone goes. */
const SAMPLE = 24;

/** Someone at a moment, without the place that the scene gives them. */
interface Sample {
  points: Float32Array;
  box: Box3;
}

/** The bones that a point follows at most. In `follows` their numbers come first, and then how much, in parts of 255. */
const MOST = 4;

/** From the middle of a cube to its faces, edges and corners */
const DIRECTIONS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => [x, y, z] as const))).filter((all) => all.some(Boolean));

/** A bone with less of a point than this does not say where it ends up. */
const LEAST = 64;

/** The points of the body that are the furthest out, in each direction and for each bone. In any pose they fill what all of them do, but for some millimetres. */
function outermost(positions: Float32Array, follows: Uint8Array, bones: number): Uint32Array {
  const size = DIRECTIONS.length;
  const [far, best] = [new Float64Array(bones * size).fill(-Infinity), new Int32Array(bones * size).fill(-1)];
  const reach = new Float64Array(size);
  for (let vertex = 0; vertex < positions.length / 3; vertex++) {
    const [x, y, z] = [positions[3 * vertex], positions[3 * vertex + 1], positions[3 * vertex + 2]];
    DIRECTIONS.forEach((to, i) => (reach[i] = to[0] * x + to[1] * y + to[2] * z));
    for (let i = 2 * MOST * vertex; i < 2 * MOST * vertex + MOST; i++) {
      if (follows[i + MOST] < LEAST) continue;
      for (let k = 0, at = size * follows[i]; k < size; k++, at++) if (reach[k] > far[at]) [far[at], best[at]] = [reach[k], vertex];
    }
  }
  return Uint32Array.from(new Set(best.filter((vertex) => vertex >= 0)));
}

export class Skin {
  readonly #person: AlchemeshPerson;
  readonly #mesh: BufferGeometry;
  readonly #start: Geometry;
  readonly #outermost: Uint32Array;
  readonly #atStart: Box3;
  #second = 0;
  #samples: { seconds: number; all: Sample[] } | null = null;

  /** `mesh` is of the geometry `start`, and has the skin from here on. */
  constructor(data: AlchemeshPersonData, start: Geometry, mesh: BufferGeometry) {
    this.#person = openPerson(data, start);
    this.#start = start;
    this.#mesh = mesh;
    this.#outermost = outermost(this.#person.rest.positions, start.follows!, data.bones);
    this.#atStart = new Box3().setFromArray(start.positions);
    mesh.boundingBox = this.#atStart.clone();
    for (const [name, array] of [["position", this.#person.positions], ["normal", this.#person.normals]] as const) {
      mesh.setAttribute(name, new BufferAttribute(array, 3).setUsage(DynamicDrawUsage));
    }
  }

  bend(second: number): void {
    if (second === this.#second) return;
    this.#second = second;
    this.#person.at(second);
    this.#mesh.getAttribute("position").needsUpdate = this.#mesh.getAttribute("normal").needsUpdate = true;
    this.#fill(this.#mesh.boundingBox!);
  }

  /** What they fill now, from the points that are the furthest out. */
  #fill(box: Box3): void {
    if (this.#second === 0) return void box.copy(this.#atStart);
    const { rest, bones } = this.#person;
    const follows = this.#start.follows!;
    box.makeEmpty();
    for (const vertex of this.#outermost) {
      const [x, y, z] = [rest.positions[3 * vertex], rest.positions[3 * vertex + 1], rest.positions[3 * vertex + 2]];
      POINT.set(0, 0, 0);
      for (let i = 2 * MOST * vertex; i < 2 * MOST * vertex + MOST; i++) {
        const [part, at] = [follows[i + MOST] / 255, 16 * follows[i]];
        POINT.x += part * (bones[at] * x + bones[at + 4] * y + bones[at + 8] * z + bones[at + 12]);
        POINT.y += part * (bones[at + 1] * x + bones[at + 5] * y + bones[at + 9] * z + bones[at + 13]);
        POINT.z += part * (bones[at + 2] * x + bones[at + 6] * y + bones[at + 10] * z + bones[at + 14]);
      }
      box.expandByPoint(POINT);
    }
  }

  /** Where they are at some moments of a scene that takes `seconds`, the first and the last one among them. */
  samples(seconds: number, steps: number): Sample[] {
    if (this.#samples?.seconds === seconds && this.#samples.all.length === steps + 1) return this.#samples.all;
    const now = this.#second;
    const all = Array.from({ length: steps + 1 }, (_, step): Sample => {
      this.bend((seconds * step) / steps);
      const { positions } = this.#person;
      const points = new Float32Array(3 * Math.ceil(positions.length / 3 / SAMPLE));
      for (let i = 0; i < points.length; i++) points[i] = positions[3 * SAMPLE * Math.floor(i / 3) + (i % 3)];
      return { points, box: new Box3().setFromArray(positions) };
    });
    this.bend(now);
    // three.js leaves out what is outside of the picture, and this holds for every moment.
    const whole = all.reduce((box, sample) => box.union(sample.box), new Box3());
    this.#mesh.boundingSphere = whole.getBoundingSphere(new Sphere());
    this.#samples = { seconds, all };
    return all;
  }

  /** The sharp edges as pairs of vertices of the skin, so that they bend with it. */
  edges(): BufferGeometry {
    const { positions } = this.#start;
    const key = (from: ArrayLike<number>, vertex: number) => `${from[3 * vertex]} ${from[3 * vertex + 1]} ${from[3 * vertex + 2]}`;
    const vertices = new Map(Array.from({ length: positions.length / 3 }, (_, vertex) => [key(positions, vertex), vertex]));
    const still = new BufferGeometry().setAttribute("position", new BufferAttribute(positions, 3)).setIndex(new BufferAttribute(this.#start.indices, 1));
    const ends = new EdgesGeometry(still, 1).getAttribute("position").array;
    const pairs = Uint32Array.from({ length: ends.length / 3 }, (_, end) => vertices.get(key(ends, end))!);
    return new BufferGeometry().setAttribute("position", this.#mesh.getAttribute("position")).setIndex(new BufferAttribute(pairs, 1));
  }
}

/** The ends of lines one after the other, also of the ones that name their vertices. */
export function endsOf(lines: BufferGeometry): Float32Array {
  const positions = lines.getAttribute("position").array as Float32Array;
  const index = lines.getIndex()?.array;
  if (!index) return positions;
  const ends = new Float32Array(3 * index.length);
  for (let i = 0; i < ends.length; i++) ends[i] = positions[3 * index[Math.floor(i / 3)] + (i % 3)];
  return ends;
}

/** The same points where a matrix puts them, in one list. */
export function placed(points: Float32Array, places: readonly Matrix4[]): Float32Array {
  const all = new Float32Array(points.length * places.length);
  places.forEach((place, i) => {
    const copy = all.subarray(i * points.length, (i + 1) * points.length);
    copy.set(points);
    new BufferAttribute(copy, 3).applyMatrix4(place);
  });
  return all;
}
