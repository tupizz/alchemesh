/** The Dope Sheet: a lane for each row, with its keys over time. */
import type { Chosen, KeyHand } from "../key-hand.ts";
import { APART_PX, COLOR, type Drawing, type Hit, type Point, ROW, RULER, type Sight } from "./drawing.ts";
import { choice, from, type Marks, marksOf, type Row } from "./rows.ts";

/** Half of the width of a key. */
const RADIUS = 5;

/** The pictures of a key, for a screen with so many points in a pixel. */
interface Looks {
  ratio: number;
  plain: HTMLCanvasElement;
  chosen: HTMLCanvasElement;
  held: HTMLCanvasElement;
}

export class Lanes implements Drawing {
  readonly values = null;
  #sight: Sight;
  #hand: KeyHand;
  #marks = new WeakMap<Row, { of: Chosen; marks: Marks }>();
  #sprites: Looks | null = null;

  constructor(sight: Sight, hand: KeyHand) {
    this.#sight = sight;
    this.#hand = hand;
  }

  /** The key at a place, with what is under it in the other channels of the row. */
  hit([x, y]: Point, reach: number): Hit | null {
    const row = this.#sight.rows[Math.floor((y - RULER + this.#sight.scroll) / ROW)];
    if (!row || y < RULER) return null;
    const { loose, chosen } = this.#marksOf(row);
    let best: number | null = null;
    for (const frames of [loose, chosen])
      for (let i = from(frames, this.#sight.frameAt(x - reach)); i < frames.length && this.#sight.x(frames[i]) <= x + reach; i++) if (best === null || Math.abs(this.#sight.x(frames[i]) - x) < Math.abs(this.#sight.x(best) - x)) best = frames[i];
    return best === null ? null : { keys: choice([row], best, best), only: null };
  }

  /** A row counts when the box has its middle. */
  inside([left, top]: Point, [right, bottom]: Point, before: Chosen): Chosen {
    const inside = this.#sight.rows.filter((row, i) => row.kind === "channel" && this.#top(i) + ROW / 2 >= top && this.#top(i) + ROW / 2 <= bottom);
    return choice(inside, this.#sight.frameAt(left), this.#sight.frameAt(right), before);
  }

  placeOf(row: number): number {
    return this.#top(row) + (ROW - 1) / 2;
  }

  paint(brush: CanvasRenderingContext2D, paintLines: () => void): void {
    const { rows, scroll, size } = this.#sight;
    const [top, bottom] = [Math.floor(scroll / ROW), Math.min(rows.length, Math.ceil((scroll + size.height - RULER) / ROW))];
    for (let i = top; i < bottom; i++) {
      const { kind } = rows[i];
      brush.fillStyle = kind === "all" ? COLOR.all : kind === "group" ? COLOR.group : i % 2 ? COLOR.odd : COLOR.even;
      brush.fillRect(0, this.#top(i), size.width, ROW - 1);
    }
    paintLines();
    for (let i = top; i < bottom; i++) this.#paintRow(brush, rows[i], this.placeOf(i));
  }

  #top(row: number): number {
    return RULER + row * ROW - this.#sight.scroll;
  }

  #marksOf(row: Row): Marks {
    const { chosen } = this.#hand.state;
    const known = this.#marks.get(row);
    if (known?.of === chosen) return known.marks;
    const marks = marksOf(row, chosen);
    this.#marks.set(row, { of: chosen, marks });
    return marks;
  }

  #paintRow(brush: CanvasRenderingContext2D, row: Row, y: number): void {
    const by = this.#hand.state.by ?? 0;
    const [channel] = row.channels;
    if (row.kind === "channel" && !channel.keys) {
      // The script calculates the whole list, so it is one bar and no key.
      brush.fillStyle = COLOR.hold;
      brush.fillRect(this.#sight.x(0), y - 1, this.#sight.end * this.#sight.scale, 2);
      return;
    }
    const { loose, chosen, held } = this.#marksOf(row);
    if (row.kind === "channel" && !by) this.#paintHolds(brush, row, y);
    // A frame in the hand is on top, and hides what it lands on.
    this.#paintKeys(brush, loose, 0, held, y, false);
    this.#paintKeys(brush, chosen, by, held, y, true);
  }

  /** A bar joins two keys with the same value. */
  #paintHolds(brush: CanvasRenderingContext2D, { channels: [{ id, keys }] }: Row, y: number): void {
    const ticks = this.#hand.state.chosen.get(id);
    const right = this.#sight.frameAt(this.#sight.size.width);
    let [low, high] = [0, keys!.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (keys![middle].frame < this.#sight.start) low = middle + 1;
      else high = middle;
    }
    for (let i = Math.max(low - 1, 0); i < keys!.length - 1 && keys![i].frame < right; i++) {
      const [a, b] = [keys![i], keys![i + 1]];
      if (a.value === null || String(a.value) !== String(b.value)) continue;
      brush.fillStyle = ticks?.has(Math.round(a.second * 10_000)) && ticks.has(Math.round(b.second * 10_000)) ? COLOR.chosenHold : COLOR.hold;
      brush.fillRect(this.#sight.x(a.frame), y - RADIUS, (b.frame - a.frame) * this.#sight.scale, 2 * RADIUS);
    }
  }

  #paintKeys(brush: CanvasRenderingContext2D, frames: Float64Array, by: number, held: ReadonlySet<number>, y: number, isChosen: boolean): void {
    const { plain, chosen, held: stuck } = this.#looks();
    const size = plain.width / this.#sprites!.ratio;
    const room = RADIUS + 1;
    let before = -Infinity;
    for (let i = from(frames, this.#sight.frameAt(-room) - Math.max(by, 0)); i < frames.length; i++) {
      const isHeld = held.has(frames[i]);
      const x = this.#sight.x(frames[i] + (isHeld ? 0 : by));
      if (x > this.#sight.size.width + room) break;
      if (x - before < APART_PX) continue;
      before = x;
      brush.drawImage(isChosen ? chosen : isHeld ? stuck : plain, x - size / 2, y - size / 2, size, size);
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
