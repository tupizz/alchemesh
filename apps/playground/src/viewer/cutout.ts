/**
 * Takes the background out of a picture that was drawn twice, before black and before white. What
 * looks the same in both is solid, and the more a point changes the more people see through it, so
 * glass and the edges of things come out as they are. The result is in the first picture.
 */
export function cutOut(black: Uint8ClampedArray, white: Uint8ClampedArray): void {
  for (let i = 0; i < black.length; i += 4) {
    const seen = white[i] - black[i] + white[i + 1] - black[i + 1] + white[i + 2] - black[i + 2];
    const alpha = Math.min(1, Math.max(0, 1 - seen / 765));
    for (let k = i; k < i + 3; k++) black[k] = alpha ? black[k] / alpha : 0;
    black[i + 3] = alpha * 255;
  }
}
