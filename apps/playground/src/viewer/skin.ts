/** The skin of someone who moves. The view, a photo and a video each draw it at a second of their own, so each asks for that before it draws. */
import { Box3, BufferAttribute, BufferGeometry, DynamicDrawUsage, EdgesGeometry, Matrix4, Sphere } from "three";
import type { AlchemeshPersonData } from "../../../../lib/index";
import type { AlchemeshPerson } from "../../../../lib/motion";
import { openPerson } from "../../../../lib/motion.mjs";
import type { Geometry } from "../engine/types.ts";

/** One vertex in so many is enough to see where someone goes. */
const SAMPLE = 24;

/** Someone at a moment, without the place that the scene gives them. */
interface Sample {
  points: Float32Array;
  box: Box3;
}

export class Skin {
  readonly #person: AlchemeshPerson;
  readonly #mesh: BufferGeometry;
  readonly #start: Geometry;
  #second = 0;
  #samples: { seconds: number; all: Sample[] } | null = null;

  /** `mesh` is of the geometry `start`, and has the skin from here on. */
  constructor(data: AlchemeshPersonData, start: Geometry, mesh: BufferGeometry) {
    this.#person = openPerson(data, start);
    this.#start = start;
    this.#mesh = mesh;
    for (const [name, array] of [["position", this.#person.positions], ["normal", this.#person.normals]] as const) {
      mesh.setAttribute(name, new BufferAttribute(array, 3).setUsage(DynamicDrawUsage));
    }
  }

  bend(second: number): void {
    if (second === this.#second) return;
    this.#second = second;
    this.#person.at(second);
    this.#mesh.getAttribute("position").needsUpdate = this.#mesh.getAttribute("normal").needsUpdate = true;
    this.#mesh.computeBoundingBox();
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
