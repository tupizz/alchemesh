/** Safari says a pinch with events of its own, and the wheel of a mouse with the numbers of a trackpad. */
import { test, webkit } from "@playwright/test";
import { toLink } from "../../src/studio/share.ts";
import { expect, openScript, Playground } from "./playground.ts";
import { pose, turn } from "./wheel.ts";

test("a wheel zooms, two fingers orbit, and a pinch zooms the scene and not the page", async ({ baseURL }) => {
  // The settings of the other tests are for Chromium.
  const browser = await webkit.launch({ channel: undefined });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await openScript(context);
  // The WebKit of a Linux machine has neither the name of a Mac nor the events of a pinch.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
    if (!("GestureEvent" in window)) Object.assign(window, { GestureEvent: class extends UIEvent {} });
  });
  const page = await context.newPage();
  const playground = new Playground(page);
  // A link and no keys: those of a Mac are not the ones of the machine.
  await page.goto(await toLink('units("mm")\nblock = box(40, 30, 20, z0=0)\n', `${baseURL}/`));
  await expect(playground.partNames).toHaveText(["block"]);
  await playground.cameraStops();
  const middle = await playground.middle();
  // A first step, because a link says nothing of a camera that shows all of the scene.
  await turn(page, middle, [{ deltaY: 40, wheelDeltaY: -120 }]);
  const before = await pose(page);
  // What WebKit made of real events of AppKit.
  await turn(page, middle, [3.9996337890625, 27.9998779296875].map((deltaY) => ({ deltaY, wheelDeltaY: Math.trunc(-3 * deltaY) })));
  const far = await pose(page);
  expect(far.distance / before.distance).toBeCloseTo(1.44, 3);
  expect([far.yaw, far.pitch]).toEqual([before.yaw, before.pitch]);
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
  await browser.close();
});
