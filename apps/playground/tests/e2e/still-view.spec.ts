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
}

/** From the next page on, what the view asks of the graphics card counts. */
const withDrawings = (page: Page) =>
  page.addInitScript(() => {
    const log = Object.assign(window, { drawn: 0 });
    const card = WebGL2RenderingContext.prototype;
    for (const name of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"] as const) {
      const draw = card[name] as (...input: unknown[]) => void;
      Object.assign(card, { [name](this: WebGL2RenderingContext, ...input: unknown[]) {
        log.drawn++;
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

test("the view of the camera goes along with its key", async ({ playground, page }) => {
  await playground.replaceScript(scene());
  const sheet = await Sheet.open(playground, page);
  await page.getByRole("button", { name: "Look through the camera" }).click();
  const row = await rowOf(sheet, "Camera", "Location");
  const start = await look(page);
  await sheet.drag(row, 60, 100);
  const held = await look(page);
  isOther(held, start);
  isAlike(held, await lookAnew(page));
  await sheet.point(row, 60);
  isAlike(await look(page), start);
});
