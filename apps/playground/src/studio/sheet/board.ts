/** The keys over time, on a canvas: the ruler, what is in sight, and what a pointer does with the keys. */
import { FRAMES } from "../../language/keys.ts";
import type { Chosen, KeyHand } from "../key-hand.ts";
import { Curves } from "./curves.ts";
import { clamp, COLOR, type Drawing, type Point, ROOM_PX, ROW, RULER, type Sight } from "./drawing.ts";
import { Lanes } from "./lanes.ts";
import { hasAll, type Row, without } from "./rows.ts";

/** How far from a key a pointer still takes it. A finger is less exact. */
const REACH = { mouse: 7, touch: 16 };
/** A pointer that goes less far than this has clicked. */
const CLICK_PX = 4;
/** A key that is nearer to the edge is half out of sight. */
const EDGE_PX = 5;
const [LEAST_SCALE, MOST_SCALE] = [0.05, 80];
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
/** From a step of the ruler to the next one there is room for its number. */
const STEP_PX = 46;

/** What a pointer does until it lets go. `modal` is a hand that G gave the keys to, and it ends with a click. */
type Drag =
  | { kind: "scrub" }
  | { kind: "pan"; at: Point; start: number; scroll: number; middle: number }
  | { kind: "pinch"; apart: number; at: Point }
  | { kind: "box"; at: Point; to: Point; before: Chosen }
  | { kind: "keys"; at: Point | null; steps: Point; only: number | null; way: Way | null; isModal: boolean; isMoving: boolean; click: Chosen | null };
/** The one way that the keys can go. */
export type Way = "time" | "value";

export class Board implements Sight {
  #canvas: HTMLCanvasElement;
  #brush: CanvasRenderingContext2D;
  #hand: KeyHand;
  #drawing: Drawing;
  rows: readonly Row[] = [];
  start = 0;
  scale = 4;
  /** The person did not choose what to see, so all of it is there. */
  #isFit = true;
  scroll = 0;
  end = 1;
  size = { width: 0, height: 0 };
  #frame = 0;
  #drag: Drag | null = null;
  #pointers = new Map<number, Point>();
  #pointer: Point | null = null;
  #stop: () => void;
  /** Hears which rows are in sight. */
  readonly #scrolled: (scroll: number, height: number) => void;
  /** Hears each picture, for the numbers beside the names. */
  readonly #drawn: (frame: number) => void;

  constructor(canvas: HTMLCanvasElement, hand: KeyHand, scrolled: (scroll: number, height: number) => void, drawn: (frame: number) => void) {
    this.#canvas = canvas;
    this.#brush = canvas.getContext("2d")!;
    this.#hand = hand;
    this.#drawing = new Lanes(this, hand);
    this.#scrolled = scrolled;
    this.#drawn = drawn;
    const observer = new ResizeObserver(() => this.#resize());
    observer.observe(canvas);
    const over = new AbortController();
    const { signal } = over;
    canvas.addEventListener("pointerdown", this.#down, { signal });
    canvas.addEventListener("pointermove", this.#move, { signal });
    for (const end of ["pointerup", "pointercancel"] as const) canvas.addEventListener(end, this.#up, { signal });
    canvas.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
    canvas.addEventListener("wheel", (event) => this.wheel(event, false), { signal, passive: false });
    // The keys follow the pointer wherever it is, and the click that puts them down is for nothing else.
    window.addEventListener("pointermove", (event) => this.#follow(event), { signal });
    window.addEventListener("pointerdown", (event) => this.#putDown(event), { signal, capture: true });
    hand.ticked = () => this.draw();
    this.#stop = () => {
      observer.disconnect();
      over.abort();
      cancelAnimationFrame(this.#frame);
      hand.ticked = null;
      hand.letGo(false);
    };
    this.#resize();
  }

  dispose(): void {
    this.#stop();
  }

  /** `end` is the last frame of the motion. */
  show(rows: readonly Row[], end: number): void {
    this.rows = rows;
    // Until the hand lets go, the keys have to stay under it.
    if (end !== this.end && end > 0) {
      this.end = end;
      if (this.#isFit && !this.#drag) this.fit();
    }
    if (this.#hand.state.by === null && this.#drag?.kind === "keys" && this.#drag.isMoving) this.#drag = null;
    this.scrollTo(this.scroll);
    this.draw();
  }

  /** Draws the keys as curves, or as lanes. */
  drawAs(name: "lanes" | "curves"): void {
    if ((this.#drawing.values !== null) === (name === "curves")) return;
    if (this.#drag?.kind === "keys" && this.#drag.isMoving) this.#hand.letGo(false);
    this.#drag = null;
    this.#drawing = name === "curves" ? new Curves(this, this.#hand) : new Lanes(this, this.#hand);
    this.fit();
  }

  // What is in sight

  /** Shows all keys. `channels` says whose curves fill the height, and the others go out of sight when they have to. */
  fit(channels: ReadonlySet<string> | null = null): void {
    this.#isFit = true;
    this.scale = clamp((this.size.width - 2 * ROOM_PX) / this.end, LEAST_SCALE, MOST_SCALE);
    this.start = -ROOM_PX / this.scale;
    if (this.#drawing instanceof Curves) this.#drawing.focus(channels);
    this.#drawing.values?.fit();
    this.draw();
  }

  scrollTo(scroll: number): void {
    const height = this.size.height - RULER;
    this.scroll = clamp(scroll, 0, Math.max(0, this.rows.length * ROW - height));
    this.#scrolled(this.scroll, height);
    this.draw();
  }

  /** Brings a row into sight, and a frame of it. */
  reveal(row: number, frame: number | null = null): void {
    const height = this.size.height - RULER;
    const top = row * ROW;
    if (top < this.scroll) this.scrollTo(top);
    else if (top + ROW > this.scroll + height) this.scrollTo(top + ROW - height);
    if (frame === null) return;
    this.#drawing.values?.reveal(row, frame);
    this.draw();
    const x = this.x(frame);
    if (x < EDGE_PX || x > this.size.width - EDGE_PX) this.#pan(frame - this.size.width / 2 / this.scale);
  }

  /** Where a key of a row is on the canvas. */
  placeOf(row: number, frame: number): Point {
    return [this.x(frame), this.#drawing.placeOf(row, frame)];
  }

  /** Over the names a wheel only scrolls. */
  wheel(event: WheelEvent, isOverNames: boolean): void {
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? ROW : 1;
    const [x, y] = [event.deltaX * unit, event.deltaY * unit];
    if (isOverNames) return this.scrollTo(this.scroll + (y || x));
    if (event.ctrlKey || event.metaKey) return this.#zoom(this.#at(event), Math.exp(-clamp(y, -40, 40) * 0.012));
    const { values } = this.#drawing;
    if (event.shiftKey && !values) return this.scrollTo(this.scroll + (y || x));
    if (event.shiftKey && values) {
      values.middle -= (y || x) / values.scale;
      return this.#pan(this.start);
    }
    if (Math.abs(x) > Math.abs(y)) return this.#pan(this.start + x / this.scale);
    this.#zoom(this.#at(event), Math.exp(-clamp(y, -60, 60) * 0.006));
  }

  #pan(start: number): void {
    this.#isFit = false;
    this.start = clamp(start, -this.size.width / this.scale + 1, this.end);
    this.draw();
  }

  /** What is at this place stays there. */
  #zoom([x, y]: Point, by: number): void {
    const frame = this.frameAt(x);
    this.#drawing.values?.zoom(y, by);
    this.scale = clamp(this.scale * by, LEAST_SCALE, MOST_SCALE);
    this.#pan(frame - x / this.scale);
  }

  x(frame: number): number {
    return (frame - this.start) * this.scale;
  }
  frameAt(x: number): number {
    return x / this.scale + this.start;
  }

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    const ratio = devicePixelRatio || 1;
    const was = this.size.width;
    this.size = { width, height };
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    if (this.#isFit) this.fit();
    else if (was && was !== width) this.#pan(this.start);
    this.scrollTo(this.scroll);
    // A canvas with another size is empty until somebody draws, and the next frame is too late.
    this.#paint();
  }

  // Pointers

  #at({ clientX, clientY }: { clientX: number; clientY: number }): Point {
    const { left, top } = this.#canvas.getBoundingClientRect();
    return [clientX - left, clientY - top];
  }

  #down = (event: PointerEvent): void => {
    const at = this.#at(event);
    const isTouch = event.pointerType === "touch";
    this.#pointers.set(event.pointerId, at);
    this.#canvas.setPointerCapture(event.pointerId);
    if (this.#pointers.size === 2) return this.#pinch();
    if (event.button === 1) {
      event.preventDefault();
      this.#drag = this.#panFrom(at);
      return;
    }
    if (event.button !== 0) return;
    if (at[1] < RULER) {
      this.#drag = { kind: "scrub" };
      return this.#scrub(at[0]);
    }
    const hand = this.#hand;
    const hit = this.#drawing.hit(at, isTouch ? REACH.touch : REACH.mouse);
    const { chosen } = hand.state;
    if (!hit) {
      if (isTouch) this.#drag = this.#panFrom(at);
      else {
        this.#drag = { kind: "box", at, to: at, before: event.shiftKey ? chosen : new Map() };
        if (!event.shiftKey) hand.chooseNone();
      }
      return;
    }
    const { keys, only } = hit;
    const isChosen = hasAll(chosen, keys);
    const active = keys.size === 1 ? [...keys.keys()][0] : hand.state.active;
    if (event.shiftKey) hand.choose(isChosen ? without(chosen, keys) : new Map([...chosen, ...[...keys].map(([id, ticks]) => [id, new Set([...(chosen.get(id) ?? []), ...ticks])] as const)]), active);
    else hand.choose(isChosen ? chosen : keys, active);
    // A click on one of many chosen keys leaves that one, and a drag takes all of them.
    this.#drag = { kind: "keys", at, steps: [0, 0], only, way: null, isModal: false, isMoving: false, click: event.shiftKey ? null : keys };
  };

  #move = (event: PointerEvent): void => {
    // The window hears of it later, and the keys must not stay a step behind.
    const at = (this.#pointer = this.#at(event));
    if (this.#pointers.has(event.pointerId)) this.#pointers.set(event.pointerId, at);
    const drag = this.#drag;
    if (!drag) {
      const isOver = event.pointerType === "mouse" && at[1] >= RULER && this.#drawing.hit(at, REACH.mouse) !== null;
      this.#canvas.style.cursor = isOver ? "pointer" : "";
      return;
    }
    if (drag.kind === "scrub") this.#scrub(at[0]);
    else if (drag.kind === "pan") {
      const { values } = this.#drawing;
      if (values) values.middle = drag.middle + (at[1] - drag.at[1]) / values.scale;
      else this.scrollTo(drag.scroll - at[1] + drag.at[1]);
      this.#pan(drag.start - (at[0] - drag.at[0]) / this.scale);
    } else if (drag.kind === "pinch") {
      if (this.#pointers.size < 2) return;
      const next = this.#between();
      const [x, y] = next.at;
      // The fingers can go apart and move on, and what was between them stays there.
      this.#zoom(drag.at, next.apart / drag.apart);
      const { values } = this.#drawing;
      if (values) values.middle += (y - drag.at[1]) / values.scale;
      this.#pan(this.start - (x - drag.at[0]) / this.scale);
      this.#drag = { kind: "pinch", ...next };
    } else if (drag.kind === "box") {
      drag.to = at;
      const [left, right] = [Math.min(at[0], drag.at[0]), Math.max(at[0], drag.at[0])];
      const [top, bottom] = [Math.min(at[1], drag.at[1]), Math.max(at[1], drag.at[1])];
      if (right - left < CLICK_PX && bottom - top < CLICK_PX) return;
      this.#hand.choose(this.#drawing.inside([left, top], [right, bottom], drag.before));
      this.draw();
    } else if (!drag.isModal) {
      const { values } = this.#drawing;
      if (!drag.isMoving && Math.hypot(at[0] - drag.at![0], values ? at[1] - drag.at![1] : 0) < CLICK_PX) return;
      if (!drag.isMoving && !this.#hand.take(values !== null)) return void (this.#drag = null);
      drag.isMoving = true;
      this.#carry();
    }
  };

  #up = (event: PointerEvent): void => {
    this.#pointers.delete(event.pointerId);
    const drag = this.#drag;
    if (!drag || (drag.kind === "keys" && drag.isModal)) return;
    if (drag.kind === "pinch" && this.#pointers.size) return;
    this.#drag = null;
    if (drag.kind === "keys") {
      if (drag.isMoving) this.#hand.letGo(event.type === "pointerup");
      else if (drag.click) this.#hand.choose(drag.click);
    }
    this.draw();
  };

  #pinch(): void {
    if (this.#drag?.kind === "keys" && this.#drag.isMoving) this.#hand.letGo(false);
    this.#drag = { kind: "pinch", ...this.#between() };
  }

  /** The middle of two fingers, and how far they are apart. Lanes have only one way to go nearer. */
  #between(): { apart: number; at: Point } {
    const [a, b] = [...this.#pointers.values()];
    return { apart: Math.max(this.#drawing.values ? Math.hypot(a[0] - b[0], a[1] - b[1]) : Math.abs(a[0] - b[0]), 10), at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  }

  #panFrom(at: Point): Drag {
    return { kind: "pan", at, start: this.start, scroll: this.scroll, middle: this.#drawing.values?.middle ?? 0 };
  }

  #scrub(x: number): void {
    this.#hand.goToFrame(clamp(Math.round(this.frameAt(x)), 0, this.end));
  }

  // The hand that G gives the keys to

  /** The chosen keys go with the pointer until a click or Enter. */
  grab(): void {
    if (this.#drag || !this.#hand.take(this.#drawing.values !== null)) return;
    this.#drag = { kind: "keys", at: this.#pointer, steps: [0, 0], only: this.#only, way: null, isModal: true, isMoving: true, click: null };
  }

  /** The number of a point that G is for: the one of the curve where the pointer is. */
  get #only(): number | null {
    return (this.#pointer && this.#drawing.hit(this.#pointer, REACH.mouse)?.only) ?? null;
  }

  /** The hand goes this many frames further, and this many of the smallest steps up. */
  step(frames: number, up = 0): void {
    if (this.#drag?.kind !== "keys" || !this.#drag.isMoving) return;
    const { steps } = this.#drag;
    this.#drag.steps = [steps[0] + frames, steps[1] + up * (this.#drawing.values?.step ?? 0)];
    this.#carry();
  }

  /** The keys go only this way, and the same word again lets them go everywhere. */
  keepTo(way: Way): void {
    if (this.#drag?.kind !== "keys" || !this.#drawing.values) return;
    this.#drag.way = this.#drag.way === way ? null : way;
    this.#carry();
  }

  finish(isKept: boolean): void {
    this.#drag = null;
    this.#hand.letGo(isKept);
    this.draw();
  }

  #carry(): void {
    if (this.#drag?.kind !== "keys") return;
    const { at, steps, only, way } = this.#drag;
    const [x, y] = at && this.#pointer ? [this.#pointer[0] - at[0], at[1] - this.#pointer[1]] : [0, 0];
    const frames = way === "value" ? 0 : steps[0] + Math.round(x / this.scale);
    const lift = this.#drawing.values?.liftOf(way === "time" ? 0 : y + steps[1] * this.#drawing.values.scale, only);
    this.#hand.carry(frames, lift);
    this.draw();
  }

  #follow(event: PointerEvent): void {
    this.#pointer = this.#at(event);
    if (this.#drag?.kind !== "keys" || !this.#drag.isModal) return;
    this.#drag.at ??= this.#pointer;
    this.#carry();
  }

  #putDown(event: PointerEvent): void {
    if (this.#drag?.kind !== "keys" || !this.#drag.isModal) return;
    event.preventDefault();
    event.stopPropagation();
    // Only the first button has a click after it.
    if (event.button === 0) window.addEventListener("click", (click) => click.stopPropagation(), { capture: true, once: true });
    this.finish(event.button === 0);
  }

  // Drawing

  draw(): void {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      this.#paint();
    });
  }

  #paint(): void {
    const brush = this.#brush;
    const { width, height } = this.size;
    if (!width || !height) return;
    const ratio = devicePixelRatio || 1;
    brush.setTransform(ratio, 0, 0, ratio, 0, 0);
    brush.fillStyle = COLOR.back;
    brush.fillRect(0, 0, width, height);
    const step = STEPS.find((frames) => frames * this.scale > STEP_PX) ?? STEPS.at(-1)! * Math.ceil(STEP_PX / (STEPS.at(-1)! * this.scale));
    const first = Math.ceil(this.start / step) * step;
    const last = this.frameAt(width);
    const now = this.#hand.frame;

    brush.font = `11px ${getComputedStyle(this.#canvas).fontFamily}`;
    this.#drawing.paint(brush, () => {
      brush.fillStyle = COLOR.line;
      for (let frame = first; frame <= last; frame += step) brush.fillRect(Math.round(this.x(frame)), RULER, 1, height);
    });

    brush.fillStyle = COLOR.outside;
    if (this.x(0) > 0) brush.fillRect(0, RULER, this.x(0), height);
    if (this.x(this.end) < width) brush.fillRect(this.x(this.end), RULER, width, height);

    brush.fillStyle = COLOR.ruler;
    brush.fillRect(0, 0, width, RULER);
    brush.textAlign = "center";
    brush.textBaseline = "middle";
    brush.fillStyle = COLOR.words;
    const x = this.x(now);
    for (let frame = first; frame <= last + step; frame += step) {
      const at = this.x(frame);
      const half = brush.measureText(String(frame)).width / 2;
      // A number that the edge would cut stays away.
      if (frame >= 0 && Math.abs(at - x) > 28 && at - half >= 2 && at + half <= width - 2) brush.fillText(String(frame), at, RULER / 2 + 0.5);
    }
    this.#paintNow(x, String(Math.round(now)), height);
    if (this.#drag?.kind === "box") this.#paintBox(this.#drag);
    this.#drawn(now);
  }

  #paintNow(x: number, frame: string, height: number): void {
    const brush = this.#brush;
    const wide = Math.max(24, brush.measureText(frame).width + 12);
    brush.fillStyle = COLOR.now;
    brush.fillRect(Math.round(x) - 1, RULER - 4, 2, height);
    brush.beginPath();
    brush.roundRect(Math.round(x - wide / 2), 3, wide, 18, 4);
    brush.fill();
    brush.fillStyle = "#fff";
    brush.fillText(frame, Math.round(x), RULER / 2 + 0.5);
  }

  #paintBox({ at, to }: { at: Point; to: Point }): void {
    const brush = this.#brush;
    const [left, top] = [Math.min(at[0], to[0]), Math.max(Math.min(at[1], to[1]), RULER)];
    const [wide, high] = [Math.abs(at[0] - to[0]), Math.max(at[1], to[1]) - top];
    brush.fillStyle = COLOR.box;
    brush.fillRect(left, top, wide, high);
    brush.strokeStyle = COLOR.boxLine;
    brush.setLineDash([4, 3]);
    brush.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, Math.round(wide), Math.round(high));
    brush.setLineDash([]);
  }
}

/** The last frame of a motion of so many seconds. */
export const lastFrame = (seconds: number): number => Math.max(1, Math.round(seconds * FRAMES));
