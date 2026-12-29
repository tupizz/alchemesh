import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, type Playground } from "./playground.ts";

export type Place = [x: number, z: number];

/** An upper arm of 3 and a forearm of 4, seen from the front. The floor is the ruler: it goes from 0 to 10, 0.2 thick, with its top at 0. */
export const arm = (target = "(3, 0, 6)", { tall = 10, more = "" } = {}) => `units("m")
tall = ${tall}
floor = box(10, 2, 0.2, at=(5, 0, -0.1)) | color(0.9, 0.7, 0)
upper = box(0.5, 0.5, 3, at=(0, 0, tall - 1.5)) | color(0, 0.1, 0.9)
fore = box(0.5, 0.5, 4, at=(0, 0, tall - 5)) | color(0, 0.6, 0.1)
joint("shoulder", "upper", at=(0, 0, tall))
joint("elbow", "fore", at=(0, 0, tall - 3))
reach("elbow", ${target}, from="shoulder", tip=(0, 0, tall - 7), bend=(-1, 0, 0)${more})
`;

/** The same arm, and a red crate that is always 2 to the right of its hand. */
export const armWithCrate = (steps = "") => `goal = (3, 0, 6)
crate = box(1, 1, 1, at=(goal[0] + 2, goal[1], goal[2]))${steps} | color(0.9, 0, 0)
${arm("goal")}`;
export const WITH_CRATE = ["crate", "floor", "fore", "upper"];

/** The middle of the forearm for the first target, and for (5, 10), from the two triangles that the bones make. */
export const FORE_BEFORE: Place = [1.08, 6.56];
export const FORE_AFTER: Place = [3.4, 8.8];
export const UPPER_AFTER: Place = [0.9, 8.8];

const isFloor = (r: number, g: number, b: number) => r > 110 && g > 80 && b < g / 2;
export const isUpper = (r: number, g: number, b: number) => b > 70 && r < b / 2 && g < b * 0.7;
export const isFore = (r: number, g: number, b: number) => g > 50 && r < g * 0.6 && b < g * 0.75;
export const isCrate = (r: number, g: number, b: number) => r > 80 && g < r / 3 && b < r / 3;
/** It gets lighter under the pointer. */
const isHandle = (r: number, g: number, b: number) => r > 220 && b > 160 && r - g > 45;

/** Where places of the scene are in the view. */
export class Front {
  readonly #page: Page;
  readonly #canvas: { x: number; y: number };
  readonly #left: number;
  readonly #top: number;
  readonly #scale: number;

  private constructor(page: Page, canvas: { x: number; y: number }, picture: Picture) {
    const floor = picture.find(isFloor);
    const columns = floor.map(([column]) => column);
    this.#page = page;
    this.#canvas = canvas;
    this.#left = Math.min(...columns);
    this.#top = Math.min(...floor.map(([, row]) => row));
    this.#scale = (Math.max(...columns) + 1 - this.#left) / 10;
  }

  static async open(playground: Playground, page: Page, script: string, parts?: string[]): Promise<Front> {
    await playground.replaceScript(script);
    return Front.see(playground, page, parts);
  }

  /** The scene is already there, or on its way. */
  static async see(playground: Playground, page: Page, parts = ["floor", "fore", "upper"]): Promise<Front> {
    await expect(playground.partNames).toHaveText(parts);
    const { x, y, height } = await playground.middle();
    // Beside the bar with the time.
    await page.mouse.click(x - height * 0.38, y + height * 0.48);
    // While the camera is still on its way, a part can be there, and its handles would cover it.
    await page.keyboard.press("Escape");
    await playground.fit("1");
    return new Front(page, (await page.locator(".viewport canvas").boundingBox())!, await Picture.take(page));
  }

  #pixel([x, z]: Place): [column: number, row: number] {
    return [this.#left + x * this.#scale, this.#top - z * this.#scale];
  }

  async point(place: Place): Promise<void> {
    const [column, row] = this.#pixel(place);
    await this.#page.mouse.move(this.#canvas.x + column, this.#canvas.y + row);
  }

  async is(place: Place, colour: typeof isFore): Promise<boolean> {
    const picture = await Picture.take(this.#page);
    const [column, row] = this.#pixel(place);
    return colour(...picture.colour((column + 0.5) / picture.width, (row + 0.5) / picture.height, 3));
  }

  /** The middle of the handle, in the scene. `null` when there is none. */
  async handle(): Promise<Place | null> {
    const found = (await Picture.take(this.#page)).find(isHandle);
    if (found.length < 20) return null;
    const [column, row] = [0, 1].map((k) => found.reduce((sum, pixel) => sum + pixel[k], 0) / found.length);
    return [(column - this.#left) / this.#scale, (this.#top - row) / this.#scale];
  }

  async handleIsAt([x, z]: Place): Promise<void> {
    await expect.poll(async () => {
      const at = await this.handle();
      return at && Math.hypot(at[0] - x, at[1] - z) < 0.15;
    }).toBe(true);
  }
}
