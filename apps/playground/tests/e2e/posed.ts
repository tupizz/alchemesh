/** Someone in a scene with the handles on, as the pixels of the front view show them. */
import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, type Playground } from "./playground.ts";

export type Pixel = [column: number, row: number];

const isHandle = (r: number, g: number, b: number) => r > 220 && b > 160 && r - g > 45;
const isSkin = (r: number, g: number, b: number) => g > 60 && r < g / 2 && b < g / 2;
const isBar = (r: number, g: number, b: number) => b > 60 && r < b / 2 && g < b * 0.7;

/** Someone with green hands before a blue bar, which says how large a metre is. */
export const scene = (unit: string, words: string, metre = 1) => `units("${unit}")
bar = box(${3 * metre}, ${0.1 * metre}, ${0.1 * metre}, z0=0, at=(0, ${metre}, 0)) | mat("blue", color=(0, 0, 1))
ana = person(skin=(0, 1, 0)${words})
`;

export const text = (playground: Playground) => playground.script.evaluate((element) => [...element.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n"));
export const pointOf = async (playground: Playground, limb: string): Promise<number[] | undefined> => new RegExp(`${limb}=\\(([^)]*)\\)`).exec(await text(playground))?.[1].split(",").map(Number);

/** The front view of a scene, with the handles of the one person in it. */
export class Posed {
  readonly #page: Page;
  readonly #canvas: { x: number; y: number };
  /** How many pixels a metre has, and where the middle of the scene is on the floor. */
  readonly #metre: number;
  readonly #middle: Pixel;

  private constructor(page: Page, canvas: { x: number; y: number }, picture: Picture) {
    const bar = picture.find(isBar);
    const columns = bar.map(([column]) => column);
    const [left, right] = [Math.min(...columns), Math.max(...columns) + 1];
    this.#page = page;
    this.#canvas = canvas;
    this.#metre = (right - left) / 3;
    this.#middle = [(left + right) / 2, Math.max(...bar.map(([, row]) => row)) + 1];
  }

  /** `size` is the one of the window from then on. A small window has the script and the parts behind tabs. */
  static async open(playground: Playground, page: Page, script: string, size?: { width: number; height: number }): Promise<Posed> {
    await playground.work(script, "ana");
    await page.getByRole("radio", { name: "Pose" }).click();
    if (size) await page.setViewportSize(size);
    await playground.fit("1");
    return new Posed(page, (await page.locator("canvas").boundingBox())!, await Picture.take(page));
  }

  /** The middle of each handle, from the top. */
  async handles(): Promise<Pixel[]> {
    const groups: Pixel[][] = [];
    for (const pixel of (await Picture.take(this.#page)).find(isHandle)) {
      const near = groups.find(([first]) => Math.hypot(first[0] - pixel[0], first[1] - pixel[1]) < 24);
      if (near) near.push(pixel);
      else groups.push([pixel]);
    }
    return groups.filter(({ length }) => length > 20).map((group) => [0, 1].map((k) => group.reduce((sum, pixel) => sum + pixel[k], 0) / group.length) as Pixel);
  }

  async point([column, row]: Pixel): Promise<void> {
    await this.#page.mouse.move(this.#canvas.x + column, this.#canvas.y + row);
  }

  /** The handle with this name, as the label beside it says. */
  async handle(name: string): Promise<Pixel> {
    await expect.poll(async () => (await this.handles()).length).toBe(6);
    for (const at of await this.handles()) {
      await this.point(at);
      if ((await this.#page.locator(".tag:visible").allTextContents())[0] === name) return at;
    }
    throw new Error(`no handle says ${name}`);
  }

  /** So many metres to the right and up. */
  beside([column, row]: Pixel, right: number, up: number): Pixel {
    return [column + right * this.#metre, row - up * this.#metre];
  }

  /** The place in the scene, in metres to the right and up. */
  place([column, row]: Pixel): [x: number, z: number] {
    return [(column - this.#middle[0]) / this.#metre, (this.#middle[1] - row) / this.#metre];
  }

  /** How much of a hand is there. */
  async skinAt([column, row]: Pixel): Promise<number> {
    return (await Picture.take(this.#page)).find(isSkin).filter(([x, y]) => Math.hypot(x - column, y - row) < 24).length;
  }

  /** The view without what changes near a handle, which is lit under the pointer. */
  async unlike(one: Picture, other: Picture): Promise<Pixel[]> {
    const handles = await this.handles();
    return one.unlike(other).filter(([column, row]) => handles.every(([x, y]) => Math.hypot(x - column, y - row) > 16));
  }

  async hasHandleAt([column, row]: Pixel): Promise<boolean> {
    return (await this.handles()).some(([x, y]) => Math.hypot(x - column, y - row) < 5);
  }
}

/** What the page asks its engine for from now on. */
export async function questions(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const kinds: string[] = [];
    Object.assign(window, { kinds });
    const { postMessage } = Worker.prototype;
    Worker.prototype.postMessage = function (this: Worker, ...given: unknown[]) {
      const { kind } = (given[0] as { request?: { kind: string } }).request ?? {};
      if (kind) kinds.push(kind);
      return postMessage.apply(this, given as [unknown]);
    };
  });
  return () => page.evaluate(() => (window as unknown as { kinds: string[] }).kinds.splice(0));
}
