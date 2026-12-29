/** The Graph Editor: the value of each channel over time, as a curve. */
import { type Channel, type Key, type KeyValue, tick } from "../../language/keys.ts";
import type { Chosen, KeyHand } from "../key-hand.ts";
import { clamp, COLOR, type Drawing, type Hit, type Point, ROOM_PX, ROW, RULER, type Sight, type Values } from "./drawing.ts";

const RADIUS = 3.6;
/** From a line of the grid to the next one there is room for its number. */
const LINE_PX = 28;
/** More channels than this are only drawn while their rows are in sight. */
const MANY = 24;
const [LEAST_SCALE, MOST_SCALE] = [1e-4, 1e6];
/** The colours of the axes in the view. */
const AXES = ["#ff3352", "#8bdc00", "#2890ff"];

/** The colour of a channel. One that is on no axis has its own, far from the ones beside it. */
export const colorOf = ({ axis }: Pick<Channel, "axis">, at: number): string => (axis === null ? `hsl(${Math.round(40 + at * 137.5) % 360} 75% 66%)` : AXES[axis]);

/** One curve: a channel, or one number of its points. */
interface Curve {
  channel: Channel;
  keys: readonly Key[];
  only: number | null;
  color: string;
}

const numbers = (value: KeyValue | null): readonly number[] => (value === null ? [] : typeof value === "number" ? [value] : value);

export class Curves implements Drawing, Values {
  readonly values = this;
  middle = 0;
  scale = 1;
  #sight: Sight;
  #hand: KeyHand;
  /** The curves that the sight is for. `null` for all of them. */
  #focus: ReadonlySet<string> | null = null;

  constructor(sight: Sight, hand: KeyHand) {
    this.#sight = sight;
    this.#hand = hand;
  }

  // From the bottom to the top

  y(value: number): number {
    return this.#center - (value - this.middle) * this.scale;
  }
  #valueAt(y: number): number {
    return (this.#center - y) / this.scale + this.middle;
  }
  get #center(): number {
    return (this.#sight.size.height + RULER) / 2;
  }

  /** The next `fit` is only for these channels. `null` for all of them. */
  focus(ids: ReadonlySet<string> | null): void {
    this.#focus = ids;
  }

  fit(): void {
    const all = this.#curves();
    const own = all.filter(({ channel }) => this.#focus?.has(channel.id));
    let [low, high] = [Infinity, -Infinity];
    for (const { keys, only } of own.length ? own : all)
      for (const { value } of keys) {
        const number = numbers(value)[only ?? 0];
        if (number !== undefined) [low, high] = [Math.min(low, number), Math.max(high, number)];
      }
    if (low > high) [low, high] = [0, 0];
    this.middle = (low + high) / 2;
    // A curve that stays at one value has no height, so it gets as much as its value has.
    const tall = high - low || Math.abs(high) || 1;
    this.scale = clamp(Math.max(this.#sight.size.height - RULER - 2 * ROOM_PX, 1) / tall, LEAST_SCALE, MOST_SCALE);
  }

  /** What is at `y` stays there. */
  zoom(y: number, by: number): void {
    const value = this.#valueAt(y);
    this.scale = clamp(this.scale * by, LEAST_SCALE, MOST_SCALE);
    this.middle = value - (this.#center - y) / this.scale;
  }

  get step(): number {
    return 10 ** Math.floor(Math.log10(1 / this.scale));
  }

  liftOf(pixels: number, only: number | null) {
    // A step such as 0.1 is not exact in the machine, and the product of it neither.
    return { by: Number((Math.round(pixels / this.scale / this.step) * this.step).toPrecision(9)), only };
  }

  reveal(row: number, frame: number): void {
    const y = this.placeOf(row, frame);
    if (y < RULER + RADIUS || y > this.#sight.size.height - RADIUS) this.middle = this.#valueAt(y);
  }

  // The curves

  /** The curves in sight, with the keys where the hand has them. */
  #curves(): Curve[] {
    const { rows, scroll, size } = this.#sight;
    const open = rows.flatMap((row, i) => (row.kind === "channel" ? [{ channel: row.channels[0], i }] : []));
    const { chosen, active } = this.#hand.state;
    const [first, last] = [Math.floor(scroll / ROW), Math.ceil((scroll + size.height - RULER) / ROW)];
    const known = new Map(this.#hand.carried.map((channel) => [channel.id, channel]));
    const curves = open.flatMap(({ channel: { id }, i }, at): Curve[] => {
      if (open.length > MANY && !(i >= first && i < last) && !chosen.has(id) && id !== active) return [];
      const channel = known.get(id);
      if (!channel?.keys) return [];
      const { keys } = channel;
      const isPoint = keys.some(({ value }) => typeof value === "object" && value !== null);
      return isPoint ? AXES.map((color, only) => ({ channel, keys, only, color })) : [{ channel, keys, only: null, color: colorOf(channel, at) }];
    });
    // The active one is on top.
    return curves.sort((a, b) => Number(a.channel.id === active) - Number(b.channel.id === active));
  }

  /** Each key of a curve between two places, with where it is. */
  *#points({ keys, only }: Curve, left: number, right: number): Generator<{ key: Key; at: Point }> {
    for (let i = firstAfter(keys, this.#sight.frameAt(left)); i < keys.length; i++) {
      const x = this.#sight.x(keys[i].frame);
      if (x > right) return;
      const value = numbers(keys[i].value)[only ?? 0];
      if (value !== undefined) yield { key: keys[i], at: [x, this.y(value)] };
    }
  }

  hit([x, y]: Point, reach: number): Hit | null {
    if (y < RULER) return null;
    let [best, near]: [Hit | null, number] = [null, reach];
    for (const curve of this.#curves())
      for (const { key, at } of this.#points(curve, x - reach, x + reach)) {
        const far = Math.hypot(at[0] - x, at[1] - y);
        // Of two at one place, the later one is on top.
        if (far <= near) [best, near] = [{ keys: new Map([[curve.channel.id, new Set([tick(key.second)])]]), only: curve.only }, far];
      }
    return best;
  }

  inside([left, top]: Point, [right, bottom]: Point, before: Chosen): Chosen {
    const chosen = new Map(before);
    for (const curve of this.#curves()) {
      const { id } = curve.channel;
      const ticks = [...this.#points(curve, left, right)].flatMap(({ key, at }) => (at[1] >= top && at[1] <= bottom ? [tick(key.second)] : []));
      if (ticks.length) chosen.set(id, new Set([...(chosen.get(id) ?? []), ...ticks]));
    }
    return chosen;
  }

  placeOf(row: number, frame: number): number {
    const ids = new Set(this.#sight.rows[row]?.channels.map(({ id }) => id));
    for (const curve of this.#curves().reverse()) {
      if (!ids.has(curve.channel.id)) continue;
      const key = curve.keys.find((one) => Math.abs(one.frame - frame) < 0.01);
      const value = key && numbers(key.value)[curve.only ?? 0];
      if (value !== undefined) return this.y(value);
    }
    return this.#center;
  }

  // Drawing

  paint(brush: CanvasRenderingContext2D, paintLines: () => void): void {
    const { width, height } = this.#sight.size;
    const [low, high] = [this.#valueAt(height), this.#valueAt(RULER)];
    const step = [1, 2, 5, 10].map((times) => times * 10 ** Math.floor(Math.log10(LINE_PX / this.scale))).find((one) => one * this.scale >= LINE_PX)!;
    const lines: number[] = [];
    for (let i = Math.ceil(low / step); i * step <= high; i++) lines.push(i * step);
    brush.fillStyle = COLOR.line;
    for (const value of lines) brush.fillRect(0, Math.round(this.y(value)), width, 1);
    paintLines();

    const curves = this.#curves();
    const { active } = this.#hand.state;
    const chosen = this.#hand.carriedChosen;
    brush.lineJoin = "round";
    for (const curve of curves) {
      brush.strokeStyle = curve.color;
      brush.lineWidth = curve.channel.id === active ? 2 : 1.3;
      this.#paintCurve(brush, curve);
    }
    for (const curve of curves) this.#paintPoints(brush, curve, chosen.get(curve.channel.id));

    brush.textAlign = "left";
    brush.textBaseline = "bottom";
    brush.fillStyle = COLOR.words;
    const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    for (const value of lines) if (this.y(value) > RULER + 14) brush.fillText((value || 0).toFixed(Math.min(digits, 10)), 5, Math.round(this.y(value)) - 1);
  }

  /** The way of the engine from key to key. Each `ease` is one curve of the canvas exactly, so no point of it is missing. */
  #paintCurve(brush: CanvasRenderingContext2D, { keys, only }: Curve): void {
    const { width } = this.#sight.size;
    const place = ({ frame, value }: Key): Point | null => {
      const number = numbers(value)[only ?? 0];
      return number === undefined ? null : [this.#sight.x(frame), this.y(number)];
    };
    brush.beginPath();
    const start = Math.max(firstAfter(keys, this.#sight.start) - 1, 0);
    let before = place(keys[start]);
    // Before the first key it has the value of that one, and after the last one too.
    if (before) brush.moveTo(start === 0 ? Math.min(0, before[0]) : before[0], before[1]);
    if (before) brush.lineTo(...before);
    let i = start + 1;
    for (; i < keys.length && (before === null || before[0] <= width); i++) {
      const at = place(keys[i]);
      if (at && before) {
        const [[x, y], [toX, toY]] = [before, at];
        const { ease } = keys[i - 1];
        if (ease === "in") brush.quadraticCurveTo((x + toX) / 2, y, toX, toY);
        else if (ease === "out") brush.quadraticCurveTo((x + toX) / 2, toY, toX, toY);
        else if (ease === "in_out") brush.bezierCurveTo(x + (toX - x) / 3, y, toX - (toX - x) / 3, toY, toX, toY);
        else {
          if (ease === "hold") brush.lineTo(toX, y);
          brush.lineTo(toX, toY);
        }
      } else if (at) brush.moveTo(...at);
      before = at;
    }
    if (i === keys.length && before && before[0] < width) brush.lineTo(width, before[1]);
    brush.stroke();
  }

  #paintPoints(brush: CanvasRenderingContext2D, curve: Curve, chosen: ReadonlySet<number> | undefined): void {
    brush.lineWidth = 1;
    for (const { key, at } of this.#points(curve, -RADIUS, this.#sight.size.width + RADIUS)) {
      const isChosen = chosen?.has(tick(key.second)) ?? false;
      brush.fillStyle = isChosen ? COLOR.chosenPoint : COLOR.point;
      brush.strokeStyle = isChosen ? "#fff" : key.fixed[curve.only ?? 0] === null ? COLOR.pointLine : COLOR.held;
      brush.beginPath();
      brush.arc(...at, RADIUS, 0, 2 * Math.PI);
      brush.fill();
      brush.stroke();
    }
  }
}

/** The place of the first key that is not before a frame. */
function firstAfter(keys: readonly Key[], frame: number): number {
  let [low, high] = [0, keys.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (keys[middle].frame < frame) low = middle + 1;
    else high = middle;
  }
  return low;
}
