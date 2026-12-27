/**
 * The colours of a video: BT.709 for video, one light for each point and one colour for each four. Browsers
 * can do this too, and not all of them do it alike: Chrome writes a range that many programs read wrong.
 */
export const COLOURS = { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false } as const;

/** Takes red, green, blue and alpha with the lowest row first, as the graphics card gives them. Both sides are even. */
export function toYuv(pixels: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const points = width * height;
  const yuv = new Uint8Array(points * 1.5);
  let blue = points;
  let red = points * 1.25;
  const row = width * 4;
  for (let y = 0; y < height; y += 2) {
    const upper = (height - 1 - y) * row;
    for (let x = 0; x < width; x += 2) {
      let [r, g, b] = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const from = upper - (k >> 1) * row + (x + (k & 1)) * 4;
        const [R, G, B] = [pixels[from], pixels[from + 1], pixels[from + 2]];
        yuv[(y + (k >> 1)) * width + x + (k & 1)] = 16.5 + 0.182586 * R + 0.614231 * G + 0.062007 * B;
        r += R;
        g += G;
        b += B;
      }
      yuv[blue++] = 128.5 + (-0.100644 * r - 0.338572 * g + 0.439216 * b) / 4;
      yuv[red++] = 128.5 + (0.439216 * r - 0.398942 * g - 0.040274 * b) / 4;
    }
  }
  return yuv;
}
