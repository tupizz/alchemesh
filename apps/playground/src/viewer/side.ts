import type { Vector3 } from "three";
import { ARROW } from "./gizmo.ts";
import { away, Pull, round } from "./pull.ts";
import type { Motion } from "./grab.ts";
import type { Pointer, Sight } from "./sight.ts";

/** Below this, the side looks at the eye, and a pointer cannot follow it. */
const EDGE = 0.12;
/** From the side to the middle of its arrow, in pixels, and what a finger needs around that. */
const OFF = 30;
const ROOM = 22;
/** How far from its place the arrow looks for a free one: out, and in when the view ends before that. */
const FURTHEST = 400;
const FURTHEST_IN = 60;

/** A pull of the arrow on a chosen side, straight out or in. */
export class SidePull extends Pull {
  readonly #place: Vector3;
  readonly #out: Vector3;
  readonly #unit: string;
  #by = 0;
  /** The last place in and the last one out, once the engine said so. */
  #limits: [number, number] = [-Infinity, Infinity];

  constructor(sight: Sight, place: Vector3, out: Vector3, unit: string, start: Pointer, pointer: Pointer) {
    super(sight, place, place, start, pointer);
    this.#place = place.clone();
    this.#out = out.clone();
    this.#unit = unit;
  }

  /** The side goes with the hand, and it is measured from where it was. */
  recenter(): void {}

  motion(coarse: boolean): Motion {
    this.#by = round(this.#under(this.now) - this.#under(this.start), this.sight.step(this.#place) * (coarse ? 10 : 1));
    this.#by = Math.min(this.#limits[1], Math.max(this.#limits[0], this.#by));
    return { kind: "pull", by: this.#by };
  }

  /** The side cannot go further than this. */
  limit(by: number): void {
    this.#limits[by < 0 ? 0 : 1] = by;
  }

  words(motion: Motion): string {
    return motion.kind === "pull" ? `${Number(motion.by.toPrecision(6))} ${this.#unit}` : "";
  }

  /** The words go with the arrow, also when the hand is beside its way. */
  get at(): Pointer {
    const [from, to] = [this.#place, this.#place.clone().addScaledVector(this.#out, this.#by)].map((place) => this.sight.onScreen(place));
    return { x: this.start.x + to.x - from.x, y: this.start.y + to.y - from.y };
  }

  /** How far out the place on the way of the side is that is under the pointer. */
  #under(pointer: Pointer): number {
    const { origin, direction } = this.sight.line(pointer).ray;
    const between = this.#place.clone().sub(origin);
    const b = this.#out.dot(direction);
    return (b * direction.dot(between) - this.#out.dot(between)) / (1 - b * b);
  }
}

/** The arrow on the chosen side. It is a part of the page, as the ball is, so a finger can take it. */
export class SideArrow {
  readonly element = document.createElement("div");
  #at: Pointer | null = null;
  /** From the side to the arrow. It stays the same while a hand has it. */
  #off = OFF;

  constructor(container: HTMLElement) {
    this.element.className = "side-arrow";
    // The field in the panel does the same.
    this.element.ariaHidden = "true";
    this.element.hidden = true;
    container.append(this.element);
  }

  get at(): Pointer | null {
    return this.#at;
  }

  hide(): void {
    this.#at = null;
    this.element.hidden = true;
  }

  /** `unit` is the length of a handle in the scene, and `middle` where the handles of the part are. */
  show(sight: Sight, place: Vector3, out: Vector3, middle: Vector3, unit: number, isHeld: boolean): void {
    if (1 - sight.back(place).dot(out) ** 2 < EDGE * EDGE) return this.hide();
    const from = sight.onScreen(place);
    const to = sight.onScreen(place.clone().addScaledVector(out, unit));
    const far = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const [dx, dy] = [(to.x - from.x) / far, (to.y - from.y) / far];
    const foot = sight.onScreen(middle);
    const tips = [0, 1, 2].map((axis) => sight.onScreen(middle.clone().setComponent(axis, middle.getComponent(axis) + unit * ARROW)));
    const at = (off: number) => ({ x: from.x + dx * off, y: from.y + dy * off });
    // An arrow of the part can go through the same side. This one is behind its end then.
    const isClear = (off: number) => !tips.some((tip) => away(at(off), foot, tip) < ROOM);
    const isInView = (off: number) => Math.min(at(off).x, at(off).y, sight.size.x - at(off).x, sight.size.y - at(off).y) >= ROOM;
    if (!isHeld) {
      const free = [...steps(OFF, FURTHEST), ...steps(OFF, -FURTHEST_IN)].filter(isClear);
      this.#off = free.find(isInView) ?? free[0] ?? OFF;
    }
    this.#at = at(this.#off);
    this.element.hidden = false;
    this.element.style.transform = `translate(${this.#at.x}px, ${this.#at.y}px) translate(-50%, -50%) rotate(${Math.atan2(dy, dx)}rad)`;
    this.element.toggleAttribute("data-held", isHeld);
  }

  dispose(): void {
    this.element.remove();
  }
}

/** From one number to another, by 4 pixels. */
const steps = (from: number, to: number) => Array.from({ length: Math.floor(Math.abs(to - from) / 4) + 1 }, (_, i) => from + 4 * i * Math.sign(to - from));
