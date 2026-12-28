import { Vector3 } from "three";
import type { Motion } from "./grab.ts";
import { Pull, round } from "./pull.ts";
import type { Pointer, Sight } from "./sight.ts";

/** Below this, the ring is a line on the screen, and in and out look the same as around. */
const EDGE_ON = 0.2;
const SMALLEST = 0.05;
/** Further than any screen, in pixels. */
const FAR = 1e4;
const UP = new Vector3(0, 0, 1);

/** A pull of the ring, which only turns, or of the ball on it, which also sizes. */
export class Turn extends Pull {
  readonly isBall: boolean;
  #angle = 0;
  #from: { angle: number; reach: number };
  #reach: number;
  #isFlat: boolean;

  constructor(isBall: boolean, sight: Sight, center: Vector3, foot: Vector3, start: Pointer, pointer: Pointer) {
    super(sight, center, foot, start, pointer);
    this.isBall = isBall;
    this.#isFlat = Math.abs(sight.back(center).z) < EDGE_ON;
    this.#from = this.#onRing(start) ?? { angle: 0, reach: 1 };
    this.#reach = this.#from.reach;
  }

  follow(pointer: Pointer): void {
    super.follow(pointer);
    const at = this.#onRing(this.now);
    // Above the horizon there is no such place, and the last one stays.
    if (!at) return;
    // Added up, so that a turn can pass 180 degrees.
    const step = at.angle - this.#from.angle - this.#angle;
    this.#angle += step - Math.round(step / (2 * Math.PI)) * 2 * Math.PI;
    this.#reach = at.reach;
  }

  motion(coarse: boolean): Motion {
    // It grows from where it stands, and not into the ground.
    const around: [number, number, number] = [this.center.x, this.center.y, this.foot.z];
    const degrees = this.isBall && (this.#isFlat || this.holds(this.#outward())) ? 0 : round(this.#isFlat ? this.#alongLine() : (this.#angle * 180) / Math.PI, coarse ? 5 : 1);
    if (!this.isBall) return { kind: "rotate", axis: 2, degrees, around };
    const factor = this.holds(this.#isFlat ? [this.start] : this.#ring()) ? 1 : Math.max(SMALLEST, round(this.#isFlat ? this.#alongPull() : this.#reach / this.#from.reach, coarse ? 0.1 : 0.01));
    return { kind: "turn", degrees, factor, around, step: this.sight.step(this.center) };
  }

  words(motion: Motion): string {
    const { degrees, factor } = turned(motion);
    return [degrees !== 0 || factor === 1 ? `${degrees}°` : "", factor === 1 ? "" : `×${factor}`].join(" ").trim();
  }

  /** From the middle of the part through the ball, and on. */
  #outward(): Pointer[] {
    const c = this.sight.onScreen(this.center);
    const [dx, dy] = [this.start.x - c.x, this.start.y - c.y];
    const far = FAR / Math.hypot(dx, dy);
    return [c, { x: c.x + dx * far, y: c.y + dy * far }];
  }

  #ring(): Pointer[] {
    return Array.from({ length: 121 }, (_, i) => {
      const angle = (i * Math.PI) / 60;
      return this.sight.onScreen(this.center.clone().add(new Vector3(Math.cos(angle), Math.sin(angle), 0).multiplyScalar(this.#from.reach)));
    });
  }

  /** The place on the level of the ring that is under this one of the view. */
  #onRing(pointer: Pointer): { angle: number; reach: number } | null {
    const { origin, direction } = this.sight.line(pointer).ray;
    const far = (this.center.z - origin.z) / direction.z;
    if (this.#isFlat || !(far > 0)) return null;
    const { x, y } = origin.addScaledVector(direction, far).sub(this.center);
    return { angle: Math.atan2(y, x), reach: Math.hypot(x, y) };
  }

  /** The degrees of a pull along a ring that is seen as a line. */
  #alongLine(): number {
    const c = this.sight.onScreen(this.center);
    const tangent = UP.clone().cross(this.sight.back(this.center)).normalize();
    const reach = this.sight.onScreen(this.center.clone().addScaledVector(tangent, this.sight.step(this.center)));
    const [dx, dy] = [reach.x - c.x, reach.y - c.y];
    return (((this.now.x - this.start.x) * dx + (this.now.y - this.start.y) * dy) / Math.hypot(dx, dy)) * 0.5;
  }

  #alongPull(): number {
    const c = this.sight.onScreen(this.center);
    const [dx, dy] = [this.start.x - c.x, this.start.y - c.y];
    return ((this.now.x - c.x) * dx + (this.now.y - c.y) * dy) / (dx * dx + dy * dy);
  }
}

export function turned(motion: Motion | null): { degrees: number; factor: number } {
  if (motion?.kind === "turn") return motion;
  return { degrees: motion?.kind === "rotate" ? motion.degrees : 0, factor: 1 };
}
