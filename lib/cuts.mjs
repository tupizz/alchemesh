/** Finds where something jumps from one place to another, in a motion that does not say it: a file, or what an older engine gave. A player goes straight between two moments, and a jump would show a place where nothing ever is. */

/** The engine has this many moments in a second, so a jump that takes no time fills the way between two of them, or between three with one halfway. */
export const MOMENTS_PER_SECOND = 30;
/** A jump is this many times as large as what comes right before and after it. A move that takes three moments never is. */
const JUMP = 10;
/** A second of a frame, or of a file with short numbers, can be this much before the moment that it means. */
export const SAME_MOMENT = 1e-5;
/** The engine takes two seconds that are closer than this as one. */
export const NEAR = 2e-5;

/**
 * The place that shows between each moment and the next one, or -1 where it goes straight. `null` without a jump.
 * Each of `steps` says how far it is to a moment from the one before: the place, the turn or the size.
 * @param {ArrayLike<number>} seconds
 * @param {((moment: number) => number)[]} steps
 * @returns {Int32Array | null}
 */
export function cutsIn(seconds, steps) {
  const last = seconds.length - 1;
  let shown = null;
  // Nothing comes before the first moment and after the last one.
  const sizes = steps.map((step) => {
    const size = new Float64Array(last + 2);
    for (let moment = 1; moment <= last; moment++) size[moment] = step(moment);
    return size;
  });
  const isCut = (size, from, to) => {
    const around = JUMP * Math.max(size[from], size[to + 1]);
    for (let moment = from + 1; moment <= to; moment++) if (!(size[moment] > around)) return false;
    return seconds[to] - seconds[from] <= (to - from) / MOMENTS_PER_SECOND + SAME_MOMENT;
  };
  for (const length of [2, 1])
    for (const size of sizes)
      for (let from = 0; from + length <= last; from++) {
        if (!isCut(size, from, from + length) || (shown && (shown[from] >= 0 || shown[from + length - 1] >= 0))) continue;
        shown ??= new Int32Array(last + 1).fill(-1);
        shown[from] = from;
        // One moment is on the way. The next place starts there, or after it when most of the way comes later.
        if (length === 2) shown[from + 1] = size[from + 2] > 2 * size[from + 1] ? from : from + 2;
      }
  return shown;
}
