import { type Camera, Vector3 } from "three";

/** Someone else who looks at the same scene. */
export interface Other {
  id: number;
  name: string;
  color: string;
  selected: string | null;
  pointer: [number, number, number] | null;
}

interface Arrow {
  element: HTMLElement;
  at: Vector3;
  to: Vector3;
}

/** How fast an arrow gets to where the person points, in parts per millisecond. */
const PACE = 0.018;

/** The arrows of the others, on the place in the scene that each one points at. */
export class Others {
  all: Other[] = [];
  #layer = document.createElement("div");
  #arrows = new Map<number, Arrow>();
  #last = 0;

  constructor(container: HTMLElement) {
    this.#layer.className = "others";
    this.#layer.ariaHidden = "true";
    container.append(this.#layer);
  }

  show(all: Other[]): void {
    this.all = all;
    const pointing = new Map(all.flatMap((other) => (other.pointer ? [[other.id, other] as const] : [])));
    for (const [id, { element }] of this.#arrows) {
      if (pointing.has(id)) continue;
      element.remove();
      this.#arrows.delete(id);
    }
    for (const [id, { name, color, pointer }] of pointing) {
      const arrow = this.#arrows.get(id) ?? this.#add(id, pointer!);
      arrow.to.set(...pointer!);
      arrow.element.style.setProperty("--person", color);
      arrow.element.lastElementChild!.textContent = name;
    }
  }

  /** Returns true while an arrow is on its way. */
  draw(camera: Camera, now: number, moves: boolean): boolean {
    const part = moves ? 1 - Math.exp(-PACE * Math.min(now - this.#last, 100)) : 1;
    this.#last = now;
    const { clientWidth, clientHeight } = this.#layer;
    let moving = false;
    for (const { element, at, to } of this.#arrows.values()) {
      at.lerp(to, part);
      const { x, y, z } = at.clone().project(camera);
      const goal = to.clone().project(camera);
      if (Math.abs(goal.x - x) * clientWidth > 1 || Math.abs(goal.y - y) * clientHeight > 1) moving = true;
      element.hidden = Math.abs(z) > 1;
      element.style.transform = `translate(${((x + 1) / 2) * clientWidth}px, ${((1 - y) / 2) * clientHeight}px)`;
    }
    return moving;
  }

  dispose(): void {
    this.#layer.remove();
  }

  #add(id: number, [x, y, z]: [number, number, number]): Arrow {
    const element = document.createElement("div");
    element.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M1 1 5.6 14.2 8.1 8.1 14.2 5.6Z" /></svg><span></span>';
    this.#layer.append(element);
    const arrow = { element, at: new Vector3(x, y, z), to: new Vector3(x, y, z) };
    this.#arrows.set(id, arrow);
    return arrow;
  }
}
