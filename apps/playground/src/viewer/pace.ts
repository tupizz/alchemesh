/** Knows if the graphics card keeps up. One that does not draws less while things move, and the rest when they stop. */

/** So many frames in a row that come this late are more than a pause of the machine. */
const LATE_MS = 50;
const LATE_FRAMES = 3;
/** A card that finishes everything in this time keeps up, and was late for another reason, such as a page that still opens. */
const QUICK_MS = LATE_MS / 2;
const ASK_MS = 4;

export class Pace {
  #late = 0;
  #isSlow = false;

  get isSlow(): boolean {
    return this.#isSlow;
  }

  /** A frame came this long after it was asked for. */
  came(after: number): void {
    this.#late = after > LATE_MS ? this.#late + 1 : 0;
    this.#isSlow ||= this.#late === LATE_FRAMES;
  }

  /** Everything was sent to the card, from `start` on. The card draws it later, so this asks until it is there. */
  sent(card: WebGL2RenderingContext, start: number): void {
    const done = card.fenceSync(card.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!done) return;
    card.flush();
    const ask = () => {
      const isQuick = performance.now() - start < QUICK_MS;
      const isDone = card.getSyncParameter(done, card.SYNC_STATUS) === card.SIGNALED;
      if (isQuick && !isDone) return void setTimeout(ask, ASK_MS);
      card.deleteSync(done);
      if (isQuick) this.#isSlow = false;
    };
    setTimeout(ask, ASK_MS);
  }
}
