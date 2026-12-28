import type { TurntableCamera } from "./camera.ts";
import { Wheel } from "./wheel.ts";

const CLICK_PX = 4;
/** Only Safari has them. */
export const PINCHES = ["gesturestart", "gesturechange", "gestureend"];

interface Events {
  /** The person is about to move the camera. */
  taken: () => void;
  /** The camera moved. `reframed` is false when the person only turned around the scene. */
  moved: (reframed: boolean) => void;
  /** `adds` is a click with Shift, Control or Command. */
  clicked: (x: number, y: number, adds: boolean) => void;
  /** The left button or one finger starts to drag from here. Returns true when that is not for the camera. */
  dragged: (x: number, y: number, pointer: number) => boolean;
  /** The last button or finger is up. */
  released: () => void;
}

/**
 * Mouse, trackpad and touch. Middle button, Shift and Ctrl work as in Blender. The left button and
 * one finger also orbit, for people without a middle button.
 */
export function navigate(element: HTMLElement, camera: TurntableCamera, events: Events): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  let travelled = 0;
  let button = 0;
  let spread = 0;
  let pressed = { x: 0, y: 0 };
  /** Something else follows the drag. A second finger gives it back to the camera. */
  let isTaken = false;

  const down = (event: PointerEvent) => {
    element.setPointerCapture(event.pointerId);
    if (!pointers.size) travelled = 0;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    button = event.button;
    spread = 0;
    pressed = { x: event.clientX, y: event.clientY };
    isTaken = false;
    if (event.button === 1) event.preventDefault();
  };

  const move = (event: PointerEvent) => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const dx = event.clientX - last.x;
    const dy = event.clientY - last.y;
    const wasStill = travelled < CLICK_PX;
    travelled += Math.abs(dx) + Math.abs(dy);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (travelled < CLICK_PX) return;
    const isPlain = button === 0 && pointers.size === 1 && !event.shiftKey && !event.ctrlKey;
    if (wasStill && isPlain) isTaken = events.dragged(pressed.x, pressed.y, event.pointerId);
    if (isTaken) return;
    const height = element.clientHeight;
    events.taken();
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const now = Math.hypot(a.x - b.x, a.y - b.y);
      if (spread) camera.zoom(spread / now);
      spread = now;
      camera.pan(dx / 2 / height, dy / 2 / height);
      events.moved(true);
    } else if (button === 2 || event.shiftKey) {
      camera.pan(dx / height, dy / height);
      events.moved(true);
    } else if (event.ctrlKey) {
      camera.zoom(Math.exp(dy * 0.006));
      events.moved(true);
    } else {
      camera.orbit(dx, dy);
      events.moved(false);
    }
  };

  const up = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return;
    spread = 0;
    if (event.type === "pointerup" && button === 0 && travelled < CLICK_PX) events.clicked(event.clientX, event.clientY, event.shiftKey || event.ctrlKey || event.metaKey);
    if (!pointers.size) events.released();
  };

  const steps = new Wheel(() => ({ isMac: /Mac/.test(navigator.platform), isSafari: "GestureEvent" in window, pixelRatio: devicePixelRatio }));
  let isCtrlHeld = false;
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    const step = steps.read(event, isCtrlHeld);
    if (!step) return;
    events.taken();
    const height = element.clientHeight;
    if (step.kind === "zoom") camera.zoom(step.factor);
    else if (step.kind === "pan") camera.pan(step.dx / height, step.dy / height);
    else camera.orbit(step.dx, step.dy);
    events.moved(step.kind !== "orbit");
  };
  const key = (event: KeyboardEvent) => (isCtrlHeld = event.ctrlKey);
  const away = () => (isCtrlHeld = false);

  // Safari says a pinch on a trackpad with events of its own. The fingers on a screen also send them, and are pointers already.
  let scale = 1;
  const pinch = (event: Event) => {
    event.preventDefault();
    const now = (event as Event & { scale: number }).scale;
    if (event.type === "gesturechange" && now > 0 && !pointers.size) {
      events.taken();
      camera.zoom(scale / now);
      events.moved(true);
    }
    scale = event.type === "gesturechange" ? now : 1;
  };

  const menu = (event: Event) => event.preventDefault();

  element.addEventListener("pointerdown", down);
  element.addEventListener("pointermove", move);
  element.addEventListener("pointerup", up);
  element.addEventListener("pointercancel", up);
  element.addEventListener("wheel", wheel, { passive: false });
  for (const kind of PINCHES) element.addEventListener(kind, pinch, { passive: false });
  window.addEventListener("keydown", key, true);
  window.addEventListener("keyup", key, true);
  window.addEventListener("blur", away);
  element.addEventListener("contextmenu", menu);
  return () => {
    element.removeEventListener("pointerdown", down);
    element.removeEventListener("pointermove", move);
    element.removeEventListener("pointerup", up);
    element.removeEventListener("pointercancel", up);
    element.removeEventListener("wheel", wheel);
    for (const kind of PINCHES) element.removeEventListener(kind, pinch);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("keyup", key, true);
    window.removeEventListener("blur", away);
    element.removeEventListener("contextmenu", menu);
  };
}
