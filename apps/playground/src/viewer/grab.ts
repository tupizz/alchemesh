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

/** What stands on things while it moves. */
export interface Footing {
  /** The middle of its lowest side. */
  base: Vector3;
  /** Where it can stand along this line from the eye. `null` when there is no such place. */
  under: (line: Raycaster) => Vector3 | null;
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
  #footing: Footing | null;
  /** The furthest that the pointer was from its start, in pixels. */
  #went = 0;

  constructor(tool: Tool, axis: Handle, center: Vector3, camera: PerspectiveCamera | OrthographicCamera, size: Vector2, start: Pointer, footing: Footing | null = null) {
    this.tool = tool;
    this.axis = axis;
    this.#center = center.clone();
    this.#camera = camera.clone();
    this.#size = size;
    this.#start = this.#now = start;
    this.#footing = footing;
  }

  /** The part looks for a place to stand, and does not only follow the pointer. */
  get stands(): boolean {
    return this.#footing !== null;
  }

  /** The part has a new middle, because the scene changed under the hand. */
  recenter(center: Vector3, base: Vector3): void {
    this.#center = center.clone();
    if (this.#footing) this.#footing.base = base;
  }

  follow(pointer: Pointer): void {
    // Added up, so that a turn can pass 180 degrees.
    const { x, y } = this.#onScreen(this.#center);
    const angle = (at: Pointer) => Math.atan2(at.y - y, at.x - x);
    let step = angle(pointer) - angle(this.#now);
    step -= Math.round(step / (2 * Math.PI)) * 2 * Math.PI;
    this.#turned += step;
    this.#now = pointer;
    this.#went = Math.max(this.#went, Math.hypot(pointer.x - this.#start.x, pointer.y - this.#start.y));
  }

  /** `coarse` moves in big steps, for Ctrl. */
  motion(coarse: boolean): Motion {
    const around = this.#center.toArray() as Triple;
    const typed = this.typed && Number.isFinite(Number(this.typed)) ? Number(this.typed) : null;
    switch (this.tool) {
      case "move": {
        const step = this.#step() * (coarse ? 10 : 1);
        if (typed !== null) return { kind: "move", by: along(this.axis === "all" ? 0 : this.axis, typed, 0) };
        if (this.#footing && this.axis === "all") return { kind: "move", by: this.#toStand(this.#footing, step) };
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

  /**
   * The base goes under the pointer. It is lower than where the hand took the part, and closes that
   * distance on the way, so nothing jumps.
   */
  #toStand({ base, under }: Footing, step: number): Triple {
    const foot = this.#onScreen(base);
    const lag = { x: foot.x - this.#start.x, y: foot.y - this.#start.y };
    const left = Math.max(0, 1 - this.#went / Math.max(1, 2 * Math.hypot(lag.x, lag.y)));
    const aim = { x: this.#now.x + lag.x * left, y: this.#now.y + lag.y * left };
    const place = under(this.#line(aim));
    const by = (place ?? this.#across(aim, base)).sub(base);
    // The height is exact, because a rounded one leaves a gap.
    return [round(by.x, step), round(by.y, step), place ? Number(by.z.toPrecision(12)) : round(by.z, step)];
  }

  #acrossView(): Triple {
    return this.#across(this.#now, this.#center).sub(this.#across(this.#start, this.#center)).toArray() as Triple;
  }

  /** The place under the pointer that is as far from the eye as this one. */
  #across(pointer: Pointer, place: Vector3): Vector3 {
    const normal = this.#back(this.#center);
    const { origin, direction } = this.#line(pointer).ray;
    return origin.addScaledVector(direction, place.clone().sub(origin).dot(normal) / direction.dot(normal));
  }

  /** How far the point of the axis under the pointer went. */
  #alongAxis(axis: Axis): number {
    const unit = UNITS[axis];
    const place = (pointer: Pointer) => {
      const { origin, direction } = this.#line(pointer).ray;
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

  #line({ x, y }: Pointer): Raycaster {
    return rayFrom(this.#camera, (x / this.#size.x) * 2 - 1, 1 - (y / this.#size.y) * 2);
  }

  #onScreen(point: Vector3): Pointer {
    const { x, y } = point.clone().project(this.#camera);
    return { x: ((x + 1) / 2) * this.#size.x, y: ((1 - y) / 2) * this.#size.y };
  }
}

/** From the eye through a place of the view, which goes from -1 to 1. */
export function rayFrom(camera: PerspectiveCamera | OrthographicCamera, x: number, y: number): Raycaster {
  const ray = new Raycaster();
  ray.layers.enableAll();
  ray.setFromCamera(new Vector2(x, y), camera);
  // The flat view also shows what is on this side of its camera.
  if ("isOrthographicCamera" in camera) ray.ray.recast(camera.near);
  return ray;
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
