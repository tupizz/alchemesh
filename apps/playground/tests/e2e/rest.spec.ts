/** Dragging the chosen part itself, and where it comes to stand. */
import type { Page } from "@playwright/test";
import { arm, isFore } from "./arm.ts";
import { boxesOf } from "./measure.ts";
import { Picture } from "./picture.ts";
import { expect, type Playground, test } from "./playground.ts";

const TABLE = `units("m")
table = box(2, 2, 0.1, at=(0, 0, 0.55)) | color(0, 0.6, 0.1)
cup = cyl(0.15, 0.3, at=(1.9, 0, 0.15)) | color(0, 0.1, 0.9)
`;
type Spot = { x: number; y: number };
type Colour = (r: number, g: number, b: number) => boolean;
const isGreen: Colour = isFore;
const isBlue: Colour = (r, g, b) => b > 60 && r < b / 2 && g < b * 0.6;
const isRed: Colour = (r, g, b) => r > 70 && g < r / 3 && b < r / 3;

const textOf = (page: Page) => page.locator(".cm-line").evaluateAll((lines) => lines.map((line) => line.textContent).join("\n"));
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });
const words = (page: Page) => page.getByRole("region", { name: "3D view" }).getByRole("status");

/** The middle of what has this colour, on the page. Nothing may be selected, because the handles have colours too. */
async function middleOf(page: Page, is: Colour): Promise<Spot> {
  const found = (await Picture.take(page)).find(is);
  expect(found.length).toBeGreaterThan(50);
  const box = (await page.locator("canvas").boundingBox())!;
  const scale = await page.evaluate(() => devicePixelRatio);
  const [x, y] = [0, 1].map((k) => found.reduce((sum, pixel) => sum + pixel[k], 0) / found.length / scale);
  return { x: box.x + x, y: box.y + y };
}

/** Writes the scene, sees it whole, finds its colours, and then chooses one part from the list. */
async function open<Name extends string>(playground: Playground, page: Page, script: string, part: string, colours: Record<Name, Colour>): Promise<Record<Name, Spot>> {
  await playground.work(script, part);
  await page.keyboard.press("Escape");
  await expect(playground.properties).toHaveCount(0);
  await playground.cameraStops();
  const spots = {} as Record<Name, Spot>;
  for (const [name, is] of Object.entries<Colour>(colours)) spots[name as Name] = await middleOf(page, is);
  await playground.parts.getByRole("button", { name: part, exact: true }).click();
  await playground.properties.waitFor();
  return spots;
}

async function drag(page: Page, from: Spot, to: Spot): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

const gap = async (page: Page, above: string, below: string) => {
  const boxes = await boxesOf(await textOf(page));
  return boxes.get(above)!.min[2] - boxes.get(below)!.max[2];
};
const SEEN = { cup: isBlue, table: isGreen };

test("the chosen part goes where the hand takes it, and stands on what is there", async ({ playground, page }) => {
  const { cup, table } = await open(playground, page, TABLE, "cup", SEEN);
  const before = await textOf(page);
  await drag(page, cup, table);
  await expect(playground.script).toContainText(/cup = cyl\(0\.15, 0\.3, at=\(1\.9, 0, 0\.15\)\) \| move\(-?\d(\.\d{1,3})?, -?\d(\.\d{1,3})?, 0\.6\) \| color/);
  expect(await gap(page, "cup", "table")).toBe(0);
  const on = (await boxesOf(await textOf(page))).get("cup")!;
  expect(Math.max(Math.abs(on.min[0]), Math.abs(on.max[0]), Math.abs(on.min[1]), Math.abs(on.max[1])), "it is on the table, not in the air beside it").toBeLessThan(1);

  // The table is where it was, so the camera did not move. The second drag changes the same step.
  await drag(page, table, cup);
  await expect.poll(async () => (await boxesOf(await textOf(page))).get("cup")!.min[2]).toBe(0);
  expect((await textOf(page)).match(/move/g)).toHaveLength(1);

  await undo(page).click();
  await expect.poll(() => gap(page, "cup", "table")).toBe(0);
  await undo(page).click();
  await expect.poll(() => textOf(page)).toBe(before);
});

test("Escape in the middle of the drag puts everything back, and the rest of the drag does nothing", async ({ playground, page }) => {
  const { cup, table } = await open(playground, page, TABLE, "cup", SEEN);
  const before = await textOf(page);
  await page.mouse.move(cup.x, cup.y);
  await page.mouse.down();
  await page.mouse.move(table.x, table.y, { steps: 6 });
  await expect(playground.script).toContainText("move(");
  await page.keyboard.press("Escape");
  await expect.poll(() => textOf(page)).toBe(before);
  await page.mouse.move(table.x + 150, table.y + 60, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => textOf(page)).toBe(before);
  await page.keyboard.press("Escape");
  await playground.cameraStops();
  const after = await middleOf(page, isBlue);
  expect(Math.hypot(after.x - cup.x, after.y - cup.y), "nor does the camera turn").toBeLessThan(2);
  await undo(page).click();
  await expect(playground.script, "the only step to undo is the script itself").not.toContainText("cup");
});

for (const what of ["the background", "another part"] as const) {
  test(`a drag that begins on ${what} turns the scene`, async ({ playground, page }) => {
    const { cup, table } = await open(playground, page, TABLE, "cup", SEEN);
    const { x, y, height } = await playground.middle();
    const from = what === "another part" ? table : { x: x - height * 0.3, y: y - height * 0.4 };
    await drag(page, from, { x: from.x + 120, y: from.y });
    await expect(playground.script).not.toContainText("move");
    await page.keyboard.press("Escape");
    await playground.cameraStops();
    const after = await middleOf(page, isBlue);
    expect(Math.hypot(after.x - cup.x, after.y - cup.y)).toBeGreaterThan(20);
  });
}

test("a click in the very middle of the chosen part, where its handle is, still chooses the face", async ({ playground, page }) => {
  const { cup } = await open(playground, page, TABLE, "cup", SEEN);
  await page.mouse.click(cup.x, cup.y);
  await expect(playground.properties.getByRole("heading")).toHaveText("cup cyl");
});

test("a part on a slope is not turned, and a part in the front view goes freely", async ({ playground, page }) => {
  const { cup, slope } = await open(playground, page, TABLE.replace("table = box(2, 2, 0.1, at=(0, 0, 0.55))", "slope = box(2, 2, 0.1) | rot(0, 30, 0) | move(0, 0, 1)"), "cup", { cup: isBlue, slope: isGreen });
  await drag(page, cup, slope);
  await expect(playground.script).toContainText(/cup = cyl\([^|]*\) \| move\([^)]*\) \| color/);
  await undo(page).click();
  await expect(playground.script).not.toContainText("cup = cyl(0.15, 0.3, at=(1.9, 0, 0.15)) | move");

  // The scene of the undo comes after its text.
  await playground.cameraStops();
  await playground.fit("1");
  await page.keyboard.press("Escape");
  await playground.cameraStops();
  const flat = await middleOf(page, isBlue);
  await playground.parts.getByRole("button", { name: "cup", exact: true }).click();
  await drag(page, flat, { x: flat.x + 40, y: flat.y - 90 });
  await expect(playground.script).toContainText(/move\(0\.\d+, 0, 0\.\d+\)/);
});

test("parts that are chosen together go together, and the lowest one stands", async ({ playground, page }) => {
  const { cup, table } = await open(playground, page, `${TABLE}lid = cyl(0.15, 0.05, at=(1.9, 0, 0.4)) | color(0.9, 0, 0)\n`, "lid", SEEN);
  await playground.parts.getByRole("button", { name: "cup", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await drag(page, cup, table);
  await expect(playground.script).toContainText("lid = cyl(0.15, 0.05, at=(1.9, 0, 0.4)) | move(");
  expect(await gap(page, "cup", "table")).toBe(0);
  const boxes = await boxesOf(await textOf(page));
  expect(boxes.get("lid")!.min[2] - boxes.get("cup")!.max[2]).toBeCloseTo(0.075, 6);
});

test("a part that goes under zero stays on the ground of its scene", async ({ playground, page }) => {
  const { plate } = await open(playground, page, 'units("mm")\nplate = box(30, 20, 4) | color(0, 0.6, 0.1)\nfar = box(4, 4, 4, at=(60, 0, 0)) | color(0, 0.1, 0.9)\n', "plate", { plate: isGreen });
  await drag(page, plate, { x: plate.x + 60, y: plate.y + 40 });
  await expect(playground.script).toContainText(/plate = box\(30, 20, 4\) \| move\(-?[\d.]+, -?[\d.]+, 0\)/);
});

test("what no hand can move alone says why, and the scene turns as before", async ({ playground, page }) => {
  const { bolts } = await open(playground, page, 'units("mm")\na = box(9, 9, 9) | color(0, 0.6, 0.1)\ndef row(part) = inst(part, at=[(20, 0, 0)], name="bolt")\nrow(box(9, 9, 9) | color(0, 0.1, 0.9))\n', "bolt copies", { bolts: isBlue });
  const before = await textOf(page);
  await drag(page, bolts, { x: bolts.x + 90, y: bolts.y });
  await expect(words(page).filter({ hasText: "No line of the script makes only bolt copies" })).toBeVisible();
  expect(await textOf(page)).toBe(before);
  await page.keyboard.press("Escape");
  await playground.cameraStops();
  const after = await middleOf(page, isBlue);
  expect(Math.hypot(after.x - bolts.x, after.y - bolts.y)).toBeGreaterThan(10);

  const { fore } = await open(playground, page, arm(), "fore", { fore: isFore });
  await drag(page, fore, { x: fore.x + 90, y: fore.y });
  await expect(words(page).filter({ hasText: "A joint holds fore" })).toBeVisible();
  await expect(playground.script).not.toContainText("move(");
});

test("the reason stays for as long as the hand drags, however slow it is, and then goes away", async ({ playground, page }) => {
  const { fore } = await open(playground, page, arm(), "fore", { fore: isFore });
  const reason = words(page).filter({ hasText: "A joint holds fore" });
  await page.mouse.move(fore.x, fore.y);
  await page.mouse.down();
  await page.mouse.move(fore.x + 40, fore.y, { steps: 4 });
  await expect(reason).toBeVisible();
  await page.waitForTimeout(5000);
  await page.mouse.move(fore.x + 90, fore.y, { steps: 4 });
  await page.mouse.up();
  expect(await reason.isVisible()).toBe(true);
  await expect(reason).toHaveCount(0);
});

test("a new shape stands on the chosen part, and beside the scene when none is chosen", async ({ playground, page }) => {
  await playground.work(TABLE, "table");
  const add = async (name: string) => {
    await page.keyboard.press("Shift+A");
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
  };
  await add("cone");
  await expect(playground.properties.getByRole("heading")).toHaveText("cone_1");
  expect(await gap(page, "cone_1", "table")).toBe(0);
  const { min, max } = (await boxesOf(await textOf(page))).get("cone_1")!;
  expect(min[0] + max[0]).toBeCloseTo(0, 6);
  await page.keyboard.press("Escape");
  await expect(playground.properties).toHaveCount(0);
  await add("sphere");
  await expect(playground.properties.getByRole("heading")).toHaveText("sphere_1");
  const boxes = await boxesOf(await textOf(page));
  expect(boxes.get("sphere_1")!.min[2]).toBeCloseTo(0, 3);
  expect(boxes.get("sphere_1")!.min[0]).toBeGreaterThan(2);
});

test("Frame all leaves the place under the ground, and keeps any other", async ({ playground, page }) => {
  const { cup } = await open(playground, page, TABLE, "cup", SEEN);
  await page.keyboard.press("Escape");
  const { x, y, height } = await playground.middle();
  const corner = { x: x - height * 0.3, y: y - height * 0.4 };
  const seen = async () => {
    await playground.fit();
    const now = await middleOf(page, isBlue);
    return Math.hypot(now.x - cup.x, now.y - cup.y);
  };
  await drag(page, corner, { x: corner.x + 200, y: corner.y });
  expect(await seen(), "a look from another side stays").toBeGreaterThan(20);
  await drag(page, corner, { x: corner.x, y: corner.y + 60 });
  await drag(page, { x: corner.x, y: corner.y + 300 }, { x: corner.x, y: corner.y });
  expect(await seen(), "from below it goes back to the corner").toBeLessThan(2);
});

test.describe("with a finger, on a phone", () => {
  test.use({ hasTouch: true });

  const fingers = async (page: Page) => {
    const cdp = await page.context().newCDPSession(page);
    return (type: "touchStart" | "touchMove" | "touchEnd", ...points: Spot[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
  };
  const between = (a: Spot, b: Spot, t: number): Spot => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

  test("the cup stands on the table, a tap still chooses a face, and two fingers still zoom", async ({ playground, page }) => {
    await playground.work(TABLE, "cup");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.press("Escape");
    await playground.cameraStops();
    await page.getByRole("button", { name: "Frame all" }).tap();
    await playground.cameraStops();
    const [cup, table] = [await middleOf(page, isBlue), await middleOf(page, isGreen)];
    const before = await textOf(page);
    const touch = await fingers(page);
    await page.touchscreen.tap(cup.x, cup.y);
    await expect(page.getByRole("radio", { name: "Move" })).toBeVisible();

    // The first finger lands on the cup and moves a little before the second one comes.
    await touch("touchStart", cup);
    await touch("touchMove", { x: cup.x - 8, y: cup.y });
    await touch("touchStart", { x: cup.x - 8, y: cup.y }, { x: cup.x - 60, y: cup.y });
    for (let i = 1; i <= 6; i++) await touch("touchMove", { x: cup.x - 8, y: cup.y }, { x: cup.x - 60 - i * 8, y: cup.y });
    await touch("touchEnd");
    await expect.poll(() => textOf(page)).toBe(before);
    // No tap: right after two fingers, Chromium sometimes makes no click of one. No person is that fast.
    await page.getByRole("button", { name: "Frame all" }).click();
    await playground.cameraStops();

    await touch("touchStart", cup);
    for (let i = 1; i <= 10; i++) await touch("touchMove", between(cup, table, i / 10));
    await touch("touchEnd");
    await expect.poll(() => textOf(page)).toMatch(/cup = cyl\([^|]*\) \| move\([^)]*, 0\.6\)/);
    expect(await gap(page, "cup", "table")).toBe(0);
  });
});
