/** What the pointer, the finger and the keys do on the first screen: they take the light to a machine, which then says what a click does. */
import { type PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from "three";
import type { Machine } from "./machines.ts";

/** While nobody moves the lamp goes once from machine to machine. In milliseconds: until the first one, and at each. */
const ROUND = { wait: 2200, stay: 2600 };

export interface Ground {
  screen: HTMLElement;
  machines: Machine[];
  camera: PerspectiveCamera;
  /** Where the lamp stands. It does not look far past itself. */
  left: Vector3;
  signal: AbortSignal;
  isStill(): boolean;
  isStuck(): boolean;
  isSeen(): boolean;
  /** Somebody is there. */
  wake(): void;
  home(): Vector3;
  lookAt(point: Vector3, machine?: Machine | null, isSlow?: boolean): void;
  /** Before the lamp starts to wait. */
  wait: number;
}

export function follow({ screen, machines, camera, left, signal, isStill, isStuck, isSeen, wake, home, lookAt, wait }: Ground): void {
  const ray = new Raycaster();
  const table = new Plane(new Vector3(0, 1, 0), 0);
  const wall = new Plane(new Vector3(0, 0, 1), 0.3);
  /** The place on the table under a point of the screen. Above the table it is the far end. */
  const under = ({ clientX, clientY }: PointerEvent): Vector3 => {
    const box = screen.getBoundingClientRect();
    ray.setFromCamera(new Vector2(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2), camera);
    const point = ray.ray.intersectPlane(table, new Vector3());
    const spot = point && point.z > -0.3 ? point : (ray.ray.intersectPlane(wall, new Vector3()) ?? home().clone());
    return spot.set(Math.min(Math.max(spot.x, left.x - 0.9), left.x + 0.45), 0, Math.min(spot.z, 0.45));
  };
  const goQuiet = () => {
    for (const { link } of machines) delete link.dataset.lit;
  };
  const show = (machine: Machine, isSlow = false) => {
    goQuiet();
    machine.link.dataset.lit = "";
    lookAt(machine.spot, machine, isSlow);
  };

  let isRound = false;
  let next = 0;
  const goRound = () => {
    isRound = true;
    const there = machines.filter(({ link }) => !link.hidden);
    if (next >= there.length || isStuck()) {
      goQuiet();
      return lookAt(home(), null, true);
    }
    if (!isStill() && isSeen() && !document.hidden) show(there[next++], true);
    timer = setTimeout(goRound, ROUND.stay);
  };
  let timer = setTimeout(goRound, wait + ROUND.wait);
  signal.addEventListener("abort", () => clearTimeout(timer));

  const heard = { signal, passive: true };
  const endRound = (event: Event) => {
    clearTimeout(timer);
    if (!isRound) return;
    // A tap on what says "Open" has to open. A mouse shows the words of what is under it, and takes them along.
    const isTap = (event as PointerEvent).pointerType === "touch";
    for (const { link } of machines) if (!isTap || !link.contains(event.target as Node)) delete link.dataset.lit;
  };
  for (const kind of ["pointermove", "pointerdown", "keydown", "wheel", "touchmove"]) addEventListener(kind, endRound, { ...heard, once: true, capture: true });

  // With less motion the light only goes where somebody asks: to a tap, a click or the focus.
  screen.addEventListener("pointermove", (event) => {
    if (isStill()) return;
    wake();
    lookAt(under(event));
  }, heard);
  screen.addEventListener("pointerdown", (event) => lookAt(under(event)), heard);
  for (const machine of machines) {
    const { link } = machine;
    link.addEventListener("focus", () => link.matches(":focus-visible") && lookAt(machine.spot, machine), heard);
    // A finger has no way to look first, so its first tap lights the machine, and the second one opens it.
    link.addEventListener("click", (event) => {
      if ((event as PointerEvent).pointerType !== "touch" || link.dataset.lit !== undefined) return;
      event.preventDefault();
      show(machine);
    }, { signal });
  }
}
