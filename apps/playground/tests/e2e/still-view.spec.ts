/** While a hand has a key, the view is what a drawing of everything would show, and it draws only when something in it is new. */
import type { Page } from "@playwright/test";
import { LOSSES, loseAndWait } from "./card.ts";
import { engineRests, withCount, withWholeShapes } from "./engine-work.ts";
import { Picture } from "./picture.ts";
import { expect, test } from "./playground.ts";
import { Sheet } from "./sheet.ts";

const GO = "go = animate(keys=[(0, 1), (2, 9), (4, 9)])";
const EYE = "eye = animate(keys=[(0, (0, -30, 4)), (2, (10, -30, 4)), (4, (0, -30, 4))])";
const scene = (more = "") => `units("m")
${GO}
turn = animate(keys=[(0, 0), (2, 80), (4, 0)])
${EYE}
floor = box(12, 6, 0.2, at=(5, 0, -0.1)) | color(0.9, 0.7, 0)
crate = box(1, 1, 1, at=(0, 0, 0.5)) | color(0.9, 0, 0) | move(go, 0, 0)
_leaf = box(0.3, 0.1, 1.5, z0=0) | color(0, 0.6, 0.2)
inst(_leaf, at=[(i, 2, 0) for i in range(8)], name="leaf") | rot(0, turn / 4, 0)
camera(eye=eye, target=(5, 0, 0))
${more}`;

interface Drawn {
  drawn: number;
  /** The ones in a square, which is a map of shadows. */
  shadows: number;
}

/** From the next page on, what the view asks of the graphics card counts. */
const withDrawings = (page: Page) =>
  page.addInitScript(() => {
    const log = Object.assign(window, { drawn: 0, shadows: 0 });
    const card = WebGL2RenderingContext.prototype;
    for (const name of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"] as const) {
      const draw = card[name] as (...input: unknown[]) => void;
      Object.assign(card, { [name](this: WebGL2RenderingContext, ...input: unknown[]) {
        log.drawn++;
        const [, , width, height] = this.getParameter(this.VIEWPORT);
        if (width === height) log.shadows++;
        draw.apply(this, input);
      } });
    }
  });

/** What the view shows once the engine and the frames have caught up. */
async function rest(page: Page): Promise<number> {
  await engineRests(page);
  let [drawn, before] = [0, -1];
  while (drawn !== before) {
    before = drawn;
    await page.waitForTimeout(250);
    drawn = await page.evaluate(() => (window as unknown as Drawn).drawn);
  }
  return drawn;
}
const shadows = (page: Page) => page.evaluate(() => (window as unknown as Drawn).shadows);
async function look(page: Page): Promise<Picture> {
  await rest(page);
  return Picture.take(page);
}
/** The same moment with nothing left of what was drawn before: a card that comes back is empty. */
async function lookAnew(page: Page): Promise<Picture> {
  await loseAndWait(page, LOSSES["loses its memory"]);
  return look(page);
}
const isAlike = (one: Picture, other: Picture) => expect(one.moved(other, 8)).toBeLessThan(2);
/** How many points have another colour for one picture only. */
function blinks(before: Picture, now: Picture, after: Picture): number {
  const key = ([column, row]: [number, number]) => row * now.width + column;
  const [since, until] = [new Set(before.unlike(now, 60).map(key)), new Set(before.unlike(after, 60).map(key))];
  return now.unlike(after, 60).map(key).filter((at) => since.has(at) && !until.has(at)).length;
}
const isOther = (one: Picture, other: Picture) => expect(one.unlike(other).length).toBeGreaterThan(200);

/** The first row of the sheet under this name. */
async function rowOf(sheet: Sheet, owner: string, channel: string): Promise<number> {
  const rows = sheet.region.getByRole("listitem");
  // It has the rows that are in sight, and the sheet can still be opening.
  await expect(rows.filter({ hasText: owner })).toBeVisible();
  const names = (await rows.allInnerTexts()).map((name) => name.trim());
  const from = names.findIndex((name) => name.startsWith(owner));
  const row = names.findIndex((name, i) => i > from && name.startsWith(channel));
  expect(from, names.join(", ")).toBeGreaterThan(-1);
  expect(row, names.join(", ")).toBeGreaterThan(-1);
  return row;
}

test.beforeEach(async ({ page, playground }) => {
  await withCount(page);
  await withDrawings(page);
  await withWholeShapes(page);
  await playground.open();
});

test("a key of the camera in the hand draws nothing in a view that is not the one of the camera", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  const row = await rowOf(sheet, "Camera", "Location");
  const start = await look(page);
  await sheet.drag(row, 60, 70);
  // The engine and the page round the last digit of a place in their own ways, so the first answer can draw once.
  const drawn = await rest(page);
  for (const frame of [75, 80, 90, 100]) {
    await sheet.point(row, frame);
    await engineRests(page);
  }
  expect(await rest(page)).toBe(drawn);
  await expect(sheet.words).toHaveText("40 frames later");
  const held = await look(page);
  isAlike(held, start);
  isAlike(held, await lookAnew(page));
  await page.mouse.up();
  await expect(playground.script).toContainText("(3.33333, (10, -30, 4))");
});

for (const [what, owner, channel, isSelected] of [
  ["a part", "crate", "X Location", false],
  ["a selected part with its handles", "crate", "X Location", true],
  ["the copies of a part", "Moves no part", "turn", false],
] as const)
  test(`a key of ${what} in the hand is seen at once, and so is its way back`, async ({ playground, page }) => {
    await playground.replaceScript(scene());
    const sheet = await Sheet.open(playground, page);
    if (isSelected) await playground.parts.getByRole("button", { name: owner, exact: true }).click();
    const row = await rowOf(sheet, owner, channel);
    const start = await look(page);
    await sheet.drag(row, 60, 100);
    const held = await look(page);
    isOther(held, start);
    isAlike(held, await lookAnew(page));
    // The hand still has the key.
    await sheet.point(row, 60);
    isAlike(await look(page), start);
    await sheet.point(row, 90);
    isOther(await look(page), start);
    await page.keyboard.press("Escape");
    isAlike(await look(page), start);
  });

test("a part that only the hand moves goes, and comes back", async ({ playground, page }) => {
  const still = `units("m")
go = animate(keys=[(0, 1), (2, 1), (4, 1)])
floor = box(12, 6, 0.2, at=(5, 0, -0.1)) | color(0.9, 0.7, 0)
crate = box(1, 1, 1, at=(0, 0, 0.5)) | color(0.9, 0, 0) | move(go, 0, 0)
ball = sphere(0.5) | move(animate(0, 4, seconds=4), 2, 0.5)`;
  await playground.replaceScript(still);
  const sheet = await Sheet.open(playground, page);
  const start = await look(page);
  await sheet.region.getByRole("radio", { name: "Graph Editor" }).click();
  await sheet.region.getByRole("listitem").filter({ hasText: "crate" }).getByRole("button", { name: "crate", exact: true }).last().click();
  await sheet.region.locator("canvas").hover();
  await page.keyboard.press("g");
  await page.keyboard.press("y");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowUp");
  const held = await look(page);
  isOther(held, start);
  isAlike(held, await lookAnew(page));
  await page.keyboard.press("Escape");
  isAlike(await look(page), start);
});

test("someone who moves is where they should be, whatever key is in the hand", async ({ playground, page }) => {
  await playground.replaceScript(scene('ana = person(moves=[("wave", 2)], at=(3, -2, 0))'));
  const sheet = await Sheet.open(playground, page);
  const start = await look(page);
  await sheet.drag(await rowOf(sheet, "Camera", "Location"), 60, 90);
  const held = await look(page);
  isAlike(held, start);
  isAlike(held, await lookAnew(page));
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await sheet.drag(await rowOf(sheet, "crate", "X Location"), 60, 90);
  const moved = await look(page);
  isOther(moved, start);
  isAlike(moved, await lookAnew(page));
});

const through = (page: Page) => page.getByRole("button", { name: "Look through the camera" }).click();

test("the view of the camera goes along with its key, in the shadows that are there", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  await through(page);
  const row = await rowOf(sheet, "Camera", "Location");
  const start = await look(page);
  await sheet.drag(row, 60, 70);
  // The page and the engine round the last digit of a place in their own ways, so the first answer can bring new ones.
  await rest(page);
  const before = await shadows(page);
  expect(before).toBeGreaterThan(0);
  await sheet.point(row, 100);
  const held = await look(page);
  expect(await shadows(page)).toBe(before);
  isOther(held, start);
  isAlike(held, await lookAnew(page));
  await sheet.point(row, 60);
  isAlike(await look(page), start);
});

for (const [what, owner, channel] of [
  ["a part", "crate", "X Location"],
  ["the copies of a part", "Moves no part", "turn"],
] as const)
  test(`the view of the camera has a key of ${what} in the hand, with its shadow`, async ({ playground, page }) => {
    await playground.replaceScript(scene());
    const sheet = await Sheet.open(playground, page);
    await through(page);
    const row = await rowOf(sheet, owner, channel);
    const start = await look(page);
    await sheet.drag(row, 60, 100);
    const held = await look(page);
    isOther(held, start);
    isAlike(held, await lookAnew(page));
    await page.keyboard.press("Escape");
    isAlike(await look(page), start);
  });

test("the view of the camera has someone who moves at each second, with their shadow", async ({ playground, page }) => {
  await playground.replaceScript(`units("m")
ana = person(moves=[("wave", 2)])
floor = box(4, 4, 0.1, at=(0, 0, -0.05))
camera(eye=animate(keys=[(0, (0, -4, 2)), (2, (0, -4, 2))]), target=(0, 0, 1))`);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const time = page.getByRole("slider", { name: "Time" });
  await through(page);
  await time.fill("0");
  const start = await look(page);
  await time.fill("1");
  const later = await look(page);
  isOther(later, start);
  isAlike(later, await lookAnew(page));
});

test("the view of the camera has what glass bends at each place of the camera, and rests", async ({ playground, page }) => {
  await playground.replaceScript(scene('ball = sphere(1.5, segs=96, at=(5, -2, 2)) | mat("glass", color=(1, 1, 1), transmission=1, roughness=0)\nfence = box(0.4, 0.2, 5, z0=0) | color(0, 0.2, 0.8) | array(12, step=(1, 0, 0)) | move(-0.5, 2.8, 0)'));
  const sheet = await Sheet.open(playground, page);
  await through(page);
  const row = await rowOf(sheet, "Camera", "Location");
  const start = await look(page);
  await sheet.drag(row, 60, 100);
  const held = await look(page);
  isOther(held, start);
  const drawn = await rest(page);
  await page.waitForTimeout(1000);
  expect(await rest(page)).toBe(drawn);
  isAlike(held, await lookAnew(page));
  await page.keyboard.press("Escape");
  isAlike(await look(page), start);
});

test("what passes behind glass while the camera moves goes the other way in it, without a blink or a trail", async ({ playground, page }) => {
  test.slow();
  await playground.replaceScript(`units("m")
t = animate(0, 4, seconds=2)
ball = sphere(1, segs=96, at=(0, 0, 1)) | mat("glass", color=(1, 1, 1), transmission=1, roughness=0)
post = box(0.5, 0.2, 3, at=(t - 2, 2, 1.5)) | color(0.8, 0.05, 0.05)
floor = box(8, 8, 0.1, at=(0, 0, -0.05))
camera(eye=(0.2 * t - 0.4, -7, 1.5), target=(0, 0, 1))`);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const time = page.getByRole("slider", { name: "Time" });
  await through(page);
  const frames: Picture[] = [];
  for (let i = 0; i < 9; i++) {
    await time.fill(String(0.9 + i * 0.025));
    frames.push(await look(page));
  }
  // Behind the middle of the ball the post is only in the glass, and over the ball it is itself.
  const columns = (row: number) => frames.map((frame) => {
    const at = frame.find((red, green) => red > green * 2 + 40).flatMap(([column, line]) => (line === Math.round(frame.height * row) ? [column] : []));
    return at.reduce((sum, column) => sum + column, 0) / at.length;
  });
  const [inGlass, itself] = [columns(0.5), columns(0.35)];
  for (let i = 1; i < frames.length; i++) {
    expect(itself[i], `the post, picture ${i}`).toBeGreaterThan(itself[i - 1]);
    expect(inGlass[i], `the post in the glass, picture ${i}`).toBeLessThan(inGlass[i - 1]);
  }
  for (let i = 1; i < frames.length - 1; i++) expect(blinks(frames[i - 1], frames[i], frames[i + 1]), `picture ${i}`).toBeLessThan(20);
  isAlike(frames.at(-1)!, await lookAnew(page));
});

test("a turn with the mouse leaves no trail in glass", async ({ playground, page }) => {
  test.slow();
  await playground.replaceScript(`units("m")
ball = sphere(1, segs=96, at=(0, 0, 1)) | mat("glass", color=(1, 1, 1), transmission=1, roughness=0)
fence = box(0.3, 0.2, 3, z0=0) | color(0, 0.2, 0.8) | array(8, step=(1, 0, 0)) | move(-3.5, 2, 0)`);
  const start = await look(page);
  const { x, y, width, height } = (await page.locator(".viewport canvas").boundingBox())!;
  await page.mouse.move(x + width * 0.2, y + height * 0.2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + width * (0.2 + i * 0.03), y + height * 0.2);
  await page.mouse.up();
  const turned = await look(page);
  isOther(turned, start);
  isAlike(turned, await lookAnew(page));
});
