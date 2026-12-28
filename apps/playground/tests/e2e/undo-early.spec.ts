/** Undo right after the hand lets go, before the engine has answered: only what the hand did goes back, and it stays back. */
import type { Page } from "@playwright/test";
import { arm, Front } from "./arm.ts";
import { hold, isHeld, letGo, withGate } from "./held-engine.ts";
import { expect, type Playground, test } from "./playground.ts";

const CASE = `units("mm")
case = box(60, 40, 10, z0=0) | color(0.86, 0.45, 0.2)
`;
const text = async (playground: Playground) => (await playground.script.locator(".cm-line").allTextContents()).join("\n");
const field = (playground: Playground, name: string) => playground.properties.getByLabel(name, { exact: true });
const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");
const redo = (page: Page) => page.keyboard.press("ControlOrMeta+Shift+z");

test.beforeEach(async ({ page, playground }) => {
  await withGate(page);
  await playground.open();
});

/** The case from its front, with its upper side chosen. */
async function open(playground: Playground): Promise<void> {
  await playground.work(CASE, "case");
  await playground.fit("7");
  const { x, y } = await playground.middle();
  await playground.page.mouse.click(x + 70, y + 45);
  await expect(field(playground, "Pull")).toBeVisible();
  await playground.fit("1");
}

async function pull(playground: Playground, by: number): Promise<void> {
  const { page } = playground;
  const { x, y, width, height } = (await page.locator(".side-arrow").boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2 - by, { steps: 6 });
  await expect.poll(() => text(playground)).not.toBe(CASE);
  await expect(field(playground, "Pull")).not.toHaveValue("0");
  await playground.cameraStops();
}

test("a pull of a side goes back alone, stays back, and can be done again", async ({ playground, page }) => {
  await open(playground);
  await pull(playground, 60);
  const pulled = await text(playground);
  await hold(page, "pull");
  await page.mouse.up();
  await isHeld(page);
  await undo(page);
  expect(await text(playground)).toBe(CASE);
  await letGo(page);
  expect(await text(playground)).toBe(CASE);
  await expect(field(playground, "Pull")).toHaveValue("0");
  await expect(page.locator(".side-arrow")).toBeVisible();
  await expect(playground.properties).toContainText("60 × 40 × 10 mm");

  await redo(page);
  await expect.poll(() => text(playground)).toBe(pulled);
  await undo(page);
  await expect.poll(() => text(playground)).toBe(CASE);
});

test("the same from the script, where the cursor can still be", async ({ playground, page }) => {
  await open(playground);
  await pull(playground, 60);
  await hold(page, "pull");
  await page.mouse.up();
  await isHeld(page);
  await playground.script.focus();
  await undo(page);
  expect(await text(playground)).toBe(CASE);
  await letGo(page);
  expect(await text(playground)).toBe(CASE);
});

test("undo while the hand still has the side lets go of it, and takes nothing else back", async ({ playground, page }) => {
  await open(playground);
  await pull(playground, 60);
  await undo(page);
  expect(await text(playground)).toBe(CASE);
  await page.mouse.up();
  await letGo(page);
  expect(await text(playground)).toBe(CASE);
});

test("a typed number goes back alone, and stays back", async ({ playground, page }) => {
  await playground.work(CASE, "case");
  await expect(field(playground, "Width")).toBeEnabled();
  await hold(page, "resize");
  await field(playground, "Width").fill("90");
  await page.keyboard.press("Enter");
  await isHeld(page);
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await text(playground)).toBe(CASE);
  await letGo(page);
  expect(await text(playground)).toBe(CASE);
  await expect(field(playground, "Width")).toHaveValue("60");
});

test("a pull of the ring needs no answer to be written, and goes back alone", async ({ playground, page }) => {
  await playground.work(CASE, "case");
  await playground.fit("7");
  const { x, y, width, height } = (await page.locator(".pull").boundingBox())!;
  const [ball, middle] = [{ x: x + width / 2, y: y + height / 2 }, await playground.middle()];
  await page.mouse.move(ball.x, ball.y);
  await page.mouse.down();
  await page.mouse.move(ball.x + (ball.x - middle.x) / 2, ball.y + (ball.y - middle.y) / 2, { steps: 6 });
  await hold(page, "run", "resize", "extent", "coat", "canPull");
  await page.mouse.up();
  await isHeld(page);
  const larger = await text(playground);
  expect(larger).not.toBe(CASE);
  await undo(page);
  expect(await text(playground)).toBe(CASE);
  await letGo(page);
  expect(await text(playground)).toBe(CASE);
  await redo(page);
  await expect.poll(() => text(playground)).toBe(larger);
});

test("the first thing that a person does can be taken back too", async ({ playground, page }) => {
  const start = await text(playground);
  await playground.parts.getByRole("button", { name: "foot", exact: true }).click();
  await expect(field(playground, "Height")).toBeEnabled();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(button("Undo")).toBeDisabled();
  await hold(page, "resize");
  await field(playground, "Height").fill("30");
  await page.keyboard.press("Enter");
  await isHeld(page);
  await expect(button("Redo")).toBeDisabled();
  await button("Undo").click();
  await expect(button("Undo")).toBeDisabled();
  await letGo(page);
  expect(await text(playground)).toBe(start);
  await expect(button("Undo")).toBeDisabled();
});

test("a new place for the target of a joint goes back alone, and stays back", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm());
  await front.handleIsAt([3, 6]);
  const before = await text(playground);
  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([5, 10]);
  await hold(page, "aim");
  await page.mouse.up();
  await isHeld(page);
  await undo(page);
  expect(await text(playground)).toBe(before);
  await front.handleIsAt([3, 6]);
  await letGo(page);
  expect(await text(playground)).toBe(before);
  await front.handleIsAt([3, 6]);
});

test("a colour that waits to know its side goes back alone, and stays back", async ({ playground, page }) => {
  await playground.work(CASE, "case");
  await playground.fit("7");
  await hold(page, "coat");
  const { x, y } = await playground.middle();
  await page.mouse.click(x + 70, y + 45);
  await isHeld(page);
  await field(playground, "Color").evaluate((input: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "#2040c0");
    for (const kind of ["input", "change"]) input.dispatchEvent(new Event(kind, { bubbles: true }));
  });
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await text(playground)).toBe(CASE);
  await letGo(page);
  expect(await text(playground)).toBe(CASE);
});
