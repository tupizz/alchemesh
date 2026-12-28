import { Vector3 } from "three";
import type { Handle } from "./gizmo.ts";
import type { Motion } from "./grab.ts";
import type { Pointer, Sight } from "./sight.ts";

/** How far a hand can go from a straight pull, or from the ring, and still mean it. In pixels. */
const HOLD = 12;
/** Below this, the ring is a line on the screen, and in and out look the same as around. */
export const EDGE_ON = 0.2;
const SMALLEST = 0.05;
const UP = new Vector3(0, 0, 1);

/** A pull of the ring, which only turns, or of the ball on it, which also sizes. */
export class Turn {
  readonly tool = "turn";
  readonly stands = false;
  readonly isBall: boolean;
  /** The ball goes to where the pointer is, and does not stay on a straight line or on the ring. */
  isFree = false;
  /** Words of a gesture of the arrows. A pull has none. */
  readonly axis: Handle = 2;
  readonly typed = "";
  #sight: Sight;
  #center: Vector3;
  /** Where the part stands. It grows from there, and not into the ground. */
  #foot: Vector3;
  #start: Pointer;
  /** From the ball to where the hand took it. */
  #off: Pointer;
  #now: Pointer;
  #angle = 0;
  #from: { angle: number; reach: number };
  #reach: number;
  #isFlat: boolean;

  constructor(isBall: boolean, center: Vector3, foot: Vector3, sight: Sight, start: Pointer, pointer: Pointer) {
    this.isBall = isBall;
    this.#sight = sight;
    this.#center = center.clone();
    this.#foot = foot;
    this.#start = this.#now = start;
    this.#off = { x: pointer.x - start.x, y: pointer.y - start.y };
    this.#isFlat = Math.abs(sight.back(center).z) < EDGE_ON;
    this.#from = this.#onRing(start) ?? { angle: 0, reach: 1 };
    this.#reach = this.#from.reach;
  }

  /** The part has a new middle, because the scene changed under the hand. */
  recenter(center: Vector3, foot: Vector3): void {
    this.#center = center.clone();
    this.#foot = foot;
  }

  follow(pointer: Pointer): void {
    this.#now = { x: pointer.x - this.#off.x, y: pointer.y - this.#off.y };
    const at = this.#onRing(this.#now);
    // Above the horizon there is no such place, and the last one stays.
    if (!at) return;
    // Added up, so that a turn can pass 180 degrees.
    const step = at.angle - this.#from.angle - this.#angle;
    this.#angle += step - Math.round(step / (2 * Math.PI)) * 2 * Math.PI;
    this.#reach = at.reach;
  }

  /** `coarse` goes in big steps, for Ctrl. */
  motion(coarse: boolean): Motion {
    const around: [number, number, number] = [this.#center.x, this.#center.y, this.#foot.z];
    const degrees = this.#isTurnHeld() ? 0 : round(this.#isFlat ? this.#along() : (this.#angle * 180) / Math.PI, coarse ? 5 : 1);
    if (!this.isBall) return { kind: "rotate", axis: 2, degrees, around };
    const factor = this.#isSizeHeld() ? 1 : Math.max(SMALLEST, round(this.#isFlat ? this.#outward() : this.#reach / this.#from.reach, coarse ? 0.1 : 0.01));
    return { kind: "turn", degrees, factor, around, step: this.#sight.step(this.#center) };
  }

  #isTurnHeld(): boolean {
    if (!this.isBall) return false;
    if (this.#isFlat) return true;
    if (this.isFree) return false;
    const c = this.#sight.onScreen(this.#center);
    const [dx, dy, px, py] = [this.#start.x - c.x, this.#start.y - c.y, this.#now.x - c.x, this.#now.y - c.y];
    const along = Math.max(0, (dx * px + dy * py) / (dx * dx + dy * dy));
    return Math.hypot(px - dx * along, py - dy * along) <= HOLD;
  }

  #isSizeHeld(): boolean {
    if (this.isFree) return false;
    if (this.#isFlat) return Math.hypot(this.#start.x - this.#now.x, this.#start.y - this.#now.y) <= HOLD;
    for (let i = 0; i < 360; i++) {
      const angle = (i * Math.PI) / 180;
      const { x, y } = this.#sight.onScreen(this.#center.clone().add(new Vector3(Math.cos(angle), Math.sin(angle), 0).multiplyScalar(this.#from.reach)));
      if (Math.hypot(x - this.#now.x, y - this.#now.y) <= HOLD) return true;
    }
    return false;
  }

  /** The place on the level of the ring that is under this one of the view. */
  #onRing(pointer: Pointer): { angle: number; reach: number } | null {
    const { origin, direction } = this.#sight.line(pointer).ray;
    const far = (this.#center.z - origin.z) / direction.z;
    if (this.#isFlat || !(far > 0)) return null;
    const { x, y } = origin.addScaledVector(direction, far).sub(this.#center);
    return { angle: Math.atan2(y, x), reach: Math.hypot(x, y) };
  }

  /** The degrees of a pull along a ring that is seen as a line. */
  #along(): number {
    const c = this.#sight.onScreen(this.#center);
    const tangent = UP.clone().cross(this.#sight.back(this.#center)).normalize();
    const reach = this.#sight.onScreen(this.#center.clone().addScaledVector(tangent, this.#sight.camera.position.distanceTo(this.#center) / 100));
    const [dx, dy] = [reach.x - c.x, reach.y - c.y];
    return (((this.#now.x - this.#start.x) * dx + (this.#now.y - this.#start.y) * dy) / Math.hypot(dx, dy)) * 0.5;
  }

  #outward(): number {
    const c = this.#sight.onScreen(this.#center);
    const [dx, dy] = [this.#start.x - c.x, this.#start.y - c.y];
    return ((this.#now.x - c.x) * dx + (this.#now.y - c.y) * dy) / (dx * dx + dy * dy);
  }
}

const round = (value: number, step: number) => Number((Math.round(value / step) * step).toPrecision(12)) || 0;
