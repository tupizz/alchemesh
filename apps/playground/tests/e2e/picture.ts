/** What is on the screen, as numbers. */
import { inflateSync } from "node:zlib";
import type { Page } from "@playwright/test";

type Colour = [red: number, green: number, blue: number];

/** The one of the three that is closest to what they predict together, as a PNG asks. */
function closest(left: number, above: number, corner: number): number {
  const [a, b, c] = [Math.abs(above - corner), Math.abs(left - corner), Math.abs(left + above - 2 * corner)];
  return a <= b && a <= c ? left : b <= c ? above : corner;
}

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
    return Picture.read(await page.locator(".viewport canvas").screenshot({ style: ".canvas ~ * { visibility: hidden }" }));
  }

  /** The points of a PNG as the file has them, because a canvas would round the colour of what is half see-through. */
  static read(png: Buffer): Picture {
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    const size = { 2: 3, 6: 4 }[png[25]];
    if (png[24] !== 8 || !size || png[28] !== 0) throw new Error(`no reader for depth ${png[24]}, colours ${png[25]}, interlace ${png[28]}`);
    const parts: Buffer[] = [];
    for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) if (png.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
    const lines = inflateSync(Buffer.concat(parts));
    const long = width * size;
    const data = Buffer.alloc(width * height * 4, 255);
    let above = new Uint8Array(long);
    for (let row = 0; row < height; row++) {
      const filter = lines[row * (long + 1)];
      const line = lines.subarray(row * (long + 1) + 1, (row + 1) * (long + 1));
      for (let i = 0; i < long; i++) {
        const left = i < size ? 0 : line[i - size];
        if (filter === 1) line[i] += left;
        else if (filter === 2) line[i] += above[i];
        else if (filter === 3) line[i] += (left + above[i]) >> 1;
        else if (filter === 4) line[i] += closest(left, above[i], i < size ? 0 : above[i - size]);
      }
      for (let column = 0; column < width; column++) for (let k = 0; k < size; k++) data[(row * width + column) * 4 + k] = line[column * size + k];
      above = line;
    }
    return new Picture(width, height, data);
  }

  /** A picture of any kind that the browser knows, such as the ones that the model gets. */
  static async decode(page: Page, base64: string): Promise<Picture> {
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

  /** Every point that is as asked, over the whole picture. */
  find(is: (red: number, green: number, blue: number, alpha: number) => boolean): [column: number, row: number][] {
    const found: [number, number][] = [];
    const data = this.#data;
    for (let at = 0; at < data.length; at += 4) if (is(data[at], data[at + 1], data[at + 2], data[at + 3])) found.push([(at / 4) % this.width, Math.floor(at / 4 / this.width)]);
    return found;
  }

  /** Where another picture of the same size has another colour, by more than `least` of 255. */
  unlike(other: Picture, least = 24): [column: number, row: number][] {
    const data = this.#data;
    const found: [number, number][] = [];
    for (let at = 0; at < data.length; at += 4) if ([0, 1, 2].some((k) => Math.abs(data[at + k] - other.#data[at + k]) > least)) found.push([(at / 4) % this.width, Math.floor(at / 4 / this.width)]);
    return found;
  }

  /** How solid the least solid point of a small square is. */
  alpha(x: number, y: number, side: number): number {
    const [left, top] = [Math.round(x * this.width - side / 2), Math.round(y * this.height - side / 2)];
    let least = 255;
    for (let row = top; row < top + side; row++) for (let column = left; column < left + side; column++) least = Math.min(least, this.#data[(row * this.width + column) * 4 + 3]);
    return least;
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

  /** The largest difference between the means of the same small square, for what an eye sees and not the points along an outline. */
  apart(other: Picture, side: number): number {
    let largest = 0;
    for (let row = 0; row + side <= this.height; row += side) {
      for (let column = 0; column + side <= this.width; column += side) {
        const sums = [0, 0, 0];
        for (let y = row; y < row + side; y++) for (let x = column; x < column + side; x++) for (let k = 0; k < 3; k++) sums[k] += this.#data[(y * this.width + x) * 4 + k] - other.#data[(y * this.width + x) * 4 + k];
        largest = Math.max(largest, ...sums.map((sum) => Math.abs(sum) / side ** 2));
      }
    }
    return largest;
  }

  /**
   * As `apart`, but an outline can lie up to one point away. How solid a point of an outline is goes in steps, so a camera
   * that is a hundredth of a point away can change a whole row of them.
   */
  moved(other: Picture, side: number): number {
    const beyond = Picture.#blank(this);
    for (let row = 0; row < this.height; row++) {
      for (let column = 0; column < this.width; column++) {
        for (let k = 0; k < 3; k++) {
          let [least, most] = [255, 0];
          for (let y = Math.max(0, row - 1); y <= Math.min(this.height - 1, row + 1); y++) {
            for (let x = Math.max(0, column - 1); x <= Math.min(this.width - 1, column + 1); x++) {
              const value = other.#data[(y * this.width + x) * 4 + k];
              least = Math.min(least, value);
              most = Math.max(most, value);
            }
          }
          const at = (row * this.width + column) * 4 + k;
          beyond.#data[at] = Math.max(0, least - this.#data[at], this.#data[at] - most);
        }
      }
    }
    return beyond.apart(Picture.#blank(this), side);
  }

  static #blank({ width, height }: Picture): Picture {
    return new Picture(width, height, Buffer.alloc(width * height * 4));
  }
}
