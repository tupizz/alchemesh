import type { Page } from "@playwright/test";
import { Front, isCrate, type Place } from "./arm.ts";
import { expect, test } from "./playground.ts";

/** Longer than any test here, also on a slow machine, so the time never starts again by itself. */
const LENGTH = 120;

/** A red crate that goes from 1 to 9 over a floor of 10, and back at once. */
const scene = (more = "", place = "1 + 8 * t") => `units("m")
t = animate(0, 1, seconds=${LENGTH})
floor = box(10, 2, 0.2, at=(5, 0, -0.1)) | color(0.9, 0.7, 0)
crate = box(1, 1, 1, at=(0, 0, 0.5)) | color(0.9, 0, 0) | move(${place}, 0, 0)
${more}`;
const PARTS = ["crate", "floor"];

const time = (page: Page) => page.getByRole("slider", { name: "Time" });
const play = (page: Page) => page.getByRole("button", { name: "Play", exact: true });
const pause = (page: Page) => page.getByRole("button", { name: "Pause", exact: true });
const second = async (page: Page) => Number(await time(page).inputValue());
const at = (x: number, z = 0.5): Place => [x, z];

test("a scene that moves plays, and stops at the moment that somebody chooses", async ({ playground, page }) => {
  await expect(time(page)).toBeHidden();
  await playground.replaceScript(scene());
  await expect(pause(page)).toBeVisible();
  const before = await second(page);
  await expect.poll(() => second(page)).toBeGreaterThan(before + 0.3);

  await pause(page).click();
  const stopped = await second(page);
  const front = await Front.see(playground, page, PARTS);
  expect(await second(page)).toBe(stopped);

  for (const [moment, x] of [[30, 3], [90, 7], [0, 1]]) {
    await time(page).fill(String(moment));
    await expect.poll(() => front.is(at(x), isCrate)).toBe(true);
    for (const other of [3, 7, 1]) if (other !== x) expect(await front.is(at(other), isCrate)).toBe(false);
  }

  await playground.replaceScript("a = box(1, 1, 1)\n");
  await expect(time(page)).toBeHidden();
});

test("the time stays while the script changes, also when it has an error for a moment", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  await pause(page).click();
  const front = await Front.see(playground, page, PARTS);
  await time(page).fill("60");
  await expect.poll(() => front.is(at(5), isCrate)).toBe(true);

  await playground.replaceScript(scene("", "0.5 + 8 * t"));
  await expect.poll(() => front.is(at(4.1), isCrate)).toBe(true);
  expect(await second(page)).toBe(60);

  await playground.replaceScript(scene("oops = "));
  await expect(playground.scriptError).toBeVisible();
  expect(await second(page)).toBe(60);
  expect(await front.is(at(4.1), isCrate)).toBe(true);
});

test("a number that changes while the scene plays does not start it again", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  await time(page).fill("40");
  await play(page).click();
  await playground.replaceScript(scene("", "0.5 + 8 * t"));
  await playground.replaceScript(scene("pole = box(0.2, 0.2, 3, at=(9, 0.8, 1.5))\n", "0.5 + 8 * t"));
  await expect(playground.partNames).toHaveText(["crate", "floor", "pole"]);
  await expect(pause(page)).toBeVisible();
  const now = await second(page);
  expect(now).toBeGreaterThan(40);
  await expect.poll(() => second(page)).toBeGreaterThan(now);
});

test("a part waits in the hand, stays where it was let go, and goes on from there", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  await pause(page).click();
  const front = await Front.see(playground, page, PARTS);
  await time(page).fill("30");
  await expect.poll(() => front.is(at(3), isCrate)).toBe(true);
  await playground.parts.getByRole("button", { name: "crate", exact: true }).click();
  await play(page).click();
  await front.point(at(3));
  await page.keyboard.press("g");
  const held = await second(page);
  await page.keyboard.type("z2");
  await page.waitForTimeout(400);
  expect(await second(page)).toBe(held);
  await page.keyboard.press("Enter");
  await expect.poll(() => second(page)).toBeGreaterThan(held + 0.1);

  await pause(page).click();
  // The handles lie on the part.
  await page.keyboard.press("Escape");
  await time(page).fill("90");
  await expect.poll(() => front.is(at(7, 2.5), isCrate)).toBe(true);
  expect(await front.is(at(7, 0.7), isCrate)).toBe(false);
});

test("what the model makes move plays as soon as it is there", async ({ playground, page, claude }) => {
  claude.willAnswer({ blocks: [{ tool: "write_script", input: { script: scene() } }] }, { blocks: [{ text: "The crate goes to the right." }] });
  await playground.ask("Make a crate that moves");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("goes to the right");
  await expect(pause(page)).toBeVisible();
  const before = await second(page);
  await expect.poll(() => second(page)).not.toBe(before);
  const results = JSON.stringify(claude.received.at(-1)!.body.messages);
  expect(results).toContain(`motion: ${LENGTH} s, 1 part moves (crate)`);
});

test("the whole motion fits in the view", async ({ playground, page }) => {
  await playground.replaceScript('units("m")\ncrate = box(1, 1, 1) | color(0.9, 0, 0) | move(animate(0, 30, seconds=8), 0, 0)\n');
  await pause(page).click();
  await time(page).fill("0");
  await playground.fit("1");
  const { Picture } = await import("./picture.ts");
  const columns = async () => (await Picture.take(page)).find(isCrate).map(([column]) => column);
  const { width } = await Picture.take(page);
  const first = await columns();
  expect(first.length).toBeGreaterThan(20);
  await time(page).fill("8");
  await expect.poll(async () => Math.min(...(await columns()))).toBeGreaterThan(width / 2);
  const last = await columns();
  expect(Math.max(...last)).toBeLessThan(width - 1);
  expect(Math.min(...first)).toBeGreaterThan(0);
});

test("the space bar plays and stops, but not while a person writes or presses a button", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  await expect(pause(page)).toBeVisible();
  await page.keyboard.press("Space");
  await expect(pause(page)).toBeVisible();
  const { x, y, height } = await playground.middle();
  await page.mouse.click(x, y + height * 0.4);
  await page.keyboard.press("Space");
  await expect(play(page)).toBeVisible();
  await page.keyboard.press("Space");
  await expect(pause(page)).toBeVisible();
  await pause(page).focus();
  await page.keyboard.press("Space");
  await expect(play(page)).toBeVisible();
});

test("only a scene that plays takes frames", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  await expect(pause(page)).toBeVisible();
  expect(await playground.framesInASecond()).toBeGreaterThan(2);

  await pause(page).click();
  await playground.cameraStops();
  expect(await playground.framesInASecond()).toBe(0);

  await play(page).click();
  await playground.replaceScript("a = box(1, 1, 1)\n");
  await expect(time(page)).toBeHidden();
  await playground.cameraStops();
  expect(await playground.framesInASecond()).toBe(0);
});

test("the keyboard reaches the button and the time", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  await pause(page).focus();
  await page.keyboard.press("Enter");
  await expect(play(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(time(page)).toBeFocused();
  await page.keyboard.press("Home");
  await expect.poll(() => second(page)).toBe(0);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => second(page)).toBeGreaterThan(0);
  await page.keyboard.press("End");
  await expect.poll(() => second(page)).toBe(LENGTH);
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true });
  test("a finger stops it, chooses a moment and plays it again", async ({ playground, page }) => {
    await page.setViewportSize({ width: 390, height: 760 });
    await page.getByRole("tab", { name: "Script", exact: true }).tap();
    await playground.replaceScript(scene());
    await pause(page).tap();
    await expect(play(page)).toBeVisible();
    const { x, y, width, height } = (await time(page).boundingBox())!;
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    await expect.poll(async () => Math.abs((await second(page)) / LENGTH - 0.5)).toBeLessThan(0.04);
    const chosen = await second(page);
    await play(page).tap();
    await expect.poll(() => second(page)).toBeGreaterThan(chosen + 0.3);
  });
});

test.describe("with less motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });
  test("it waits at the start", async ({ playground, page }) => {
    await playground.replaceScript(scene());
    await expect(play(page)).toBeVisible();
    await page.waitForTimeout(300);
    expect(await second(page)).toBe(0);
    await play(page).click();
    await expect.poll(() => second(page)).toBeGreaterThan(0.1);
  });
});
