import type { Page } from "@playwright/test";
import { arm, armWithCrate, FORE_AFTER, FORE_BEFORE, Front, isCrate, isFore, isUpper, type Place, UPPER_AFTER, WITH_CRATE } from "./arm.ts";
import { expect, type Playground, test } from "./playground.ts";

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

test("an axis and a number work while the target is in the hand", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm());
  await front.handleIsAt([3, 6]);
  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([3.5, 7]);
  for (const key of ["z", "1", ".", "5"]) await page.keyboard.press(key);
  await expect(gesture(page)).toHaveText("Move elbow Z 1.5 m");
  await page.keyboard.press("Enter");
  await page.mouse.up();
  await expect.poll(() => targetOf(playground)).toEqual([3, 0, 7.5]);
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

test("what is at the same point goes with the hand, before it lets go", async ({ playground, page }) => {
  const front = await Front.open(playground, page, armWithCrate(), WITH_CRATE);
  await front.handleIsAt([3, 6]);
  expect(await front.is([5, 6], isCrate)).toBe(true);
  const before = await text(playground);

  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([4, 8]);
  await expect.poll(() => front.is([6, 8], isCrate)).toBe(true);
  await expect(gesture(page)).toContainText("with crate");
  await front.point([5, 10]);
  await expect.poll(() => front.is([7, 10], isCrate)).toBe(true);
  expect(await front.is(FORE_AFTER, isFore)).toBe(true);
  expect(await front.is([5, 6], isCrate)).toBe(false);
  await front.handleIsAt([5, 10]);
  expect(await text(playground)).toBe(before);

  await page.mouse.up();
  await expect.poll(() => text(playground)).toMatch(/^goal = \((4\.9|5)\d*(\.\d+)?, 0, (9\.9|10)\d*(\.\d+)?\)\n/);
  expect((await text(playground)).split("\n").slice(1)).toEqual(before.split("\n").slice(1));
  await expect.poll(() => front.is([7, 10], isCrate)).toBe(true);
  expect(await front.is(FORE_AFTER, isFore)).toBe(true);

  await undo(page);
  await expect.poll(() => text(playground)).toBe(before);
  await expect.poll(() => front.is([5, 6], isCrate)).toBe(true);
  await front.handleIsAt([3, 6]);
});

test("Escape puts back what went with the hand too", async ({ playground, page }) => {
  const front = await Front.open(playground, page, armWithCrate(), WITH_CRATE);
  await front.handleIsAt([3, 6]);
  const before = await text(playground);
  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([5, 10]);
  await expect.poll(() => front.is([7, 10], isCrate)).toBe(true);

  await page.keyboard.press("Escape");

  await expect.poll(() => front.is([5, 6], isCrate)).toBe(true);
  await front.handleIsAt([3, 6]);
  expect(await front.is(FORE_BEFORE, isFore)).toBe(true);
  expect(await text(playground)).toBe(before);
  await page.mouse.up();
});

test("what takes the engine long comes when the hand lets go, and the arm does not wait for it", async ({ playground, page }) => {
  const holes = " | cut(cyl(0.03, 3, segs=48), at=[(goal[0] + 1.55 + (i % 10)/10, 0, goal[2] - 0.45 + (i // 10)/10) for i in range(100)])";
  const front = await Front.open(playground, page, armWithCrate(holes), WITH_CRATE);
  await front.handleIsAt([3, 6]);
  await front.point([3, 6]);
  await page.mouse.down();
  for (const [x, z] of [[5, 10], [4, 8]] as const) {
    await front.point([x, z]);
    await expect.poll(() => front.is([x + 2, z], isCrate)).toBe(true);
  }

  await front.point([5, 10]);
  await expect.poll(() => front.is(FORE_AFTER, isFore)).toBe(true);
  await page.waitForTimeout(2000);
  expect(await front.is([6, 8], isCrate)).toBe(true);
  await expect(gesture(page)).toContainText("with crate");

  await page.mouse.up();
  await expect.poll(() => front.is([7, 10], isCrate)).toBe(true);
});

test("a place that breaks another part is refused at the end, and everything goes back", async ({ playground, page }) => {
  const front = await Front.open(playground, page, armWithCrate().replace("box(1, 1, 1,", "box(4.5 - goal[0], 1, 1,"), WITH_CRATE);
  await front.handleIsAt([3, 6]);
  const before = await text(playground);
  await front.point([3, 6]);
  await page.mouse.down();
  await front.point([3.5, 7]);
  await expect.poll(() => front.is([5.5, 7], isCrate)).toBe(true);
  await front.point([5, 10]);
  await expect.poll(() => front.is(FORE_AFTER, isFore)).toBe(true);

  await page.mouse.up();

  await expect(page.getByText("the script would stop with this change")).toBeVisible();
  await front.handleIsAt([3, 6]);
  await expect.poll(() => front.is([5, 6], isCrate)).toBe(true);
  expect(await front.is(FORE_BEFORE, isFore)).toBe(true);
  expect(await text(playground)).toBe(before);
});
