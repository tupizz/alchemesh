/** A wheel zooms and two fingers orbit, as in Blender. Which events are of which is in `unit/wheel`. */
import { expect, type Playground, test } from "./playground.ts";
import { FINGERS, MOUSE, pose, turn, type Turn } from "./wheel.ts";

const SCENE = 'units("mm")\nblock = box(40, 30, 20, z0=0)\n';

async function open(playground: Playground) {
  await playground.work(SCENE, "block");
  return playground.middle();
}

test("every step of the wheel of a mouse zooms by 1.2, slow or fast, and nothing turns", async ({ playground, page }) => {
  const middle = await open(playground);
  const before = await pose(page);
  await turn(page, middle, MOUSE);
  const after = await pose(page);
  expect(after.distance / before.distance).toBeCloseTo(1.2 ** -5, 3);
  expect([after.yaw, after.pitch, after.target]).toEqual([before.yaw, before.pitch, before.target]);
});

test("the wheel that the browser itself makes has the same step", async ({ playground, page }) => {
  await open(playground);
  const before = await pose(page);
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 100);
  await playground.cameraStops();
  const after = await pose(page);
  expect(after.distance / before.distance).toBeCloseTo(1.2, 3);
});

test("two strong fingers orbit to the end of their inertia, and never zoom", async ({ playground, page }) => {
  const middle = await open(playground);
  const before = await pose(page);
  await turn(page, middle, FINGERS.map(({ deltaY, wheelDeltaY }) => ({ deltaX: deltaY, wheelDeltaX: wheelDeltaY })));
  const aside = await pose(page);
  expect(Math.abs(aside.yaw - before.yaw)).toBeGreaterThan(1);
  // Back a little, because a link has no place for straight up.
  await turn(page, middle, [...FINGERS, { deltaY: 60, wheelDeltaY: -180 }]);
  const up = await pose(page);
  expect(up.pitch).not.toBe(before.pitch);
  expect([aside.distance, up.distance]).toEqual([before.distance, before.distance]);
});

test("Shift moves the scene with two fingers, and a pinch zooms", async ({ playground, page }) => {
  const middle = await open(playground);
  const before = await pose(page);
  await turn(page, middle, FINGERS.map((event) => ({ ...event, shiftKey: true })));
  const moved = await pose(page);
  expect(moved.target).not.toEqual(before.target);
  expect([moved.yaw, moved.pitch, moved.distance]).toEqual([before.yaw, before.pitch, before.distance]);
  await page.waitForTimeout(300);
  await turn(page, middle, Array.from({ length: 10 }, (): Turn => ({ deltaY: -2.5, wheelDeltaY: 120, ctrlKey: true })));
  const near = await pose(page);
  // Finer than ten steps of a wheel.
  expect(near.distance / before.distance).toBeGreaterThan(0.6);
  expect(near.distance / before.distance).toBeLessThan(0.9);
});

test("the wheel over the arrow of a side does what it does beside it", async ({ playground, page }) => {
  const middle = await open(playground);
  await page.mouse.click(middle.x, middle.y);
  const arrow = page.locator(".side-arrow");
  await expect(arrow).toBeVisible();
  const { x, y, width, height } = (await arrow.boundingBox())!;
  const before = await pose(page);
  await turn(page, { x: x + width / 2, y: y + height / 2 }, MOUSE.slice(0, 1));
  expect((await pose(page)).distance / before.distance).toBeCloseTo(1 / 1.2, 3);
});

test("the camera stands still for a wheel that turns while a hand drags a part", async ({ playground, page }) => {
  await open(playground);
  await page.keyboard.press("1");
  await playground.cameraStops();
  const before = await pose(page);
  const { x, y, height } = await playground.middle();
  const from = x + height * 0.12;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(from + 60, y, { steps: 4 });
  await expect(playground.script).toContainText(/at=|move/);
  await turn(page, { x: from + 60, y }, MOUSE);
  await page.mouse.up();
  expect((await pose(page)).distance).toBe(before.distance);
});
