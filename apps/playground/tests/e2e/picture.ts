/** What is on the screen, as numbers. */
import type { Page } from "@playwright/test";

type Colour = [red: number, green: number, blue: number];

export class Picture {
  readonly width: number;
  readonly height: number;
  #data: Buffer;

  private constructor(width: number, height: number, data: Buffer) {
    this.width = width;
    this.height = height;
    this.#data = data;
  }

  /** What the graphics card drew, without the buttons that lie on it. */
  static async take(page: Page): Promise<Picture> {
    return Picture.read(page, (await page.locator("canvas").screenshot({ style: ".canvas ~ * { visibility: hidden }" })).toString("base64"));
  }

  static async read(page: Page, base64: string): Promise<Picture> {
    const { width, height, data } = await page.evaluate(async (base64) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (byte) => byte.charCodeAt(0))]));
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let binary = "";
      for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
      return { width: image.width, height: image.height, data: btoa(binary) };
    }, base64);
    return new Picture(width, height, Buffer.from(data, "base64"));
  }

  /** The mean of a small square. The place is a part of the width and of the height. */
  colour(x: number, y: number, side = 7): Colour {
    const sum: Colour = [0, 0, 0];
    const [left, top] = [Math.round(x * this.width - side / 2), Math.round(y * this.height - side / 2)];
    for (let row = top; row < top + side; row++) for (let column = left; column < left + side; column++) for (let k = 0; k < 3; k++) sum[k] += this.#data[(row * this.width + column) * 4 + k];
    return sum.map((value) => value / side ** 2) as Colour;
  }

  /** One point, with how solid it is as the last value. */
  point(column: number, row: number): number[] {
    const at = (row * this.width + column) * 4;
    return [...this.#data.subarray(at, at + 4)];
  }

  light(x: number, y: number, side?: number): number {
    return this.colour(x, y, side).reduce((sum, value) => sum + value, 0) / 3;
  }

  /** The rows of one column where the colour is as asked. */
  rows(x: number, is: (colour: Colour) => boolean): number[] {
    return Array.from({ length: this.height - 1 }, (_, row) => row).filter((row) => is(this.colour(x, (row + 0.5) / this.height, 1)));
  }

  /** The largest difference of one channel in one place. */
  difference(other: Picture): number {
    return this.#data.reduce((most, value, at) => Math.max(most, Math.abs(value - other.#data[at])), 0);
  }
}
