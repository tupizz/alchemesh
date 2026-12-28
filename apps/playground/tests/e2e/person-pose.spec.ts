/** The handles on the hands, the feet, the hips and the head of a person: they go where the hand goes, and the script gets the point. */
import type { Page } from "@playwright/test";
import { type Pixel, pointOf, Posed, scene, text } from "./posed.ts";
import { expect, test } from "./playground.ts";

const gesture = (page: Page) => page.getByRole("status").filter({ hasText: "Left hand" });

for (const [name, unit, metre, at, turn] of [
  ["someone in the middle", "m", 1, [0, 0, 0], 0],
  ["someone who is turned and stands elsewhere", "m", 1, [0.4, -0.3, 0.2], 40],
  ["someone in centimetres", "cm", 100, [40, -30, 0], 40],
] as const) {
  test(`the hand of ${name} goes under the pointer, and the script changes once`, async ({ playground, page }) => {
    const posed = await Posed.open(playground, page, scene(unit, turn ? `, at=(${at.join(", ")}), turn=${turn}` : "", metre));
    const before = await text(playground);
    const from = await posed.handle("Left hand");
    const to = posed.beside(from, 0.12, 0.35);
    await posed.point(from);
    await page.mouse.down();
    await posed.point(posed.beside(from, 0.05, 0.2));
    await posed.point(to);
    await expect(gesture(page)).toBeVisible();
    await expect.poll(() => posed.hasHandleAt(to)).toBe(true);
    await expect.poll(() => posed.skinAt(to)).toBeGreaterThan(80);
    expect(await posed.skinAt(from)).toBeLessThan(20);
    expect(await text(playground)).toBe(before);

    await page.mouse.up();
    await expect.poll(() => pointOf(playground, "left_hand")).toHaveLength(3);
    const after = await text(playground);
    const point = (await pointOf(playground, "left_hand"))!;
    for (const value of point) expect(value).toBeCloseTo(Math.round(value * 100) / 100, 9);
    // Turned to their left, and then moved.
    const [sin, cos] = [Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)];
    const [x, z] = posed.place(to);
    expect(Math.abs(at[0] / metre + point[0] * cos - point[1] * sin - x)).toBeLessThan(0.015);
    expect(Math.abs(at[2] / metre + point[2] - z)).toBeLessThan(0.015);
    await expect.poll(() => posed.hasHandleAt(to)).toBe(true);

    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => text(playground)).toBe(before);
    await expect.poll(() => posed.hasHandleAt(from)).toBe(true);
    await page.getByRole("button", { name: "Redo" }).click();
    await expect.poll(() => text(playground)).toBe(after);
  });
}

test("a hand that cannot reach so far stops on the way, and the script has the place where it stopped", async ({ playground, page }) => {
  const posed = await Posed.open(playground, page, scene("m", ""));
  const from = await posed.handle("Left hand");
  const to = posed.beside(from, 0.9, 0.5);
  await posed.point(from);
  await page.mouse.down();
  await posed.point(to);
  await expect(gesture(page)).toContainText("out of reach");
  await expect.poll(() => posed.hasHandleAt(from)).toBe(false);
  await page.mouse.up();
  await expect.poll(() => pointOf(playground, "left_hand")).toHaveLength(3);
  const [x, , z] = (await pointOf(playground, "left_hand"))!;
  const [askedX, askedZ] = posed.place(to);
  expect(x).toBeLessThan(askedX - 0.2);
  // The handle is where the script says, and so is the hand.
  const stopped = posed.beside(to, x - askedX, z - askedZ);
  await expect.poll(() => posed.hasHandleAt(stopped)).toBe(true);
  expect(await posed.skinAt(stopped)).toBeGreaterThan(80);
});

test("Escape puts the hand back, and a click without a drag changes nothing", async ({ playground, page }) => {
  const posed = await Posed.open(playground, page, scene("m", ""));
  const before = await text(playground);
  const from = await posed.handle("Left hand");
  await posed.point(from);
  await page.mouse.down();
  await posed.point(posed.beside(from, 0.12, 0.35));
  await expect.poll(() => posed.hasHandleAt(from)).toBe(false);
  await page.keyboard.press("Escape");
  await expect.poll(() => posed.hasHandleAt(from)).toBe(true);
  await page.mouse.up();
  await posed.point(from);
  await page.mouse.down();
  await page.mouse.up();
  await expect(gesture(page)).toBeHidden();
  expect(await text(playground)).toBe(before);
});

test("the handle of the head stays over the face, and the head goes as far as the hand", async ({ playground, page }) => {
  const posed = await Posed.open(playground, page, scene("m", ""));
  const from = await posed.handle("Head");
  const [, top] = posed.place(from);
  const to = posed.beside(from, 0.1, -0.05);
  await posed.point(from);
  await page.mouse.down();
  await posed.point(to);
  await expect.poll(() => posed.hasHandleAt(to)).toBe(true);
  // The buttons of the view leave it free.
  const { x: left, y: above } = (await page.locator("canvas").boundingBox())!;
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [left + from[0], above + from[1] - 12])).toBe("CANVAS");
  // The face is under the handle, and not behind it.
  expect(await posed.skinAt(posed.beside(to, 0, -0.17))).toBeGreaterThan(400);
  await page.mouse.up();
  await expect.poll(() => pointOf(playground, "head")).toHaveLength(3);
  const [x, , z] = (await pointOf(playground, "head"))!;
  expect(Math.abs(x - posed.place(to)[0])).toBeLessThan(0.015);
  expect(top - 0.05 - z).toBeGreaterThan(0.12);
  await expect.poll(() => posed.hasHandleAt(to)).toBe(true);
});

test("only someone with handles has the tool, and a move keeps the pose", async ({ playground, page }) => {
  await playground.work('units("m")\nbench = box(1, 1, 0.4)\nana = person()\nbo = person(at=(1, 0, 0), moves=[("wave", 1)])\n', "ana");
  const tool = page.getByRole("radio", { name: "Pose" });
  await tool.click();
  await expect(tool).toBeChecked();
  for (const other of ["bench", "bo"]) {
    await playground.parts.getByRole("button", { name: other, exact: true }).click();
    await expect(tool).toBeHidden();
    await expect(page.getByRole("radio", { name: "Move" })).toBeChecked();
  }
  await playground.parts.getByRole("button", { name: "ana", exact: true }).click();
  await expect(tool).toBeChecked();
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("a finger takes a hand", async ({ playground, page }) => {
    const posed = await Posed.open(playground, page, scene("m", ""), { width: 390, height: 844 });
    const { x, y } = (await page.locator("canvas").boundingBox())!;
    await expect.poll(async () => (await posed.handles()).length).toBe(6);
    // The left hand is the one on the right, as they look at us.
    const from = (await posed.handles()).reduce((most, at) => (at[0] > most[0] ? at : most));
    const to = posed.beside(from, 0.1, 0.35);
    const finger = await page.context().newCDPSession(page);
    // It misses the middle by as much as a finger does.
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", [column, row]: Pixel) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: x + column + 12, y: y + row + 12 }] });
    await touch("touchStart", from);
    await touch("touchMove", posed.beside(from, 0.05, 0.2));
    await touch("touchMove", to);
    await expect.poll(() => posed.hasHandleAt(to)).toBe(true);
    await touch("touchEnd", to);
    await page.getByRole("tab", { name: "Script" }).click();
    await expect.poll(() => pointOf(playground, "left_hand")).toHaveLength(3);
  });
});
