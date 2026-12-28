/** Safari says a pinch with events of its own, and the wheel of a mouse with the numbers of a trackpad. */
import { test as base, webkit } from "@playwright/test";
import { expect, openScript, Playground } from "./playground.ts";
import { pose, turn } from "./wheel.ts";

const test = base.extend<{ playground: Playground }>({
  // The settings of the other tests are for Chromium.
  playground: async ({ baseURL }, use) => {
    const browser = await webkit.launch({ channel: undefined });
    const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
    await openScript(context);
    const playground = new Playground(await context.newPage());
    await playground.open();
    await use(playground);
    await browser.close();
  },
});

test("a wheel zooms, two fingers orbit, and a pinch zooms the scene and not the page", async ({ playground }) => {
  const { page } = playground;
  await playground.work('units("mm")\nblock = box(40, 30, 20, z0=0)\n', "block");
  const middle = await playground.middle();
  const before = await pose(page);
  // What WebKit made of real events of AppKit.
  await turn(page, middle, [3.9996337890625, 27.9998779296875].map((deltaY) => ({ deltaY, wheelDeltaY: Math.trunc(-3 * deltaY) })));
  const far = await pose(page);
  expect([far.distance / before.distance, far.yaw]).toEqual([expect.closeTo(1.44, 3), before.yaw]);
  await turn(page, middle, [3, 17, 5].map((deltaX) => ({ deltaX, wheelDeltaX: -3 * deltaX })));
  const turned = await pose(page);
  expect(turned.distance).toBe(far.distance);
  expect(turned.yaw).not.toBe(far.yaw);
  const isKept = await page.evaluate(({ x, y }) => {
    const canvas = document.elementFromPoint(x, y)!;
    return [["gesturestart", 1], ["gesturechange", 1.5], ["gesturechange", 2], ["gestureend", 2]].map(([kind, scale]) => !canvas.dispatchEvent(Object.assign(new Event(kind as string, { bubbles: true, cancelable: true }), { scale })));
  }, middle);
  expect(isKept).toEqual([true, true, true, true]);
  expect((await pose(page)).distance / far.distance).toBeCloseTo(0.5, 3);
});
