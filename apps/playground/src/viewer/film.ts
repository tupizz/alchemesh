import { SRGBColorSpace, type WebGLRenderer, WebGLRenderTarget } from "three";

/** What the renderer draws on when the result is a picture and not the screen. */
export class Film {
  readonly target: WebGLRenderTarget;
  readonly #renderer: WebGLRenderer;

  constructor(renderer: WebGLRenderer, width: number, height: number) {
    this.#renderer = renderer;
    this.target = new WebGLRenderTarget(width, height, { samples: 4, colorSpace: SRGBColorSpace, internalFormat: "RGBA8" });
    // Only for a target of this kind does three.js use the tones and the colours of the screen.
    Object.assign(this.target, { isXRRenderTarget: true, scissorTest: true });
  }

  /** What is on it, with the highest row first. */
  develop(): ImageData {
    const { width, height } = this.target;
    const row = width * 4;
    const image = new ImageData(width, height);
    this.#renderer.readRenderTargetPixels(this.target, 0, 0, width, height, image.data);
    this.#renderer.setRenderTarget(null);
    // The first row of the film is the lowest one.
    const kept = new Uint8Array(row);
    for (let y = 0; y < height >> 1; y++) {
      const [upper, lower] = [y * row, (height - 1 - y) * row];
      kept.set(image.data.subarray(upper, upper + row));
      image.data.copyWithin(upper, lower, lower + row);
      image.data.set(kept, lower);
    }
    return image;
  }

  dispose(): void {
    this.target.dispose();
  }
}

export function toCanvas(image: ImageData): OffscreenCanvas {
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext("2d")!.putImageData(image, 0, 0);
  return canvas;
}
