/** What the camera does for one event. `dx` and `dy` are in pixels, and a factor over 1 goes away from the scene. */
export type Move = { kind: "zoom"; factor: number } | { kind: "orbit" | "pan"; dx: number; dy: number };

/** What this reads of a `WheelEvent`. `wheelDelta` is old, and still in every browser. */
export interface WheelLike {
  deltaMode: number;
  deltaX: number;
  deltaY: number;
  wheelDeltaX?: number;
  wheelDeltaY?: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  timeStamp: number;
}

export interface Surroundings {
  isMac: boolean;
  isSafari: boolean;
  /** `devicePixelRatio`: the scale of the screen times the zoom of the page. */
  pixelRatio: number;
}

/** What Blender does to the distance for each step of a wheel. */
const STEP = 1.2;
/** `wheelDelta` of one step. */
const NOTCH = 120;
/** For each pixel of a trackpad: Chromium and Firefox on a Mac and Safari, Chromium on Windows and Linux, and on ChromeOS. */
const TRACKPAD_RATIOS = [3, 1, 120 / 53];
/** `wheelDelta` has no fraction, so it can be a whole one away from what it was. */
const CUT = 1.01;
/** The inertia of a trackpad has an event in each frame, so a gesture is over after this. */
const REST_MS = 200;
/** On a slow page the events of one gesture are further apart. For so long, one that a mouse could send too is still of the trackpad. */
const TRACKPAD_MS = 1000;
const PINCH = 0.012;
/** The most that one event of a pinch counts for. */
const PINCH_PX = 60;

type Device = "mouse" | "trackpad" | "pinch";

/**
 * Tells the wheel of a mouse from two fingers on a trackpad, as Blender does: a wheel zooms, two fingers orbit, move with
 * Shift and zoom with Ctrl. A browser does not say which of the two it is, and the size of the numbers does not either.
 */
export class Wheel {
  readonly #surroundings: () => Surroundings;
  /** What the hand does since it began, or since it changed the device. */
  #gesture: { device: Device; kind: Move["kind"]; last: number } | null = null;
  /** When the last event came that only a trackpad could send. A mouse that never sends one of its own still gets its turn back. */
  #trackpadAt = -Infinity;
  /** Less than one step of a fine wheel. */
  #rest = 0;

  constructor(surroundings: () => Surroundings) {
    this.#surroundings = surroundings;
  }

  /** `isCtrlHeld` is the key itself: browsers also say `ctrlKey` for a pinch. Null when there is nothing to do yet. */
  read(event: WheelLike, isCtrlHeld: boolean): Move | null {
    // First of all: Firefox turns lines into pixels for whoever did not ask for the mode.
    const { deltaMode } = event;
    const { deltaX, deltaY, shiftKey, ctrlKey, timeStamp } = event;
    if (!deltaX && !deltaY) return null;
    if (this.#gesture && timeStamp - this.#gesture.last > REST_MS) this.#gesture = null;

    const isSideways = Math.abs(deltaX) > Math.abs(deltaY);
    const delta = isSideways ? deltaX : deltaY;
    const ticks = -((isSideways ? event.wheelDeltaX : event.wheelDeltaY) ?? 0);
    const known = ctrlKey && !isCtrlHeld ? "pinch" : this.#deviceOf(deltaMode, delta, ticks);
    if (known) this.#trackpadAt = known === "mouse" ? -Infinity : timeStamp;
    const device = known ?? (timeStamp - this.#trackpadAt <= TRACKPAD_MS ? "trackpad" : "mouse");
    if (device !== this.#gesture?.device) {
      this.#rest = 0;
      this.#gesture = { device, kind: device !== "trackpad" || ctrlKey ? "zoom" : shiftKey ? "pan" : "orbit", last: timeStamp };
    }
    this.#gesture.last = timeStamp;

    if (device === "mouse") {
      // A Mac turns the wheel on its side while Shift is down. Without Shift it is a second wheel, and not this one.
      if (isSideways && !shiftKey) return { kind: "orbit", dx: -deltaX, dy: -deltaY };
      const steps = this.#steps(deltaMode, delta, ticks);
      return steps ? { kind: "zoom", factor: STEP ** steps } : null;
    }
    if (this.#gesture.kind === "zoom") return { kind: "zoom", factor: Math.exp(Math.max(-PINCH_PX, Math.min(PINCH_PX, delta)) * PINCH) };
    return { kind: this.#gesture.kind, dx: -deltaX, dy: -deltaY };
  }

  /** Null when a mouse and a trackpad could both have sent it. */
  #deviceOf(deltaMode: number, delta: number, ticks: number): Device | null {
    if (deltaMode !== 0) return "mouse";
    // Safari has the same ratio for both. The steps of a mouse are 40 px times a number of AppKit that has 16 bits after the point.
    if (this.#surroundings().isSafari && !Number.isInteger(delta)) {
      const fixed = (delta / 40) * 65536;
      if (Math.abs(fixed - Math.round(fixed)) < 0.01) return "mouse";
    }
    if (!TRACKPAD_RATIOS.some((ratio) => Math.abs(Math.abs(ticks) - Math.abs(delta) * ratio) < CUT)) return "mouse";
    return this.#wholeSteps(ticks) ? null : "trackpad";
  }

  /** How many whole steps these ticks are, or null. The zoom of the page makes them smaller, and a screen has a scale that does not. */
  #wholeSteps(ticks: number): number | null {
    const { isMac, pixelRatio } = this.#surroundings();
    // 2 on a Mac is the screen, where 20 px of a trackpad would look like a step of a page at 200 %.
    const zooms = [1, pixelRatio / 2, ...(isMac && Number.isInteger(pixelRatio) ? [] : [pixelRatio])];
    for (const zoom of zooms) {
      const steps = Math.round((ticks * zoom) / NOTCH);
      if (steps && Math.abs(Math.abs(ticks) - (Math.abs(steps) * NOTCH) / zoom) < CUT) return steps;
    }
    return null;
  }

  /** The steps of a mouse, with their sign. */
  #steps(deltaMode: number, delta: number, ticks: number): number {
    // On a Mac the system makes the steps of a fast wheel larger, and Blender counts each event once.
    if (this.#surroundings().isMac || deltaMode === 2 || !ticks) return Math.sign(delta);
    const whole = this.#wholeSteps(ticks);
    if (whole) return whole;
    if (this.#rest * ticks < 0) this.#rest = 0;
    this.#rest += ticks / NOTCH;
    const steps = Math.trunc(this.#rest + Math.sign(ticks) * 1e-6);
    this.#rest -= steps;
    return steps;
  }
}
