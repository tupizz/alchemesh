import type { Vector3 } from "three";
import type { Handle } from "./gizmo.ts";
import type { Motion } from "./grab.ts";
import type { Pointer, Sight } from "./sight.ts";

/** How far a hand can go from the way that it means, and still mean it. In pixels. */
const HOLD = 12;

/**
 * A drag of a handle that has a way of its own, such as the ring around a part. A new tool extends
 * this, says where its handle goes in `motion`, and gives itself to `Viewer.#pull`. From there it has
 * what every pull has: Shift lets go of what `holds`, the words stand beside the hand, Escape takes
 * it back, and all of it is one step to undo.
 */
export abstract class Pull {
  /** Shift is down: the handle goes to where the pointer is, and `holds` nothing. */
  isFree = false;
  /** What a drag of the arrows can have, and this cannot: ground to stand on, an axis, and a number that was typed. */
  readonly stands = false;
  readonly axis: Handle = "all";
  readonly typed = "";
  protected readonly sight: Sight;
  protected center: Vector3;
  /** The middle of the lowest side of the part. */
  protected foot: Vector3;
  /** Where the handle was, and where the pointer has it now. */
  protected readonly start: Pointer;
  protected now: Pointer;
  /** From the handle to where the hand took it. */
  readonly #off: Pointer;

  constructor(sight: Sight, center: Vector3, foot: Vector3, start: Pointer, pointer: Pointer) {
    this.sight = sight;
    this.center = center.clone();
    this.foot = foot;
    this.start = this.now = start;
    this.#off = { x: pointer.x - start.x, y: pointer.y - start.y };
  }

  /** What the hand did until now. `coarse` goes in big steps, for Ctrl. */
  abstract motion(coarse: boolean): Motion;
  /** What stands beside the hand, short: `45°`. */
  abstract words(motion: Motion): string;

  follow(pointer: Pointer): void {
    this.now = { x: pointer.x - this.#off.x, y: pointer.y - this.#off.y };
  }

  /** Where the words go. */
  get at(): Pointer {
    return this.now;
  }

  /** The part has a new middle, because the scene changed under the hand. */
  recenter(center: Vector3, foot: Vector3): void {
    this.center = center.clone();
    this.foot = foot;
  }

  /** Whether the hand is so near to this way on the screen that it means to stay on it. */
  protected holds(way: Pointer[]): boolean {
    return !this.isFree && way.some((to, i) => away(this.now, way[Math.max(0, i - 1)], to) <= HOLD);
  }
}

/** Rounds to a step, without the noise of floating point. */
export const round = (value: number, step: number) => Number((Math.round(value / step) * step).toPrecision(12)) || 0;

/** From a point to a line between two others. */
export function away(at: Pointer, a: Pointer, b: Pointer): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const part = Math.min(1, Math.max(0, ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(at.x - a.x - dx * part, at.y - a.y - dy * part);
}

/** The words of a pull. They stay in the view, and out from under a finger. */
export class Words {
  readonly #element = document.createElement("p");

  constructor(container: HTMLElement) {
    this.#element.className = "pulled";
    // The corner of the view says the same, and that is read aloud.
    this.#element.ariaHidden = "true";
    this.#element.hidden = true;
    container.append(this.#element);
  }

  show(words: string, { x, y }: Pointer, width: number): void {
    this.#element.hidden = !words;
    this.#element.textContent = words;
    const half = this.#element.offsetWidth / 2 + 8;
    this.#element.style.transform = `translate(${Math.min(width - half, Math.max(half, x))}px, ${y < 64 ? y + 16 : y - 42}px) translateX(-50%)`;
  }

  hide(): void {
    this.#element.hidden = true;
  }

  dispose(): void {
    this.#element.remove();
  }
}
