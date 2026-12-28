/** The keys over time, on a canvas: how they are drawn, and what a pointer does with them. */
import { FRAMES } from "../../language/keys.ts";
import type { Chosen, KeyHand } from "../key-hand.ts";
import { choice, from, hasAll, type Marks, marksOf, type Row, without } from "./rows.ts";

export const ROW = 20;
export const RULER = 24;
/** Half of the width of a key. */
const RADIUS = 5;
/** How far from a key a pointer still takes it. A finger is less exact. */
const REACH = { mouse: 7, touch: 16 };
/** A pointer that goes less far than this has clicked. */
const CLICK_PX = 4;
/** Keys that are nearer than this lie on each other. */
const APART_PX = 1.5;
const ROOM_PX = 18;
const [LEAST_SCALE, MOST_SCALE] = [0.05, 80];
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
/** From a step of the ruler to the next one there is room for its number. */
const STEP_PX = 46;

/** Blender's own colours for the same things. */
const COLOR = {
  back: "#303030",
  ruler: "#262626",
  line: "#1b1b1b",
  words: "#a6a6a6",
  now: "#4772b3",
  outside: "#00000055",
  all: "#4d272766",
  group: "#194e8055",
  even: "#00000030",
  odd: "#0000001c",
  key: "#bfbfbf",
  chosen: "#ffbe33",
  held: "#6f6f6f",
  hold: "#ffffff1f",
  chosenHold: "#ff8c0099",
  box: "#ffffff14",
  boxLine: "#ffffffaa",
};

type Point = [x: number, y: number];
/** What a pointer does until it lets go. `modal` is a hand that G gave the keys to, and it ends with a click. */
type Drag =
  | { kind: "scrub" }
  | { kind: "pan"; at: Point; start: number; scroll: number }
  | { kind: "pinch"; apart: number; scale: number; frame: number }
  | { kind: "box"; at: Point; to: Point; before: Chosen }
  | { kind: "keys"; x: number | null; steps: number; isModal: boolean; isMoving: boolean; click: Chosen | null };

/** The pictures of a key, for a screen with so many points in a pixel. */
interface Looks {
  ratio: number;
  plain: HTMLCanvasElement;
  chosen: HTMLCanvasElement;
  held: HTMLCanvasElement;
}

export class Board {
  #canvas: HTMLCanvasElement;
  #brush: CanvasRenderingContext2D;
  #hand: KeyHand;
  #rows: readonly Row[] = [];
  #marks = new WeakMap<Row, { of: Chosen; marks: Marks }>();
  /** The frame at the left edge, and how many pixels each one has. */
  #start = 0;
  #scale = 4;
  /** The person did not choose what to see, so all of it is there. */
  #isFit = true;
  #scroll = 0;
  #end = 1;
  #size = { width: 0, height: 0 };
  #sprites: Looks | null = null;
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
    this.#rows = rows;
    // Until the hand lets go, the keys have to stay under it.
    if (end !== this.#end && end > 0) {
      this.#end = end;
      if (this.#isFit && !this.#drag) this.fit();
    }
    if (this.#hand.state.by === null && this.#drag?.kind === "keys" && this.#drag.isMoving) this.#drag = null;
    this.scrollTo(this.#scroll);
    this.draw();
  }

  // What is in sight

  fit(): void {
    this.#isFit = true;
    this.#scale = clamp((this.#size.width - 2 * ROOM_PX) / this.#end, LEAST_SCALE, MOST_SCALE);
    this.#start = -ROOM_PX / this.#scale;
    this.draw();
  }

  scrollTo(scroll: number): void {
    const height = this.#size.height - RULER;
    this.#scroll = clamp(scroll, 0, Math.max(0, this.#rows.length * ROW - height));
    this.#scrolled(this.#scroll, height);
    this.draw();
  }

  /** Brings a row into sight, and a frame of it. */
  reveal(row: number, frame: number | null = null): void {
    const height = this.#size.height - RULER;
    const top = row * ROW;
    if (top < this.#scroll) this.scrollTo(top);
    else if (top + ROW > this.#scroll + height) this.scrollTo(top + ROW - height);
    if (frame === null) return;
    const x = this.x(frame);
    if (x < RADIUS || x > this.#size.width - RADIUS) this.#pan(frame - this.#size.width / 2 / this.#scale);
  }

  /** Over the names a wheel only scrolls. */
  wheel(event: WheelEvent, isOverNames: boolean): void {
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? ROW : 1;
    const [x, y] = [event.deltaX * unit, event.deltaY * unit];
    if (event.ctrlKey || event.metaKey) return this.#zoom(this.#at(event)[0], Math.exp(-clamp(y, -40, 40) * 0.012));
    if (isOverNames || event.shiftKey) return this.scrollTo(this.#scroll + (y || x));
    if (Math.abs(x) > Math.abs(y)) return this.#pan(this.#start + x / this.#scale);
    this.#zoom(this.#at(event)[0], Math.exp(-clamp(y, -60, 60) * 0.006));
  }

  #pan(start: number): void {
    this.#isFit = false;
    this.#start = clamp(start, -this.#size.width / this.#scale + 1, this.#end);
    this.draw();
  }

  /** What is at `x` stays there. */
  #zoom(x: number, by: number): void {
    const frame = this.#frameAt(x);
    this.#scale = clamp(this.#scale * by, LEAST_SCALE, MOST_SCALE);
    this.#pan(frame - x / this.#scale);
  }

  x(frame: number): number {
    return (frame - this.#start) * this.#scale;
  }
  #frameAt(x: number): number {
    return x / this.#scale + this.#start;
  }

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    const ratio = devicePixelRatio || 1;
    const was = this.#size.width;
    this.#size = { width, height };
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    if (this.#isFit) this.fit();
    else if (was && was !== width) this.#pan(this.#start);
    this.scrollTo(this.#scroll);
    // A canvas with another size is empty until somebody draws, and the next frame is too late.
    this.#paint();
  }

  // Pointers

  #at({ clientX, clientY }: { clientX: number; clientY: number }): Point {
    const { left, top } = this.#canvas.getBoundingClientRect();
    return [clientX - left, clientY - top];
  }

  /** The key at a place, with what is under it in the other channels of the row. */
  #hit([x, y]: Point, reach: number): Chosen | null {
    const row = this.#rows[Math.floor((y - RULER + this.#scroll) / ROW)];
    if (!row || y < RULER) return null;
    const { loose, chosen } = this.#marksOf(row);
    let best: number | null = null;
    for (const frames of [loose, chosen])
      for (let i = from(frames, this.#frameAt(x - reach)); i < frames.length && this.x(frames[i]) <= x + reach; i++) if (best === null || Math.abs(this.x(frames[i]) - x) < Math.abs(this.x(best) - x)) best = frames[i];
    return best === null ? null : choice([row], best, best);
  }

  #down = (event: PointerEvent): void => {
    const at = this.#at(event);
    const isTouch = event.pointerType === "touch";
    this.#pointers.set(event.pointerId, at);
    this.#canvas.setPointerCapture(event.pointerId);
    if (this.#pointers.size === 2) return this.#pinch();
    if (event.button === 1) {
      event.preventDefault();
      this.#drag = { kind: "pan", at, start: this.#start, scroll: this.#scroll };
      return;
    }
    if (event.button !== 0) return;
    if (at[1] < RULER) {
      this.#drag = { kind: "scrub" };
      return this.#scrub(at[0]);
    }
    const hand = this.#hand;
    const hit = this.#hit(at, isTouch ? REACH.touch : REACH.mouse);
    const { chosen } = hand.state;
    if (!hit) {
      if (isTouch) this.#drag = { kind: "pan", at, start: this.#start, scroll: this.#scroll };
      else {
        this.#drag = { kind: "box", at, to: at, before: event.shiftKey ? chosen : new Map() };
        if (!event.shiftKey) hand.chooseNone();
      }
      return;
    }
    const isChosen = hasAll(chosen, hit);
    const active = hit.size === 1 ? [...hit.keys()][0] : hand.state.active;
    if (event.shiftKey) hand.choose(isChosen ? without(chosen, hit) : new Map([...chosen, ...[...hit].map(([id, ticks]) => [id, new Set([...(chosen.get(id) ?? []), ...ticks])] as const)]), active);
    else hand.choose(isChosen ? chosen : hit, active);
    // A click on one of many chosen keys leaves that one, and a drag takes all of them.
    this.#drag = { kind: "keys", x: at[0], steps: 0, isModal: false, isMoving: false, click: event.shiftKey ? null : hit };
  };

  #move = (event: PointerEvent): void => {
    // The window hears of it later, and the keys must not stay a step behind.
    const at = (this.#pointer = this.#at(event));
    if (this.#pointers.has(event.pointerId)) this.#pointers.set(event.pointerId, at);
    const drag = this.#drag;
    if (!drag) {
      const isOver = event.pointerType === "mouse" && at[1] >= RULER && this.#hit(at, REACH.mouse) !== null;
      this.#canvas.style.cursor = isOver ? "pointer" : "";
      return;
    }
    if (drag.kind === "scrub") this.#scrub(at[0]);
    else if (drag.kind === "pan") {
      this.scrollTo(drag.scroll - at[1] + drag.at[1]);
      this.#pan(drag.start - (at[0] - drag.at[0]) / this.#scale);
    } else if (drag.kind === "pinch") {
      const [a, b] = [...this.#pointers.values()];
      if (!b) return;
      this.#scale = clamp((drag.scale * Math.max(Math.abs(a[0] - b[0]), 1)) / drag.apart, LEAST_SCALE, MOST_SCALE);
      this.#pan(drag.frame - (a[0] + b[0]) / 2 / this.#scale);
    } else if (drag.kind === "box") {
      drag.to = at;
      const [left, right] = [Math.min(at[0], drag.at[0]), Math.max(at[0], drag.at[0])];
      const [top, bottom] = [Math.min(at[1], drag.at[1]), Math.max(at[1], drag.at[1])];
      if (right - left < CLICK_PX && bottom - top < CLICK_PX) return;
      // A row counts when the box has its middle.
      const inside = this.#rows.filter((row, i) => row.kind === "channel" && this.#top(i) + ROW / 2 >= top && this.#top(i) + ROW / 2 <= bottom);
      this.#hand.choose(choice(inside, this.#frameAt(left), this.#frameAt(right), drag.before));
      this.draw();
    } else if (!drag.isModal) {
      if (!drag.isMoving && Math.abs(at[0] - drag.x!) < CLICK_PX) return;
      if (!drag.isMoving && !this.#hand.take()) return void (this.#drag = null);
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
    const [a, b] = [...this.#pointers.values()];
    this.#drag = { kind: "pinch", apart: Math.max(Math.abs(a[0] - b[0]), 1), scale: this.#scale, frame: this.#frameAt((a[0] + b[0]) / 2) };
  }

  #scrub(x: number): void {
    this.#hand.goToFrame(clamp(Math.round(this.#frameAt(x)), 0, this.#end));
  }

  // The hand that G gives the keys to

  /** The chosen keys go with the pointer until a click or Enter. */
  grab(): void {
    if (this.#drag || !this.#hand.take()) return;
    this.#drag = { kind: "keys", x: this.#pointer?.[0] ?? null, steps: 0, isModal: true, isMoving: true, click: null };
  }

  /** The hand goes this many frames further. Returns false when it is empty. */
  step(frames: number): boolean {
    if (this.#drag?.kind !== "keys" || !this.#drag.isMoving) return false;
    this.#drag.steps += frames;
    this.#carry();
    return true;
  }

  end(isKept: boolean): void {
    this.#drag = null;
    this.#hand.letGo(isKept);
    this.draw();
  }

  #carry(): void {
    if (this.#drag?.kind !== "keys") return;
    const { x, steps } = this.#drag;
    this.#hand.carry(steps + (x === null || !this.#pointer ? 0 : Math.round((this.#pointer[0] - x) / this.#scale)));
    this.draw();
  }

  #follow(event: PointerEvent): void {
    this.#pointer = this.#at(event);
    if (this.#drag?.kind !== "keys" || !this.#drag.isModal) return;
    this.#drag.x ??= this.#pointer[0];
    this.#carry();
  }

  #putDown(event: PointerEvent): void {
    if (this.#drag?.kind !== "keys" || !this.#drag.isModal) return;
    event.preventDefault();
    event.stopPropagation();
    // Only the first button has a click after it.
    if (event.button === 0) window.addEventListener("click", (click) => click.stopPropagation(), { capture: true, once: true });
    this.end(event.button === 0);
  }

  // Drawing

  draw(): void {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      this.#paint();
    });
  }

  #top(row: number): number {
    return RULER + row * ROW - this.#scroll;
  }

  #marksOf(row: Row): Marks {
    const { chosen } = this.#hand.state;
    const known = this.#marks.get(row);
    if (known?.of === chosen) return known.marks;
    const marks = marksOf(row, chosen);
    this.#marks.set(row, { of: chosen, marks });
    return marks;
  }

  #paint(): void {
    const brush = this.#brush;
    const { width, height } = this.#size;
    if (!width || !height) return;
    const ratio = devicePixelRatio || 1;
    brush.setTransform(ratio, 0, 0, ratio, 0, 0);
    brush.fillStyle = COLOR.back;
    brush.fillRect(0, 0, width, height);
    const step = STEPS.find((frames) => frames * this.#scale > STEP_PX) ?? STEPS.at(-1)! * Math.ceil(STEP_PX / (STEPS.at(-1)! * this.#scale));
    const first = Math.ceil(this.#start / step) * step;
    const last = this.#frameAt(width);
    const now = this.#hand.frame;

    const [top, bottom] = [Math.floor(this.#scroll / ROW), Math.min(this.#rows.length, Math.ceil((this.#scroll + height - RULER) / ROW))];
    for (let i = top; i < bottom; i++) {
      const { kind } = this.#rows[i];
      brush.fillStyle = kind === "all" ? COLOR.all : kind === "group" ? COLOR.group : i % 2 ? COLOR.odd : COLOR.even;
      brush.fillRect(0, this.#top(i), width, ROW - 1);
    }
    brush.fillStyle = COLOR.line;
    for (let frame = first; frame <= last; frame += step) brush.fillRect(Math.round(this.x(frame)), RULER, 1, height);
    for (let i = top; i < bottom; i++) this.#paintRow(this.#rows[i], this.#top(i) + (ROW - 1) / 2);

    brush.fillStyle = COLOR.outside;
    if (this.x(0) > 0) brush.fillRect(0, RULER, this.x(0), height);
    if (this.x(this.#end) < width) brush.fillRect(this.x(this.#end), RULER, width, height);

    brush.fillStyle = COLOR.ruler;
    brush.fillRect(0, 0, width, RULER);
    brush.font = `11px ${getComputedStyle(this.#canvas).fontFamily}`;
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

  #paintRow(row: Row, y: number): void {
    const by = this.#hand.state.by ?? 0;
    const [channel] = row.channels;
    if (row.kind === "channel" && !channel.keys) {
      // The script calculates the whole list, so it is one bar and no key.
      this.#brush.fillStyle = COLOR.hold;
      this.#brush.fillRect(this.x(0), y - 1, this.#end * this.#scale, 2);
      return;
    }
    const { loose, chosen, held } = this.#marksOf(row);
    if (row.kind === "channel" && !by) this.#paintHolds(row, y);
    // A frame in the hand is on top, and hides what it lands on.
    this.#paintKeys(loose, 0, held, y, false);
    this.#paintKeys(chosen, by, held, y, true);
  }

  /** A bar joins two keys with the same value. */
  #paintHolds({ channels: [{ id, keys }] }: Row, y: number): void {
    const ticks = this.#hand.state.chosen.get(id);
    const right = this.#frameAt(this.#size.width);
    let [low, high] = [0, keys!.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (keys![middle].frame < this.#start) low = middle + 1;
      else high = middle;
    }
    for (let i = Math.max(low - 1, 0); i < keys!.length - 1 && keys![i].frame < right; i++) {
      const [a, b] = [keys![i], keys![i + 1]];
      if (a.value === null || String(a.value) !== String(b.value)) continue;
      this.#brush.fillStyle = ticks?.has(Math.round(a.second * 10_000)) && ticks.has(Math.round(b.second * 10_000)) ? COLOR.chosenHold : COLOR.hold;
      this.#brush.fillRect(this.x(a.frame), y - RADIUS, (b.frame - a.frame) * this.#scale, 2 * RADIUS);
    }
  }

  #paintKeys(frames: Float64Array, by: number, held: ReadonlySet<number>, y: number, isChosen: boolean): void {
    const { plain, chosen, held: stuck } = this.#looks();
    const size = plain.width / this.#sprites!.ratio;
    const room = RADIUS + 1;
    let before = -Infinity;
    for (let i = from(frames, this.#frameAt(-room) - Math.max(by, 0)); i < frames.length; i++) {
      const isHeld = held.has(frames[i]);
      const x = this.x(frames[i] + (isHeld ? 0 : by));
      if (x > this.#size.width + room) break;
      if (x - before < APART_PX) continue;
      before = x;
      this.#brush.drawImage(isChosen ? chosen : isHeld ? stuck : plain, x - size / 2, y - size / 2, size, size);
    }
  }

  /** Each key is a copy of one picture, which is quicker than its lines. */
  #looks(): Looks {
    const ratio = devicePixelRatio || 1;
    if (this.#sprites?.ratio === ratio) return this.#sprites;
    const diamond = (fill: string) => {
      const picture = document.createElement("canvas");
      picture.width = picture.height = Math.ceil((2 * RADIUS + 4) * ratio);
      const brush = picture.getContext("2d")!;
      const middle = picture.width / 2;
      const reach = RADIUS * ratio;
      brush.beginPath();
      brush.moveTo(middle, middle - reach);
      brush.lineTo(middle + reach, middle);
      brush.lineTo(middle, middle + reach);
      brush.lineTo(middle - reach, middle);
      brush.closePath();
      brush.fillStyle = fill;
      brush.lineWidth = ratio;
      brush.strokeStyle = "#000";
      brush.fill();
      brush.stroke();
      return picture;
    };
    return (this.#sprites = { ratio, plain: diamond(COLOR.key), chosen: diamond(COLOR.chosen), held: diamond(COLOR.held) });
  }
}

const clamp = (value: number, least: number, most: number) => Math.min(Math.max(value, least), most);

/** The last frame of a motion of so many seconds. */
export const lastFrame = (seconds: number): number => Math.max(1, Math.round(seconds * FRAMES));
