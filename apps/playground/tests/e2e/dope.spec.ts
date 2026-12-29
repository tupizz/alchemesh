/** The sheet with the keys: what a hand does there, the script and the scene say too. */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { Front, isCrate, type Place } from "./arm.ts";
import { expect, type Playground, test } from "./playground.ts";

/** A red crate goes from 1 to 9 in two seconds, and waits there for two more. */
const KEYS = "[(0, 1), (2, 9), (4, 9)]";
const scene = (keys = KEYS, more = "") => `units("m")
go = animate(keys=${keys})  # to the right
floor = box(10, 2, 0.2, at=(5, 0, -0.1)) | color(0.9, 0.7, 0)
crate = box(1, 1, 1, at=(0, 0, 0.5)) | color(0.9, 0, 0) | move(go, 0, 0)
${more}`;
const at = (x: number, z = 0.5): Place => [x, z];
/** The rows of that script. */
const [SUMMARY, CRATE, CHANNEL] = [0, 1, 2];

/** The sheet, in the words of the person who uses it. */
class Sheet {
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

  get region() {
    return this.#page.getByRole("region", { name: "Dope Sheet" });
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

test("a key in the hand moves the part at once, and letting go writes one step", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  const front = await Front.see(playground, page, ["crate", "floor"]);
  await expect.poll(() => front.is(at(5), isCrate)).toBe(true);

  await sheet.drag(CHANNEL, 60, 90);
  await expect(sheet.words).toHaveText("30 frames later");
  // A third of the way, and the pointer still has the key.
  await expect.poll(() => front.is(at(3.67), isCrate)).toBe(true);
  expect(await front.is(at(5), isCrate)).toBe(false);
  await page.mouse.up();
  await sheet.expectKeys("[(0, 1), (3, 9), (4, 9)]");
  await expect.poll(() => front.is(at(3.67), isCrate)).toBe(true);
  // The motion is the new one everywhere, and not only where the hand looked at it.
  await sheet.frame.fill("75");
  await sheet.frame.press("Enter");
  await expect.poll(() => front.is(at(7.67), isCrate)).toBe(true);

  await page.keyboard.press("ControlOrMeta+z");
  await sheet.expectKeys(KEYS);
  await expect.poll(() => front.is(at(9), isCrate)).toBe(true);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await sheet.expectKeys("[(0, 1), (3, 9), (4, 9)]");
});

test("a hand that is taken back leaves the script, the scene and the steps as they were", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  const front = await Front.see(playground, page, ["crate", "floor"]);
  await sheet.click(CHANNEL, 60);
  await page.keyboard.press("g");
  await sheet.point(CHANNEL, 90);
  await expect.poll(() => front.is(at(3.67), isCrate)).toBe(true);
  await page.keyboard.press("Escape");
  await sheet.expectKeys(KEYS);
  await expect.poll(() => front.is(at(5), isCrate)).toBe(true);

  await page.keyboard.press("g");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect(sheet.words).toHaveText("3 frames later");
  await page.keyboard.press("ControlOrMeta+z");
  await sheet.expectKeys(KEYS);
  // The step before is the script itself.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(playground.script).not.toContainText("go = animate");
});

test("G and X are for what the pointer is over", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  await playground.parts.getByRole("button", { name: "crate", exact: true }).click();
  await sheet.click(CHANNEL, 60);
  await page.keyboard.press("x");
  await sheet.expectKeys("[(0, 1), (4, 9)]");
  await expect(playground.partNames).toHaveText(["crate", "floor"]);

  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  await page.keyboard.press("g");
  await page.keyboard.type("z2");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("move(go, 0, 2)");
  await sheet.expectKeys("[(0, 1), (4, 9)]");
  await page.keyboard.press("x");
  await expect(playground.partNames).toHaveText(["floor"]);
});

test("a row, a box and A choose keys, and all of them move together", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  // From beside the second key to beside the last one.
  const [left] = await sheet.place(CHANNEL, 40);
  const [right, bottom] = await sheet.place(CHANNEL, 119);
  await page.mouse.move(left, bottom + 12);
  await page.mouse.down();
  await page.mouse.move(right + 12, bottom - 12, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("g");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await sheet.expectKeys("[(0, 1), (1.9, 9), (3.9, 9)]");

  await page.keyboard.press("ControlOrMeta+z");
  await sheet.expectKeys(KEYS);
  await sheet.point(CHANNEL, 30);
  await page.keyboard.press("a");
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await sheet.expectKeys("[(0.3, 1), (2.3, 9), (4.3, 9)]");
  await page.keyboard.press("Alt+a");
  await page.keyboard.press("x");
  await sheet.expectKeys("[(0.3, 1), (2.3, 9), (4.3, 9)]");
});

test("a new key changes no place, and the arrows go from key to key", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  await sheet.point(CHANNEL, 45);
  await page.keyboard.press("i");
  await sheet.expectKeys("[(0, 1), (1, 5), (2, 9), (4, 9)]");
  await page.keyboard.press("ArrowUp");
  await expect(sheet.frame).toHaveValue("60");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(sheet.frame).toHaveValue("0");
  await page.keyboard.press("ArrowRight");
  await expect(sheet.frame).toHaveValue("1");
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
});

test("the keyboard alone reaches a key, moves it and hears where it is", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  const { x, y } = await playground.middle();
  await sheet.row("Summary").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(sheet.row("X Location")).toBeFocused();
  await page.mouse.move(x, y - 1000);
  await page.keyboard.press("ArrowRight");
  const key = (name: string) => sheet.region.getByRole("option", { name, exact: true });
  await expect(sheet.region.getByRole("listbox", { name: "Keys of crate X Location" })).toBeVisible();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect(key("Frame 60, 9.00")).toBeFocused();
  await expect(key("Frame 60, 9.00")).toHaveAttribute("aria-posinset", "2");
  await page.keyboard.press("Space");
  await expect(key("Frame 60, 9.00")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Enter");
  await sheet.expectKeys("[(0, 1), (2.33333, 9), (4, 9)]");
  await expect(key("Frame 70, 9.00")).toBeFocused();
});

test("a time from a name stays, and the page says which name", async ({ playground, page }) => {
  await playground.replaceScript(scene("[(0, 1), (wait, 9), (4, 9)]").replace("go =", "wait = 2\ngo ="));
  const sheet = await Sheet.open(playground, page);
  await sheet.drag(CHANNEL, 60, 90);
  await expect(sheet.words).toHaveText("“wait” in the script sets this time");
  await page.mouse.up();
  await sheet.expectKeys("[(0, 1), (wait, 9), (4, 9)]");
});

test("a scene without keys has no sheet, also when people move in it", async ({ playground, page }) => {
  await playground.replaceScript('units("m")\nana = person(moves=[("wave", 2)])\n');
  await expect(page.getByRole("slider", { name: "Time" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Dope Sheet" })).toBeHidden();
  await playground.replaceScript(scene());
  await expect(page.getByRole("button", { name: "Dope Sheet" })).toBeVisible();
  await playground.replaceScript("a = box(1, 1, 1)\n");
  await expect(page.getByRole("button", { name: "Dope Sheet" })).toBeHidden();
});

test("the file after a hand is the file of the same script in a new page", async ({ playground, page, context }) => {
  const file = async (page: Page) => {
    await page.getByRole("button", { name: "Download", exact: true }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".glb" }).click()]);
    return readFile(await download.path());
  };
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  await sheet.drag(CHANNEL, 60, 90);
  await sheet.point(CHANNEL, 75);
  await page.mouse.up();
  await sheet.expectKeys("[(0, 1), (2.5, 9), (4, 9)]");
  const changed = await file(page);

  const other = await context.newPage();
  const { Playground } = await import("./playground.ts");
  const fresh = new Playground(other);
  await fresh.open();
  await fresh.replaceScript(scene("[(0, 1), (2.5, 9), (4, 9)]"));
  await expect(fresh.partNames).toHaveText(["crate", "floor"]);
  expect(changed.equals(await file(other))).toBe(true);
});

test("while the model builds no key moves, and then its keys do", async ({ playground, page, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: scene("[(0, 1), (1, 9), (4, 9)]") } }], holdAfter: "(1, 9)" }, { blocks: [{ text: "It is faster now." }] });
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  await playground.ask("Make it faster");
  await playground.giveKey();
  await claude.held;
  const half = await playground.script.innerText();
  await sheet.click(SUMMARY, 0);
  await page.keyboard.press("g");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("x");
  await page.keyboard.press("i");
  expect(await playground.script.innerText()).toBe(half);
  claude.resume();
  await expect(playground.conversation).toContainText("It is faster now");
  await sheet.expectKeys("[(0, 1), (1, 9), (4, 9)]");
  // The sheet has the keys of the model.
  await sheet.drag(CHANNEL, 30, 45);
  await page.mouse.up();
  await sheet.expectKeys("[(0, 1), (1.5, 9), (4, 9)]");
  await page.keyboard.press("ControlOrMeta+z");
  await sheet.expectKeys("[(0, 1), (1, 9), (4, 9)]");
});

test("the wheel goes nearer around the pointer, and Home shows all keys again", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  await sheet.point(CHANNEL, 60);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -60);
  // The key is still under the pointer, and the same way of the hand is now a smaller time.
  const [x, y] = await sheet.place(CHANNEL, 60);
  const [far] = await sheet.place(CHANNEL, 90);
  await page.mouse.down();
  await page.mouse.move(far, y, { steps: 4 });
  await expect(sheet.words).toHaveText(/^[2-9] frames later$/);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.mouse.move(x, y);
  await page.keyboard.press("Home");
  await sheet.drag(CHANNEL, 60, 90);
  await expect(sheet.words).toHaveText("30 frames later");
  await page.mouse.up();
  await sheet.expectKeys("[(0, 1), (3, 9), (4, 9)]");
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true });
  test("two fingers go nearer to a key, and one finger then moves it by less", async ({ playground, page }) => {
    await page.setViewportSize({ width: 390, height: 760 });
    await page.getByRole("tab", { name: "Script", exact: true }).tap();
    await playground.replaceScript(scene());
    const sheet = await Sheet.open(playground, page);
    const [x, y] = await sheet.place(CHANNEL, 60);
    const fingers = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...places: number[]) => fingers.send("Input.dispatchTouchEvent", { type, touchPoints: places.map((place, id) => ({ x: place, y, id })) });
    await touch("touchStart", x - 15);
    await touch("touchStart", x - 15, x + 15);
    for (const apart of [30, 45, 60]) await touch("touchMove", x - apart, x + apart);
    await touch("touchEnd");
    await sheet.expectKeys(KEYS);

    await touch("touchStart", x);
    for (const way of [10, 20, 30]) await touch("touchMove", x + way);
    // 30 px were 14 frames before.
    await expect(sheet.words).toHaveText(/^[34] frames later$/);
    await touch("touchEnd");
    await expect(playground.script).toContainText(/go = animate\(keys=\[\(0, 1\), \(2\.1\d*, 9\), \(4, 9\)\]\)/);
  });

  test("the scene stays in sight, a finger chooses a key, and buttons add and delete one", async ({ playground, page }) => {
    await page.setViewportSize({ width: 390, height: 760 });
    await page.getByRole("tab", { name: "Script", exact: true }).tap();
    await playground.replaceScript(scene());
    const sheet = await Sheet.open(playground, page);
    const view = (await page.getByRole("region", { name: "3D view" }).boundingBox())!;
    const box = (await sheet.region.boundingBox())!;
    expect(view.height).toBeGreaterThan(box.height);
    expect(box.y).toBeGreaterThanOrEqual(view.y + view.height);
    expect(box.x + box.width).toBeLessThanOrEqual(390);

    await sheet.region.getByRole("button", { name: "Insert key" }).tap();
    await sheet.expectKeys("[(0, 1), (1, 5), (2, 9), (4, 9)]");
    const [x, y] = await sheet.place(CRATE, 60);
    await page.touchscreen.tap(x, y);
    await sheet.region.getByRole("button", { name: "Delete keys" }).tap();
    await sheet.expectKeys("[(0, 1), (1, 5), (4, 9)]");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});

test("a click on a name chooses its keys, and the arrow beside it hides what is under it", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  await sheet.row("crate").click();
  await sheet.point(SUMMARY, 30);
  await page.keyboard.press("g");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await sheet.expectKeys("[(0.03333, 1), (2.03333, 9), (4.03333, 9)]");
  await sheet.region.getByRole("listitem").filter({ hasText: "crate" }).getByRole("button").first().click();
  await expect(sheet.row("X Location")).toBeHidden();
});
