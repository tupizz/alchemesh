import { expect, test } from "@playwright/test";
import { recovery } from "./recovery.ts";
import { firstVisit } from "./first.ts";
import { Playground } from "./playground.ts";
import { pose, turn } from "./wheel.ts";

test.use({ browserName: "firefox", channel: "firefox" });

for (const [name, run] of Object.entries(recovery)) test(name, run);

test("the presentation and the editor open without console errors in Firefox", firstVisit);

test("a mouse step in lines zooms the scene and a pinch brings it closer", async ({ page }) => {
  const editor = new Playground(page);
  await editor.open();
  await editor.work("plate = box(30, 20, 4)\n", "plate");
  const middle = await editor.middle();
  const before = await pose(page);
  // Playwright's wheel sends pixels. Firefox reports a mouse notch as three lines.
  await page.locator(".viewport canvas").evaluate((canvas, { x, y }) => {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: 3, clientX: x, clientY: y });
    Object.defineProperty(event, "wheelDeltaY", { value: -120 });
    canvas.dispatchEvent(event);
  }, middle);
  const far = await pose(page);
  expect(far.distance / before.distance).toBeCloseTo(1.2, 3);
  expect([far.yaw, far.pitch]).toEqual([before.yaw, before.pitch]);
  await turn(page, middle, [{ deltaY: -12, ctrlKey: true }]);
  expect((await pose(page)).distance).toBeLessThan(far.distance);
});

test("an edit survives undo, redo, a reload and a link opened in a new window", async ({ page, browser }) => {
  const editor = new Playground(page);
  await editor.open();
  await editor.work('units("mm")\nwide = 30\nplate = box(wide, 20, 4)\n', "plate");
  for (const key of ["g", "x", "5", "Enter"]) await page.keyboard.press(key);
  const moved = "move(5, 0, 0)";
  await expect(editor.script).toContainText(moved);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor.script).not.toContainText(moved);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(editor.script).toContainText(moved);
  await page.reload();
  await expect(editor.partNames).toHaveText(["plate"]);
  await expect(editor.script).toContainText(moved);
  await page.getByRole("button", { name: "Copy link" }).first().click();
  await expect(page).toHaveURL(/#s=.+&view=/);
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  const guest = new Playground(await browser.newPage());
  try {
    await guest.page.goto(page.url());
    await expect(guest.partNames).toHaveText(["plate"]);
    await guest.page.keyboard.press("ControlOrMeta+b");
    await expect(guest.script).toContainText(moved);
  } finally {
    await guest.page.close();
  }
});
