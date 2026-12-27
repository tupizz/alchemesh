/** The clock of a scene that moves. It starts again at the end. */

/** After a pause of the browser, as in a tab that nobody looks at, it goes on from where it was. */
const LONGEST_STEP = 100;

export class Player {
  /** 0 for a scene that stands still. */
  #length = 0;
  #second = 0;
  #isPlaying = false;
  /** When the last frame was. `null` when that says nothing about the next one. */
  #last: number | null = null;

  get length(): number {
    return this.#length;
  }

  get second(): number {
    return this.#second;
  }

  get isPlaying(): boolean {
    return this.#length > 0 && this.#isPlaying;
  }

  /** Another scene goes on where the last one was. `plays` is for the first one that moves. */
  take(length: number, plays: boolean): void {
    if (!this.#length) [this.#second, this.#isPlaying, this.#last] = [0, plays, null];
    this.#length = length;
    this.#second = Math.min(this.#second, length);
  }

  play(isPlaying: boolean): void {
    this.#isPlaying = isPlaying;
    this.#last = null;
  }

  goTo(second: number): void {
    this.#second = Math.min(Math.max(second, 0), this.#length);
  }

  /** The time of the next frame. Returns whether it is another one. */
  tick(now: number, isHeld: boolean): boolean {
    if (!this.isPlaying || isHeld) {
      this.#last = null;
      return false;
    }
    const passed = this.#last === null ? 0 : Math.min(now - this.#last, LONGEST_STEP);
    this.#last = now;
    if (passed <= 0) return false;
    this.#second = (this.#second + passed / 1000) % this.#length;
    return true;
  }
}
