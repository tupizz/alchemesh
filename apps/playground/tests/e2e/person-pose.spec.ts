/** The handles on the hands, the feet, the hips and the head of a person: they go where the hand goes, and the script gets the point. */
import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { type Pixel, pointOf, Posed, questions, scene, text } from "./posed.ts";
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
  await expect(gesture(page)).toContainText("as far as it goes");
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

test("a hand that is dragged over the belly stays before it, and does not jump when it is let go", async ({ playground, page }) => {
  const posed = await Posed.open(playground, page, scene("m", ""));
  const from = await posed.handle("Left hand");
  const to = posed.beside(from, -0.22, 0.3);
  await posed.point(from);
  await page.mouse.down();
  await posed.point(to);
  await expect(gesture(page)).toContainText("as far as it goes");
  await page.mouse.up();
  await expect.poll(() => pointOf(playground, "left_hand")).toHaveLength(3);
  const [x, y, z] = (await pointOf(playground, "left_hand"))!;
  // The belly of someone of 1.7 m is 12 cm before the middle.
  expect(y).toBeLessThan(-0.12);
  const [askedX, askedZ] = posed.place(to);
  await expect.poll(() => posed.hasHandleAt(posed.beside(to, x - askedX, z - askedZ))).toBe(true);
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

test("the body does not jump when the hand lets go, and Escape gives back the one of before", async ({ playground, page }) => {
  const posed = await Posed.open(playground, page, scene("m", ', smile=0.5, hair=(0.3, 0.15, 0.1), haircut="bob", top=(0.8, 0.5, 0.2)'));
  const from = await posed.handle("Left hand");
  const asked = await questions(page);
  const before = await Picture.take(page);
  const to = posed.beside(from, 0.12, 0.45);
  const drag = async () => {
    await posed.point(from);
    await page.mouse.down();
    for (const part of [0.2, 0.5, 0.8, 1]) await posed.point(posed.beside(from, 0.12 * part, 0.45 * part));
    await expect.poll(() => posed.hasHandleAt(to)).toBe(true);
  };
  await drag();
  // Nobody runs a script for that.
  expect(new Set(await asked())).toEqual(new Set(["bend"]));
  await page.keyboard.press("Escape");
  await expect.poll(() => posed.hasHandleAt(from)).toBe(true);
  await page.mouse.up();
  await posed.point(from);
  expect(await posed.unlike(before, await Picture.take(page))).toHaveLength(0);
  expect(await asked()).not.toContain("run");
  expect(await pointOf(playground, "left_hand")).toBeUndefined();

  await drag();
  const during = await Picture.take(page);
  expect((await posed.unlike(before, during)).length).toBeGreaterThan(500);
  await asked();
  await page.mouse.up();
  await expect.poll(() => pointOf(playground, "left_hand")).toHaveLength(3);
  await expect.poll(async () => (await asked()).includes("ready")).toBe(true);
  await playground.cameraStops();
  // The label comes back with the pointer on the handle.
  await posed.point([5, 5]);
  await expect(page.locator(".tag:visible")).toHaveCount(0);
  // The light in some creases is a little different. Nothing is somewhere else.
  const other = await posed.unlike(during, await Picture.take(page));
  expect(other.length).toBeLessThan(60);
});

test("only the one in the hand bends, among people of different bodies", async ({ playground, page }) => {
  const posed = await Posed.open(playground, page, `${scene("m", ", turn=30, at=(0.5, 0.2, 0)")}leo = person(height=1.8, build=0.5, at=(-0.7, 0, 0), top=(0.8, 0.5, 0.2))\n`);
  const from = await posed.handle("Left hand");
  const asked = await questions(page);
  const before = await Picture.take(page);
  const to = posed.beside(from, 0.05, 0.35);
  await posed.point(from);
  await page.mouse.down();
  await posed.point(posed.beside(from, 0.02, 0.2));
  await posed.point(to);
  await expect.poll(() => posed.hasHandleAt(to)).toBe(true);
  expect(new Set(await asked())).toEqual(new Set(["bend"]));
  const changed = await posed.unlike(before, await Picture.take(page));
  expect(changed.length).toBeGreaterThan(300);
  // The other one stands to the left of the middle.
  expect(changed.filter((pixel) => posed.place(pixel)[0] < -0.1)).toHaveLength(0);
  await page.mouse.up();
  await expect.poll(() => pointOf(playground, "left_hand")).toHaveLength(3);
});

test("what the script measures from someone goes along in the drag", async ({ playground, page }) => {
  const posed = await Posed.open(playground, page, `${scene("m", "")}hat = box(0.5, 0.3, 0.1, z0=size_z(ana)) | mat("red", color=(1, 0, 0))\n`);
  const asked = await questions(page);
  const from = await posed.handle("Head");
  const hat = async () => Math.min(...(await Picture.take(page)).find((r, g, b) => r > 100 && g < r / 3 && b < r / 3).map(([, row]) => row));
  const high = await hat();
  await posed.point(from);
  await page.mouse.down();
  await posed.point(posed.beside(from, 0, -0.1));
  await posed.point(posed.beside(from, 0, -0.2));
  await expect.poll(async () => (await hat()) - high).toBeGreaterThan(10);
  expect(await asked()).toContain("run");
  await page.keyboard.press("Escape");
  await expect.poll(hat).toBe(high);
  await page.mouse.up();
});

test("someone with a piece cut out has no handles", async ({ playground, page }) => {
  await playground.work('units("m")\nana = person() | cut(box(0.3, 1, 0.3, z0=1))\n', "ana");
  await expect(page.getByRole("radio", { name: "Move" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Pose" })).toBeHidden();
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

for (const [width, height] of [[1280, 800], [390, 844], [360, 640], [320, 568], [740, 340]] as const) {
  test(`the four tools of a person are in the view, and nothing is on them, in ${width} by ${height}`, async ({ playground, page }) => {
    await playground.work(scene("m", ""), "ana");
    await page.setViewportSize({ width, height });
    const tool = page.getByRole("radio", { name: "Pose" });
    await expect(tool).toHaveText("Pose");
    // A click would scroll to a button that the edge hides.
    const isThere = () =>
      page.getByRole("radiogroup", { name: "Tool" }).getByRole("radio").evaluateAll((buttons) =>
        buttons.map((button) => {
          const { left, right, top, bottom } = button.getBoundingClientRect();
          return [[left + 2, top + 2], [right - 2, bottom - 2]].every(([x, y]) => button.contains(document.elementFromPoint(x, y)));
        }),
      );
    await expect.poll(isThere).toEqual([true, true, true, true]);
  });
}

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
