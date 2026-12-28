/** Which parts are so far away that fewer triangles look the same, and the work to get those. */
import { type Box3, BufferAttribute, BufferGeometry, type Matrix4, type OrthographicCamera, type PerspectiveCamera, Vector3 } from "three";
import type { Few, Whole } from "./fewer.ts";

export interface Question {
  id: string;
  shape: Whole;
  error: number;
}
export interface Answer {
  id: string;
  few: Few | null;
}

/** So many points of the screen are too little to see. */
const UNSEEN_POINTS = 0.5;
/** A part comes back only when it is this much nearer, or it would tremble at the border. */
const BACK = 1.1;
/** How long the scene is still before the work starts. */
const STILL_MS = 400;

/** Whether `error`, in the unit of the shape, is too small to see on every copy. `box` has them all, and `height` is of the picture in points of the screen. */
export function isFar(camera: PerspectiveCamera | OrthographicCamera, height: number, box: Box3, places: readonly Matrix4[], error: number, wasFar: boolean): boolean {
  const scale = places.reduce((most, place) => Math.max(most, place.getMaxScaleOnAxis()), 0);
  const point = (2 * ("isPerspectiveCamera" in camera ? depthOf(camera, box) : 1)) / (camera.projectionMatrix.elements[5] * height);
  return error * scale < UNSEEN_POINTS * point * (wasFar ? BACK : 1);
}

/** How far in front of the camera the nearest corner is. */
function depthOf(camera: PerspectiveCamera, { min, max }: Box3): number {
  const ahead = camera.getWorldDirection(new Vector3());
  const nearest = new Vector3(ahead.x > 0 ? min.x : max.x, ahead.y > 0 ? min.y : max.y, ahead.z > 0 ? min.z : max.z);
  return Math.max(0, nearest.sub(camera.position).dot(ahead));
}

/** Both have the same corners, on the graphics card too. */
export function withFew(whole: BufferGeometry, { indices, groups }: Few): BufferGeometry {
  const few = new BufferGeometry();
  for (const [name, corners] of Object.entries(whole.attributes)) few.setAttribute(name, corners);
  few.setIndex(new BufferAttribute(indices, 1));
  for (const { start, count, material } of groups) few.addGroup(start, count, material);
  return few;
}

/** The corners stay on the card for the whole shape. */
export function dropFew(few: BufferGeometry): void {
  for (const name of Object.keys(few.attributes)) few.deleteAttribute(name);
  few.dispose();
}

/** The work, one shape at a time and only while the scene is still. Whatever goes wrong, the shape stays whole. */
export class Far {
  readonly #start: () => Worker;
  readonly #came: (id: string, few: Few) => void;
  #worker: Worker | null = null;
  #queue: Question[] = [];
  #current: string | null = null;
  /** Every shape of the scene that somebody asked for, also the ones that stay whole. */
  #asked = new Set<string>();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(start: () => Worker, came: (id: string, few: Few) => void) {
    this.#start = start;
    this.#came = came;
  }

  /** The scene changed, and has only these shapes now. */
  keep(ids: ReadonlySet<string>): void {
    this.#asked = new Set([...this.#asked].filter((id) => ids.has(id)));
    this.#queue = this.#queue.filter(({ id }) => ids.has(id));
    if (this.#current !== null && !ids.has(this.#current)) this.#stop();
    this.wait();
  }

  /** Something moves, so what did not start yet can wait. */
  wait(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#next();
    }, STILL_MS);
  }

  want(id: string, shape: Whole, error: number): void {
    if (this.#asked.has(id)) return;
    this.#asked.add(id);
    this.#queue.push({ id, error, shape });
    this.#next();
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#queue = [];
    this.#stop();
  }

  #next(): void {
    if (this.#timer !== undefined || this.#current !== null) return;
    const question = this.#queue.shift();
    if (!question) return;
    this.#current = question.id;
    this.#worker ??= this.#open();
    const { positions, normals, colors, uvs, indices, groups } = question.shape;
    this.#worker.postMessage({ ...question, shape: { positions, normals, colors, uvs, indices, groups } } satisfies Question);
  }

  #open(): Worker {
    const worker = this.#start();
    worker.onmessage = ({ data: { id, few } }: MessageEvent<Answer>) => {
      this.#current = null;
      if (few) this.#came(id, few);
      // A large shape takes a lot of memory, and this gives it back.
      if (!this.#queue.length) this.#stop();
      this.#next();
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.#queue = [];
      this.#stop();
    };
    return worker;
  }

  #stop(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#current = null;
  }
}
