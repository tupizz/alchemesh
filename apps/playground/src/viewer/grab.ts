import { type OrthographicCamera, type PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";
import type { Axis, Handle, Tool } from "./gizmo.ts";

type Triple = [number, number, number];

/** What the hand did to a part, in the unit of the scene. */
export type Motion =
  | { kind: "move"; by: Triple }
  | { kind: "rotate"; axis: Axis; degrees: number; around: Triple }
  | { kind: "scale"; by: Triple; around: Triple };

interface Pointer {
  /** Pixels from the top left corner of the view. */
  x: number;
  y: number;
}

const UNITS = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
/** Below this, an axis points at the eye and a pointer cannot follow it. */
const EDGE = 0.12;

/** One gesture, from the moment the part is taken to the moment it is dropped. */
export class Grab {
  readonly tool: Tool;
  axis: Handle;
  /** A number that was typed takes the place of the pointer. */
  typed = "";
  #center: Vector3;
  #camera: PerspectiveCamera | OrthographicCamera;
  #size: Vector2;
  #start: Pointer;
  #now: Pointer;
  #turned = 0;

  constructor(tool: Tool, axis: Handle, center: Vector3, camera: PerspectiveCamera | OrthographicCamera, size: Vector2, start: Pointer) {
    this.tool = tool;
    this.axis = axis;
    this.#center = center.clone();
    this.#camera = camera.clone();
    this.#size = size;
    this.#start = this.#now = start;
  }

  /** The part has a new middle, because the scene changed under the hand. */
  recenter(center: Vector3): void {
    this.#center = center.clone();
  }

  follow(pointer: Pointer): void {
    // Added up, so that a turn can pass 180 degrees.
    const { x, y } = this.#onScreen(this.#center);
    const angle = (at: Pointer) => Math.atan2(at.y - y, at.x - x);
    let step = angle(pointer) - angle(this.#now);
    step -= Math.round(step / (2 * Math.PI)) * 2 * Math.PI;
    this.#turned += step;
    this.#now = pointer;
  }

  /** `coarse` moves in big steps, for Ctrl. */
  motion(coarse: boolean): Motion {
    const around = this.#center.toArray() as Triple;
    const typed = this.typed && Number.isFinite(Number(this.typed)) ? Number(this.typed) : null;
    switch (this.tool) {
      case "move": {
        const step = this.#step() * (coarse ? 10 : 1);
        if (typed !== null) return { kind: "move", by: along(this.axis === "all" ? 0 : this.axis, typed, 0) };
        const by = this.axis === "all" ? this.#acrossView() : along(this.axis, this.#alongAxis(this.axis), 0);
        return { kind: "move", by: by.map((value) => round(value, step)) as Triple };
      }
      case "rotate": {
        const axis = this.axis === "all" ? this.#facing() : this.axis;
        return { kind: "rotate", axis, degrees: typed ?? round(this.#angle(axis), coarse ? 5 : 1), around };
      }
      case "scale": {
        const factor = typed || Math.max(0.01, round(this.#spread(), coarse ? 0.1 : 0.01));
        return { kind: "scale", by: this.axis === "all" ? [factor, factor, factor] : along(this.axis, factor, 1), around };
      }
    }
  }

  /** The axis that points to the eye. */
  #facing(): Axis {
    const back = this.#back(this.#center).toArray().map(Math.abs);
    return back.indexOf(Math.max(...back)) as Axis;
  }

  /** Close to one pixel, and always a round number. */
  #step(): number {
    const { top } = this.#camera as OrthographicCamera;
    const height = top !== undefined ? top * 2 : 2 * this.#camera.position.distanceTo(this.#center) * Math.tan(((this.#camera as PerspectiveCamera).fov * Math.PI) / 360);
    return 10 ** Math.floor(Math.log10((2 * height) / this.#size.y));
  }

  #acrossView(): Triple {
    const normal = this.#back(this.#center);
    const hit = (pointer: Pointer) => {
      const { origin, direction } = this.#ray(pointer);
      return origin.addScaledVector(direction, this.#center.clone().sub(origin).dot(normal) / direction.dot(normal));
    };
    return hit(this.#now).sub(hit(this.#start)).toArray() as Triple;
  }

  /** How far the point of the axis under the pointer went. */
  #alongAxis(axis: Axis): number {
    const unit = UNITS[axis];
    const place = (pointer: Pointer) => {
      const { origin, direction } = this.#ray(pointer);
      const between = this.#center.clone().sub(origin);
      const b = unit.dot(direction);
      return (b * direction.dot(between) - unit.dot(between)) / (1 - b * b);
    };
    if (1 - this.#back(this.#center).dot(unit) ** 2 < EDGE * EDGE) return 0;
    return place(this.#now) - place(this.#start);
  }

  #angle(axis: Axis): number {
    const facing = this.#back(this.#center).dot(UNITS[axis]);
    if (Math.abs(facing) >= EDGE) return (-Math.sign(facing) * this.#turned * 180) / Math.PI;
    // The ring is seen from its side, as a line. Moving along the line turns it.
    const center = this.#onScreen(this.#center);
    const tangent = UNITS[axis].clone().cross(this.#back(this.#center)).normalize();
    const reach = this.#onScreen(this.#center.clone().addScaledVector(tangent, this.#step()));
    const line = new Vector2(reach.x - center.x, reach.y - center.y).normalize();
    return ((this.#now.x - this.#start.x) * line.x + (this.#now.y - this.#start.y) * line.y) * 0.5;
  }

  #spread(): number {
    const { x, y } = this.#onScreen(this.#center);
    const far = (at: Pointer) => Math.max(8, Math.hypot(at.x - x, at.y - y));
    return far(this.#now) / far(this.#start);
  }

  /** From a point to the eye. */
  #back(point: Vector3): Vector3 {
    if ("isOrthographicCamera" in this.#camera) return this.#camera.getWorldDirection(new Vector3()).negate();
    return this.#camera.position.clone().sub(point).normalize();
  }

  #ray({ x, y }: Pointer) {
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((x / this.#size.x) * 2 - 1, 1 - (y / this.#size.y) * 2), this.#camera);
    return ray.ray;
  }

  #onScreen(point: Vector3): Pointer {
    const { x, y } = point.clone().project(this.#camera);
    return { x: ((x + 1) / 2) * this.#size.x, y: ((1 - y) / 2) * this.#size.y };
  }
}

const round = (value: number, step: number) => Number((Math.round(value / step) * step).toPrecision(12));
const along = (axis: Axis, value: number, rest: number) => [0, 1, 2].map((i) => (i === axis ? value : rest)) as Triple;

/** What the person reads while the part moves. `name` is what moves, when that is not the selection. */
export function describe(motion: Motion, axis: Handle, typed: string, unit: string, name = ""): string {
  const letter = axis === "all" ? "" : ` ${"XYZ"[axis]}`;
  const show = (value: number) => Number(value.toPrecision(6)).toLocaleString("en", { maximumFractionDigits: 6 });
  switch (motion.kind) {
    case "move":
      return `Move${name && ` ${name}`}${letter} ${typed || (axis === "all" ? motion.by.map(show).join(", ") : show(motion.by[axis]))} ${unit}`;
    case "rotate":
      return `Rotate ${"XYZ"[motion.axis]} ${typed || show(motion.degrees)}°`;
    case "scale":
      return `Scale${letter} ${typed || show(axis === "all" ? motion.by[0] : motion.by[axis])}`;
  }
}
