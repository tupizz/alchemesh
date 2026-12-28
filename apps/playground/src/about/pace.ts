/**
 * What the scene gives up when pictures come slowly: first it draws less, then nothing moves by itself.
 * In seconds: from where on a picture is slow, and how long the slow ones in a row take together.
 */
const STEPS = [
  { each: 0.05, together: 1.2 },
  { each: 0.1, together: 0.8 },
];
/** One slow picture is nothing. */
const PICTURES = 2;
/** How long a scene that gave up waits before it tries again, in milliseconds. */
const REST = 5000;

/**
 * Counts the time between pictures, and finds out when a computer cannot draw them soon enough.
 * Each picture is work that the rest of the page waits for.
 */
export class Pace {
  #last = 0;
  #slow = { pictures: 0, seconds: 0 };
  #level = 0;
  #restsUntil = 0;
  #lighten: () => void;

  constructor(lighten: () => void, isLight = false) {
    this.#lighten = lighten;
    if (isLight) this.#level = 1;
  }

  /** Nothing should move by itself. */
  get isStuck(): boolean {
    return this.#level === STEPS.length;
  }

  get isLight(): boolean {
    return this.#level > 0;
  }

  /** The seconds since the last picture. */
  passed(time: number): number {
    const passed = this.#last ? (time - this.#last) / 1000 : 1 / 60;
    const isFirst = !this.#last;
    this.#last = time;
    if (isFirst || this.isStuck) return passed;
    const { each, together } = STEPS[this.#level];
    this.#slow = passed > each ? { pictures: this.#slow.pictures + 1, seconds: this.#slow.seconds + passed } : { pictures: 0, seconds: 0 };
    if (this.#slow.pictures < PICTURES || this.#slow.seconds < together) return passed;
    this.#slow = { pictures: 0, seconds: 0 };
    this.#level++;
    if (this.isStuck) this.#restsUntil = performance.now() + REST;
    else this.#lighten();
    return passed;
  }

  /** The next picture does not follow the last one. */
  rest(): void {
    this.#last = 0;
  }

  /** Somebody is there again: whatever was slow can be over. Says whether things may move again. */
  retry(): boolean {
    if (!this.isStuck || performance.now() < this.#restsUntil) return false;
    this.#level--;
    return true;
  }
}
