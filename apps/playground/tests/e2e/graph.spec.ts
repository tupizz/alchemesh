/** The curves of the keys: they have the values of the engine, and a hand changes a value there. */
import type { Page } from "@playwright/test";
import { Front, isCrate } from "./arm.ts";
import { expect, type Playground, test } from "./playground.ts";
import { at, KEYS, scene, Sheet } from "./sheet.ts";

/** The panel with the curves, which fills its height with the values from `low` to `high`. */
class Graph {
  readonly sheet: Sheet;
  readonly #page: Page;
  readonly #low: number;
  readonly #high: number;
  private constructor(sheet: Sheet, page: Page, low: number, high: number) {
    [this.sheet, this.#page, this.#low, this.#high] = [sheet, page, low, high];
  }

  static async open(playground: Playground, page: Page, { low = 1, high = 9, ...given }: { low?: number; high?: number; second?: number; end?: number } = {}): Promise<Graph> {
    const sheet = await Sheet.open(playground, page, given);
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
const isX = (r: number, g: number, b: number) => r > 180 && g < 90 && b < 120;

/** Where a crate of `scene` is at the second of now is the value of its curve. */
test("a key goes up and later in one pull, the part follows, and it is one step", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const graph = await Graph.open(playground, page);
  const front = await Front.see(playground, page, ["crate", "floor"]);
  await expect.poll(() => front.is(at(5), isCrate)).toBe(true);
  await graph.take(60, 9);
  await graph.point(60, 5);
  await expect(graph.sheet.words).toHaveText(/^(3\.9|4|4\.1)\d* lower$/);
  // Half of the way from 1 to 5.
  await expect.poll(() => front.is(at(3), isCrate)).toBe(true);
  expect(await front.is(at(5), isCrate)).toBe(false);
  await graph.point(90, 5);
  await expect(graph.sheet.words).toHaveText(/^30 frames later, /);
  await page.mouse.up();
  await expect(playground.script).toContainText(/go = animate\(keys=\[\(0, 1\), \(3, (4\.9|5|5\.1)\d*\), \(4, 9\)\]\) {2}# to the right/);
  await page.keyboard.press("ControlOrMeta+z");
  await graph.sheet.expectKeys(KEYS);
  await expect.poll(() => front.is(at(5), isCrate)).toBe(true);
});

test("the curve has the values of the engine for each way to go there", async ({ playground, page }) => {
  // From 1 to 9 in 60 frames: how much of it is there after 15 and after 45.
  const ways = { linear: [0.25, 0.75], in: [0.0625, 0.5625], out: [0.4375, 0.9375], in_out: [0.15625, 0.84375], hold: [0, 0] };
  await playground.replaceScript(scene("[(0, 1), (2, 9)]"));
  const graph = await Graph.open(playground, page, { second: 0, end: 60 });
  for (const [ease, parts] of Object.entries(ways)) {
    await playground.replaceScript(scene(`[(0, 1), (2, 9)], ease="${ease}"`));
    for (const [i, frame] of [15, 45].entries()) {
      await expect.poll(() => graph.passes(frame, 1 + 8 * parts[i], isX), `${ease} at frame ${frame}`).toBe(true);
      expect(await graph.passes(frame, 1 + 8 * (parts[i] === 0.25 || parts[i] === 0.75 ? 0.5 : 1 - parts[i]), isX), `${ease} at frame ${frame}, elsewhere`).toBe(false);
    }
  }
});

test("X and Y keep a key to one way, and Escape takes everything back", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const graph = await Graph.open(playground, page);
  await graph.take(60, 9);
  await page.mouse.up();
  await page.keyboard.press("g");
  await graph.point(90, 5);
  await page.keyboard.press("y");
  await expect(graph.sheet.words).toHaveText(/^(3\.9|4|4\.1)\d* lower$/);
  await page.keyboard.press("x");
  await expect(graph.sheet.words).toHaveText("30 frames later");
  await page.keyboard.press("x");
  await expect(graph.sheet.words).toHaveText(/^30 frames later, .* lower$/);
  await page.keyboard.press("Escape");
  await graph.sheet.expectKeys(KEYS);
  await expect(playground.partNames).toHaveText(["crate", "floor"]);
});

test("a value from a name stays, and the page says which name", async ({ playground, page }) => {
  await playground.replaceScript(scene("[(0, 1), (2, far), (4, 9)]").replace("go =", "far = 9\ngo ="));
  const graph = await Graph.open(playground, page);
  await graph.take(60, 9);
  await graph.point(75, 5);
  await expect(graph.sheet.words).toHaveText("15 frames later, “far” stays");
  await page.mouse.up();
  await graph.sheet.expectKeys("[(0, 1), (2.5, far), (4, 9)]");
});

test("the keyboard alone moves a key up, and hears its new value", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const { sheet } = await Graph.open(playground, page);
  await sheet.row("X Location").focus();
  await page.keyboard.press("ArrowRight");
  await expect(sheet.region.getByRole("option", { name: "Frame 0, 1.00" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  const key = sheet.region.getByRole("option", { name: "Frame 60, 9.00" });
  await expect(key).toBeFocused();
  // The ring is where the key is drawn.
  const ring = (await key.boundingBox())!;
  const canvas = (await sheet.region.locator("canvas").boundingBox())!;
  expect(Math.abs(ring.y + ring.height / 2 - (canvas.y + 24 + 18))).toBeLessThan(1.5);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("ArrowRight");
  const words = await sheet.words.innerText();
  const down = Number(/later, ([\d.]+) lower/.exec(words)![1]);
  await page.keyboard.press("Enter");
  await expect(sheet.region.getByRole("option", { name: `Frame 61, ${(9 - down).toFixed(2)}` })).toBeFocused();
  await expect(playground.script).toContainText(`(2.03333, ${Number((9 - down).toFixed(6))})`);
});

test("of the camera only the number of the curve in the hand changes", async ({ playground, page }) => {
  await playground.replaceScript(scene("[(0, 1), (4, 1)]", "eye = animate(keys=[(0, (0, -30, 4)), (2, (10, -30, 4)), (4, (0, -30, 4))])\ncamera(eye=eye, target=(5, 0, 0))\n"));
  const graph = await Graph.open(playground, page, { low: -30, high: 10 });
  await graph.take(60, 4);
  await graph.point(60, -6);
  await expect(graph.sheet.words).toHaveText(/lower$/);
  await page.mouse.up();
  await expect(playground.script).toContainText(/eye = animate\(keys=\[\(0, \(0, -30, 4\)\), \(2, \(10, -30, -\d[\d.]*\)\), \(4, \(0, -30, 4\)\)\]\)/);
});

test("the other editor with a key in the hand leaves it where it was", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const graph = await Graph.open(playground, page);
  await graph.take(60, 9);
  await page.mouse.up();
  await page.keyboard.press("g");
  await graph.point(60, 5);
  await expect(graph.sheet.words).toHaveText(/lower$/);
  await graph.sheet.region.getByRole("radio", { name: "Dope Sheet" }).evaluate((button: HTMLElement) => button.click());
  await graph.sheet.expectKeys(KEYS);
  await expect(graph.sheet.words).not.toHaveText(/lower/);
  // The choice is the same in both.
  await expect(graph.sheet.region.getByRole("listbox").getByRole("option", { selected: true })).toHaveCount(1);
});

test("a chosen key goes to the next one in another way, and only its word is new", async ({ playground, page }) => {
  await playground.replaceScript(scene("[(0, 1), (2, 9), (4, 1)]"));
  const graph = await Graph.open(playground, page);
  const way = graph.sheet.region.getByRole("combobox", { name: "Interpolation" });
  await expect(way).toBeDisabled();
  await graph.take(60, 9);
  await page.mouse.up();
  await expect(way).toHaveValue("linear");
  const front = await Front.see(playground, page, ["crate", "floor"]);
  await way.selectOption("Constant");
  await graph.sheet.expectKeys('[(0, 1), (2, 9, "hold"), (4, 1)]');
  // It stays at 9 until the next key, and what comes before goes on as it was.
  await expect.poll(() => graph.passes(90, 9, isX)).toBe(true);
  expect(await graph.passes(90, 5, isX)).toBe(false);
  expect(await graph.passes(30, 5, isX)).toBe(true);
  await graph.sheet.frame.fill("105");
  await page.keyboard.press("Enter");
  await expect.poll(() => front.is(at(9), isCrate)).toBe(true);
  await way.selectOption("Linear");
  await graph.sheet.expectKeys("[(0, 1), (2, 9), (4, 1)]");
  await page.keyboard.press("ControlOrMeta+z");
  await graph.sheet.expectKeys('[(0, 1), (2, 9, "hold"), (4, 1)]');
});

test("the keyboard alone gives a key another way, and stays on the key", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const { sheet } = await Graph.open(playground, page);
  await sheet.row("X Location").focus();
  await page.keyboard.press("ArrowRight");
  const key = sheet.region.getByRole("option", { name: "Frame 0, 1.00" });
  await expect(key).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("t");
  const way = sheet.region.getByRole("combobox", { name: "Interpolation" });
  await expect(way).toBeFocused();
  await way.selectOption("Constant");
  await sheet.expectKeys('[(0, 1, "hold"), (2, 9), (4, 9)]');
  await expect(key).toBeFocused();
});

test("keys with other ways say so, and one choice for all of them is one word", async ({ playground, page }) => {
  await playground.replaceScript(scene('[(0, 1, "in"), (2, 9), (4, 1)]'));
  const graph = await Graph.open(playground, page);
  await graph.point(100, 9);
  await page.keyboard.press("a");
  const way = graph.sheet.region.getByRole("combobox", { name: "Interpolation" });
  await expect(way.locator("option:checked")).toHaveText("Mixed");
  await way.selectOption("Bezier");
  await expect(playground.script).toContainText('go = animate(keys=[(0, 1), (2, 9), (4, 1)], ease="in_out")  # to the right');
  await expect(way).toHaveValue("in_out");
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true });
  test("a finger moves a key up", async ({ playground, page }) => {
    await page.setViewportSize({ width: 390, height: 760 });
    await page.getByRole("tab", { name: "Script", exact: true }).tap();
    await playground.replaceScript(scene());
    const graph = await Graph.open(playground, page);
    const [x, y] = await graph.place(60, 9);
    const [, low] = await graph.place(60, 5);
    const fingers = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", to?: number) => fingers.send("Input.dispatchTouchEvent", { type, touchPoints: to === undefined ? [] : [{ x, y: to }] });
    await touch("touchStart", y);
    for (const part of [0.3, 0.7, 1]) await touch("touchMove", y + (low - y) * part);
    await expect(graph.sheet.words).toHaveText(/lower$/);
    await touch("touchEnd");
    await expect(playground.script).toContainText(/go = animate\(keys=\[\(0, 1\), \(2, (4\.\d+|5|5\.\d+)\), \(4, 9\)\]\)/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});
