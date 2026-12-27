import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, type Playground, test } from "./playground.ts";

type Place = [x: number, z: number];

/** An upper arm of 3 and a forearm of 4, seen from the front. The floor is the ruler: it goes from 0 to 10, 0.2 thick, with its top at 0. */
const arm = (target = "(3, 0, 6)", { tall = 10, more = "" } = {}) => `units("m")
tall = ${tall}
floor = box(10, 2, 0.2, at=(5, 0, -0.1)) | color(0.9, 0.7, 0)
upper = box(0.5, 0.5, 3, at=(0, 0, tall - 1.5)) | color(0, 0.1, 0.9)
fore = box(0.5, 0.5, 4, at=(0, 0, tall - 5)) | color(0, 0.6, 0.1)
joint("shoulder", "upper", at=(0, 0, tall))
joint("elbow", "fore", at=(0, 0, tall - 3))
reach("elbow", ${target}, from="shoulder", tip=(0, 0, tall - 7), bend=(-1, 0, 0)${more})
`;

/** The middle of the forearm for the first target, and for (5, 10), from the two triangles that the bones make. */
const FORE_BEFORE: Place = [1.08, 6.56];
const FORE_AFTER: Place = [3.4, 8.8];
const UPPER_AFTER: Place = [0.9, 8.8];

const isFloor = (r: number, g: number, b: number) => r > 110 && g > 80 && b < g / 2;
const isUpper = (r: number, g: number, b: number) => b > 70 && r < b / 2 && g < b * 0.7;
const isFore = (r: number, g: number, b: number) => g > 50 && r < g * 0.6 && b < g * 0.75;
/** It gets lighter under the pointer. */
const isHandle = (r: number, g: number, b: number) => r > 220 && b > 160 && r - g > 45;

/** Where places of the scene are in the view. */
class Front {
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

  static async open(playground: Playground, page: Page, script: string): Promise<Front> {
    await playground.replaceScript(script);
    await expect(playground.partNames).toHaveText(["floor", "fore", "upper"]);
    await page.keyboard.press("Escape");
    const { x, y, height } = await playground.middle();
    await page.mouse.click(x, y + height * 0.48);
    await playground.fit("1");
    const front = new Front(page, (await page.locator("canvas").boundingBox())!, await Picture.take(page));
    return front;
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

const text = (playground: Playground) => playground.script.evaluate((element) => [...element.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n"));

/** The target that the script has now. */
async function targetOf(playground: Playground): Promise<number[]> {
  const [, inside] = /reach\("elbow", \(([^)]*)\)/.exec(await text(playground))!;
  return inside.split(",").map(Number);
}
async function expectTarget(playground: Playground, [x, z]: Place): Promise<void> {
  await expect.poll(async () => {
    const [a, b, c] = await targetOf(playground);
    return Math.hypot(a - x, c - z) < 0.1 && b === 0;
  }).toBe(true);
}

const undo = (page: Page) => page.getByRole("button", { name: "Undo" }).click();
const gesture = (page: Page) => page.getByRole("status").filter({ hasText: "Move elbow" });

test("a drag of the target bends the arm at once, and the script changes once, when the hand lets go", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm());
  await front.handleIsAt([3, 6]);
  expect(await front.is(FORE_BEFORE, isFore)).toBe(true);
  const before = await text(playground);

  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([4, 8]);
  await front.point([5, 10]);
  await expect(gesture(page)).toBeVisible();
  await expect.poll(() => front.is(FORE_AFTER, isFore)).toBe(true);
  expect(await front.is(UPPER_AFTER, isUpper)).toBe(true);
  expect(await front.is(FORE_BEFORE, isFore)).toBe(false);
  expect(await text(playground)).toBe(before);

  await page.mouse.up();
  await expectTarget(playground, [5, 10]);
  const after = await text(playground);
  await front.handleIsAt([5, 10]);
  expect(await front.is(FORE_AFTER, isFore)).toBe(true);

  await undo(page);
  await expect.poll(() => text(playground)).toBe(before);
  await front.handleIsAt([3, 6]);
  await expect.poll(() => front.is(FORE_BEFORE, isFore)).toBe(true);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(() => text(playground)).toBe(after);
  await expect.poll(() => front.is(FORE_AFTER, isFore)).toBe(true);
});

test("a target that is too far leaves the arm where it was last, and the page says so", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm());
  await front.handleIsAt([3, 6]);
  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([5, 10]);
  await front.point([9.5, 10]);
  await expect(gesture(page)).toContainText("out of reach");
  await expect.poll(() => front.is(FORE_AFTER, isFore)).toBe(true);
  await front.handleIsAt([5, 10]);

  await page.mouse.up();
  await expectTarget(playground, [5, 10]);
  await expect(gesture(page)).toBeHidden();
});

test("a drag that never was in reach changes nothing, and keeps what can be done again", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm());
  await front.handleIsAt([3, 6]);
  const before = await text(playground);
  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([5, 10]);
  await page.mouse.up();
  await expectTarget(playground, [5, 10]);
  await undo(page);
  await front.handleIsAt([3, 6]);

  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([9.5, 1]);
  await expect(gesture(page)).toContainText("out of reach");
  await page.mouse.up();
  await expect(gesture(page)).toBeHidden();
  expect(await text(playground)).toBe(before);
  await expect(page.getByRole("button", { name: "Redo" })).toBeEnabled();
});

test("Escape puts the arm back", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm());
  await front.handleIsAt([3, 6]);
  const before = await text(playground);
  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([5, 10]);
  await expect.poll(() => front.is(FORE_AFTER, isFore)).toBe(true);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => front.is(FORE_BEFORE, isFore)).toBe(true);
  await front.handleIsAt([3, 6]);
  expect(await text(playground)).toBe(before);
});

test("two drags one right after the other are two steps, and none is lost", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm());
  await front.handleIsAt([3, 6]);
  for (const [from, to] of [[[3, 6], [5, 10]], [[5, 10], [4, 5]]] as [Place, Place][]) {
    await front.point(from);
    await page.mouse.down();
    await front.point(to);
    await page.mouse.up();
  }
  await expectTarget(playground, [4, 5]);
  await undo(page);
  await expectTarget(playground, [5, 10]);
  await undo(page);
  await expectTarget(playground, [3, 6]);
});

test("the hand stays on its target when the shoulder moves", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm("(3, 0, 6)", { tall: 2 }));
  // A shoulder at 2 under a target at 6 puts the elbow at (3, 2), so the forearm stands.
  await front.handleIsAt([3, 6]);
  expect(await front.is([3, 4], isFore)).toBe(true);
  expect(await front.is([1.5, 2], isUpper)).toBe(true);
});

test("a locked target has no handle", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm("(3, 0, 6)", { more: ", lock=true" }));
  expect(await front.is(FORE_BEFORE, isFore)).toBe(true);
  await page.waitForTimeout(1000);
  expect(await front.handle()).toBeNull();
});

test("the handle comes when its file was lost once", async ({ playground, page }) => {
  let asked = 0;
  await page.route(/rig[^/]*\.wasm/, (route) => (++asked === 1 ? route.abort("timedout") : route.continue()));
  const front = await Front.open(playground, page, arm());
  await front.handleIsAt([3, 6]);
  expect(asked).toBe(2);
});
