/** Sends the events of a wheel to the page as a browser makes them. The mouse of Playwright has only one kind of them. */
import type { Page } from "@playwright/test";
import { fromHash } from "../../src/studio/share.ts";
import type { Pose } from "../../src/viewer/viewer.ts";
import { expect } from "./playground.ts";

export interface Turn {
  deltaX?: number;
  deltaY?: number;
  wheelDeltaX?: number;
  wheelDeltaY?: number;
  ctrlKey?: boolean;
  shiftKey?: boolean;
}

/** Chromium on a Mac, with a mouse: from a slow step to a fast spin. */
export const MOUSE = [0.1, 0.3, 0.7, 1.3, 2].map((units): Turn => ({ deltaY: (-Math.round(units * 65536) / 65536) * 40, wheelDeltaY: 120 }));
/** The same with two strong fingers on the trackpad, and their inertia. */
export const FINGERS = [-1, -4, -20, -60, -95, -120, -118, -90, -40, -10, -2].map((deltaY): Turn => ({ deltaY, wheelDeltaY: -3 * deltaY }));

/** One event in each frame, to what lies at this place of the page. They have the times of a real device, also when the page is slow. */
export const turn = (page: Page, at: { x: number; y: number }, turns: Turn[]) =>
  page.evaluate(async ({ at: { x, y }, turns }) => {
    const start = performance.now();
    for (const [i, turn] of turns.entries()) {
      const event = new WheelEvent("wheel", { ...turn, clientX: x, clientY: y, bubbles: true, cancelable: true });
      Object.defineProperty(event, "timeStamp", { value: start + 16 * i });
      document.elementFromPoint(x, y)!.dispatchEvent(event);
      await new Promise(requestAnimationFrame);
    }
  }, { at, turns });

/** Where the camera is, as the link of the scene says it. */
export async function pose(page: Page): Promise<Pose> {
  const before = page.url();
  await page.getByRole("button", { name: "Copy link" }).first().click();
  await expect(page).toHaveURL(/#s=.+&view=/);
  await expect.poll(() => page.url()).not.toBe(before);
  const { pose } = (await fromHash(new URL(page.url()).hash))!.seen!;
  // The next one has another address, also when the camera did not move.
  await page.evaluate(() => history.replaceState(null, "", location.pathname));
  return pose!;
}
