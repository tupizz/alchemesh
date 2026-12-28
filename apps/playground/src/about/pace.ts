/** Slow pictures in a row before the scene gives something up. */
const ROW = 8;
/** A picture is slow when it takes longer than this, in seconds: first to draw less, then to stop. */
const SLOW = [0.05, 0.1];

/**
 * Counts the time between pictures, and finds out when a computer cannot draw them soon enough.
 * Each picture is work that the rest of the page waits for, so such a computer first gets a lighter scene, and then one that stands still.
 */
export class Pace {
  #last = 0;
  #slow = 0;
  #level = 0;
  #lighten: () => void;

  constructor(lighten: () => void) {
    this.#lighten = lighten;
  }

  /** Nothing should move by itself any more. */
  get isStuck(): boolean {
    return this.#level === SLOW.length;
  }

  get isLight(): boolean {
    return this.#level > 0;
  }

  /** The seconds since the last picture. */
  passed(time: number): number {
    const passed = this.#last ? (time - this.#last) / 1000 : 1 / 60;
    if (this.#last && !this.isStuck) this.#slow = passed > SLOW[this.#level] ? this.#slow + 1 : 0;
    this.#last = time;
    if (this.#slow === ROW) {
      this.#slow = 0;
      this.#level++;
      if (this.#level === 1) this.#lighten();
    }
    return passed;
  }

  /** The next picture does not follow the last one. */
  rest(): void {
    this.#last = 0;
  }
}
