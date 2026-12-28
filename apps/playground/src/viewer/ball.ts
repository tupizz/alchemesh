import { Vector3 } from "three";
import { ARROW, RING } from "./gizmo.ts";
import type { Motion } from "./grab.ts";
import { away } from "./pull.ts";
import type { Pointer, Sight } from "./sight.ts";
import { turned } from "./turn.ts";

/** Half of what a finger needs, in pixels. */
const ROOM = 24;
/**
 * The same beside a button. A browser gives a finger to a button up to 16 pixels around it, also when
 * it is on the ball. Under the view are the tabs, so its ends count too.
 */
const ROOM_BY_BUTTON = 38;
const PLACES = 24;

/** The ball on the ring. It is a part of the page, so that it has the size of a finger at every distance. */
export class Ball {
  readonly element = document.createElement("div");
  /** Where it is on the ring, in radians. */
  #angle = -Math.PI / 4;
  #at: Pointer | null = null;

  constructor(container: HTMLElement) {
    this.element.className = "pull";
    // The keys R and S do the same.
    this.element.ariaHidden = "true";
    this.element.hidden = true;
    container.append(this.element);
  }

  /** The middle of it, in pixels of the view. */
  get at(): Pointer | null {
    return this.#at;
  }

  hide(): void {
    this.#at = null;
    this.element.hidden = true;
  }

  /** `unit` is the length of a handle in the scene. While the hand has it, `motion` says how far it went. */
  show(sight: Sight, center: Vector3, unit: number, motion: Motion | null, isHeld: boolean): void {
    const on = (angle: number, reach: number) => sight.onScreen(center.clone().add(new Vector3(Math.cos(angle), Math.sin(angle), 0).multiplyScalar(unit * reach)));
    if (!isHeld) this.#settle(sight, center, unit, on);
    const { degrees, factor } = turned(motion);
    const { x, y } = (this.#at = on(this.#angle + (degrees * Math.PI) / 180, RING * factor));
    this.element.hidden = false;
    this.element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    this.element.toggleAttribute("data-held", isHeld);
  }

  /** Stays on the ring where the hand left it, unless an arrow or the end of the view is there. */
  #settle(sight: Sight, center: Vector3, unit: number, on: (angle: number, reach: number) => Pointer): void {
    const middle = sight.onScreen(center);
    const arrows = [0, 1, 2].map((axis) => sight.onScreen(center.clone().add(new Vector3().setComponent(axis, unit * ARROW))));
    const places = Array.from({ length: PLACES }, (_, i) => ((i + 0.5) / PLACES) * 2 * Math.PI);
    const far = (angle: number) => {
      const at = on(angle, RING);
      return Math.hypot(at.x - middle.x, at.y - middle.y);
    };
    const furthest = Math.max(...places.map(far));
    const controls = this.#controls();
    /** The pixels that are free around it, over what a finger needs. A ring that is seen from its side has its middle on the part, and there is no way out from there. */
    const free = (angle: number) => {
      const at = on(angle, RING);
      const inside = Math.min(at.x, at.y, sight.size.x - at.x, sight.size.y - at.y);
      if (far(angle) < furthest * 0.6) return -Infinity;
      return Math.min(...arrows.map((tip) => away(at, middle, tip) - ROOM), ...[inside, ...controls.map((box) => outside(at, box))].map((room) => room - ROOM_BY_BUTTON));
    };
    if (free(this.#angle) >= 0) return;
    this.#angle = places.reduce((best, angle) => (free(angle) > free(best) ? angle : best));
  }

  /** The buttons of the page that lie over the view, in pixels of it. */
  #controls(): DOMRect[] {
    const view = this.element.parentElement!;
    const { left, top } = view.getBoundingClientRect();
    const boxes = [...(view.parentElement?.children ?? [])].filter((one) => one !== view).map((one) => one.getBoundingClientRect());
    return boxes.filter(({ width }) => width > 0).map(({ x, y, width, height }) => new DOMRect(x - left, y - top, width, height));
  }

  /** The hand let go, and the ball stays there. */
  leave(motion: Motion | null): void {
    this.#angle += (turned(motion).degrees * Math.PI) / 180;
  }

  dispose(): void {
    this.element.remove();
  }
}

const outside = ({ x, y }: Pointer, box: DOMRect) => Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
