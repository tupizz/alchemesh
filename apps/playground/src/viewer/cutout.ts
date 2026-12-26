/**
 * Takes the background out of a picture that was drawn twice, before black and before white. What
 * looks the same in both is solid, and the more a point changes the more people see through it.
 * Coloured glass changes more in one colour than in another, and a PNG has one value for the three. The
 * one that changes least decides, and the colour is the one before white. So the glass is right on
 * white, and too bright on a dark background. The result is in the first picture.
 */
export function cutOut(black: Uint8ClampedArray, white: Uint8ClampedArray): void {
  for (let i = 0; i < black.length; i += 4) {
    const seen = Math.max(0, Math.min(white[i] - black[i], white[i + 1] - black[i + 1], white[i + 2] - black[i + 2]));
    const alpha = 255 - seen;
    for (let k = i; k < i + 3; k++) black[k] = alpha ? ((white[k] - seen) * 255) / alpha : 0;
    black[i + 3] = alpha;
  }
}
