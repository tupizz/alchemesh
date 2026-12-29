/** The panel with the keys of a script, for the tests of both of its editors. */
import type { Page } from "@playwright/test";
import type { Place } from "./arm.ts";
import { expect, type Playground } from "./playground.ts";

/** A red crate goes from 1 to 9 in two seconds, and waits there for two more. */
export const KEYS = "[(0, 1), (2, 9), (4, 9)]";
export const scene = (keys = KEYS, more = "") => `units("m")
go = animate(keys=${keys})  # to the right
floor = box(10, 2, 0.2, at=(5, 0, -0.1)) | color(0.9, 0.7, 0)
crate = box(1, 1, 1, at=(0, 0, 0.5)) | color(0.9, 0, 0) | move(go, 0, 0)
${more}`;
export const at = (x: number, z = 0.5): Place => [x, z];
/** The rows of that script. */
export const [SUMMARY, CRATE, CHANNEL] = [0, 1, 2];

/** The sheet, in the words of the person who uses it. */
export class Sheet {
  readonly #page: Page;
  readonly #playground: Playground;
  readonly end: number;
  private constructor(playground: Playground, page: Page, end: number) {
    [this.#playground, this.#page, this.end] = [playground, page, end];
  }

  static async open(playground: Playground, page: Page, { second = 1, end = 120 } = {}): Promise<Sheet> {
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await page.getByRole("slider", { name: "Time" }).fill(String(second));
    await page.getByRole("button", { name: "Dope Sheet" }).click();
    const sheet = new Sheet(playground, page, end);
    await expect(sheet.region).toBeVisible();
    return sheet;
  }

  /** The two editors are one panel, which has the name of the open one. */
  get region() {
    return this.#page.getByRole("region", { name: /^(Dope Sheet|Graph Editor)$/ });
  }
  get frame() {
    return this.region.getByRole("textbox", { name: /^Frame/ });
  }
  row(name: string) {
    return this.region.getByRole("listitem").getByRole("button", { name, exact: true }).last();
  }
  get words() {
    return this.#page.getByRole("region", { name: "3D view" }).locator(".stats");
  }

  /** Where a frame of a row is on the page, while the sheet shows all of the motion. */
  async place(row: number, frame: number): Promise<[number, number]> {
    const { x, y, width } = (await this.region.locator("canvas").boundingBox())!;
    return [x + 18 + (frame * (width - 36)) / this.end, y + 24 + row * 20 + 10];
  }
  async point(row: number, frame: number): Promise<void> {
    await this.#page.mouse.move(...(await this.place(row, frame)), { steps: 4 });
  }
  async click(row: number, frame: number): Promise<void> {
    await this.point(row, frame);
    await this.#page.mouse.down();
    await this.#page.mouse.up();
  }
  async drag(row: number, from: number, to: number): Promise<void> {
    await this.point(row, from);
    await this.#page.mouse.down();
    await this.point(row, to);
  }
  expectKeys(keys: string) {
    return expect(this.#playground.script).toContainText(`go = animate(keys=${keys})  # to the right`);
  }
}

/** The panel with the curves, which fills its height with the values from `low` to `high`. */
export class Graph {
  readonly sheet: Sheet;
  readonly #page: Page;
  readonly #low: number;
  readonly #high: number;
  private constructor(sheet: Sheet, page: Page, low: number, high: number) {
    [this.sheet, this.#page, this.#low, this.#high] = [sheet, page, low, high];
  }

  static async open(playground: Playground, page: Page, { low = 1, high = 9, ...given }: { low?: number; high?: number; second?: number; end?: number } = {}): Promise<Graph> {
    return Graph.of(await Sheet.open(playground, page, given), page, low, high);
  }

  /** The curves of a sheet that is open. */
  static async of(sheet: Sheet, page: Page, low = 1, high = 9): Promise<Graph> {
    await sheet.region.getByRole("radio", { name: "Graph Editor" }).click();
    await expect(page.getByRole("region", { name: "Graph Editor" })).toBeVisible();
    return new Graph(sheet, page, low, high);
  }

  async place(frame: number, value: number): Promise<[number, number]> {
    const { x, y, width, height } = (await this.sheet.region.locator("canvas").boundingBox())!;
    const [top, tall] = [24 + 18, height - 24 - 36];
    return [x + 18 + (frame * (width - 36)) / this.sheet.end, y + top + ((this.#high - value) / (this.#high - this.#low)) * tall];
  }
  async point(frame: number, value: number): Promise<void> {
    await this.#page.mouse.move(...(await this.place(frame, value)), { steps: 4 });
  }
  async take(frame: number, value: number): Promise<void> {
    await this.point(frame, value);
    await this.#page.mouse.down();
  }

  /** Whether a curve of that colour goes through a place, up to one pixel beside it. */
  async passes(frame: number, value: number, isColor: (r: number, g: number, b: number) => boolean): Promise<boolean> {
    const [x, y] = await this.place(frame, value);
    const points = await this.sheet.region.locator("canvas").evaluate((canvas: HTMLCanvasElement, [x, y]) => {
      const { left, top } = canvas.getBoundingClientRect();
      const ratio = canvas.width / canvas.clientWidth;
      return [...canvas.getContext("2d")!.getImageData(Math.round((x - left - 1.5) * ratio), Math.round((y - top - 1.5) * ratio), Math.ceil(3 * ratio), Math.ceil(3 * ratio)).data];
    }, [x, y]);
    return points.some((_, i) => i % 4 === 0 && isColor(points[i], points[i + 1], points[i + 2]));
  }
}
