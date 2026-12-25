/** The picture that a person takes home. */
import { readFile, stat } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, test } from "./playground.ts";

const LONGEST = 3840;
const TWO = 'units("mm")\nblock = box(60, 60, 60, z0=0) | mat("paint", color=(0.7, 0.02, 0.02), roughness=0.9)\npane = box(4, 60, 60, z0=0) | mat("glass", color=(1, 1, 1), roughness=0.02, transmission=1) | move(70, 0, 0)\n';

async function save(page: Page, name: "Download a picture" | "Download a picture without background"): Promise<Picture> {
  await page.keyboard.press("ControlOrMeta+K");
  await page.keyboard.type(name);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("option", { name, exact: true }).click()]);
  expect(download.suggestedFilename()).toBe("alchemesh.png");
  const path = await download.path();
  expect((await stat(path)).size).toBeGreaterThan(10_000);
  return Picture.read(page, (await readFile(path)).toString("base64"));
}

test("a saved picture is what the person sees, at 4K, without the marks of the hand", async ({ playground, page }) => {
  await playground.work(TWO, "block");
  await page.keyboard.press("Escape");
  await playground.fit("1");
  const screen = await Picture.take(page);
  await playground.parts.getByRole("button", { name: "block", exact: true }).click();
  await playground.cameraStops();
  const marked = await Picture.take(page);
  const picture = await save(page, "Download a picture");
  expect(Math.max(picture.width, picture.height)).toBe(LONGEST);
  expect(Math.abs(picture.width / picture.height - screen.width / screen.height)).toBeLessThan(0.002);

  // The block is in the same place, with the same edges.
  const isRed = ([red, green]: number[]) => red > 90 && green < red / 2;
  const [left, right] = edges(screen, isRed);
  const [first, last] = edges(picture, isRed);
  expect(Math.abs(first - left)).toBeLessThan(0.01);
  expect(Math.abs(last - right)).toBeLessThan(0.01);
  // Neither the outline nor the handles of the selection are in it.
  const isMark = ([red, green, blue]: number[]) => red > 220 && green > 120 && blue < 90;
  expect(edges(picture, isMark)).toEqual([]);
  expect(edges(marked, isMark)).not.toEqual([]);

  // The person still has the scene as it was.
  await playground.cameraStops();
  expect((await Picture.take(page)).difference(marked)).toBeLessThan(12);
});

test("a corner is as dark in the picture as on the screen", async ({ playground, page }) => {
  // From the right, which the sun does not reach, only the light of the room is there, and it hardly gets into the hole.
  await playground.work('units("mm")\nwall = box(80, 100, 100) | sub(box(60, 40, 40) | move(20, 0, 0)) | mat("chalk", color=(0.6, 0.6, 0.6), roughness=0.9)\n', "wall");
  await page.keyboard.press("Escape");
  await playground.fit("3");
  const screen = await Picture.take(page);
  const places = [0, 0.12, 0.17, 0.35].map((aside) => 0.5 + (aside * screen.height) / screen.width);
  const lights = (picture: Picture) => places.map((x) => picture.light(x, 0.5, Math.round(picture.width / 120)));
  const onScreen = lights(screen);
  // Otherwise the picture could be right without any corner.
  expect(onScreen[0]).toBeLessThan(onScreen[3] * 0.85);
  for (const name of ["Download a picture", "Download a picture without background"] as const) {
    lights(await save(page, name)).forEach((light, i) => expect(Math.abs(light - onScreen[i]), `${name}, place ${i}`).toBeLessThan(6));
  }
});

test("without its background, only the things are left, and the edges have no halo", async ({ playground, page }) => {
  await playground.work(TWO, "block");
  await playground.fit("1");
  const cutout = await save(page, "Download a picture without background");
  const middle = Array.from({ length: cutout.width }, (_, column) => cutout.point(column, cutout.height >> 1));
  expect(middle[0][3]).toBe(0);
  expect(cutout.point(cutout.width >> 1, cutout.height - 5)[3]).toBe(0);
  const solid = middle.filter(([, , , alpha]) => alpha === 255);
  expect(solid.length).toBeGreaterThan(500);
  const paint = solid[solid.length >> 1];
  // What is half in and half out has the colour of the thing, and not of what was behind it.
  for (const [red, green, blue] of middle.filter(([, , , alpha]) => alpha > 60 && alpha < 200).slice(0, 2)) {
    expect(Math.max(Math.abs(red - paint[0]), Math.abs(green - paint[1]), Math.abs(blue - paint[2]))).toBeLessThan(60);
  }
});

test("glass in a picture without background lets what is behind it through", async ({ playground, page }) => {
  await playground.work(TWO, "block");
  await page.getByRole("button", { name: "Hide block" }).click();
  await playground.fit("3");
  const pane = await save(page, "Download a picture without background");
  const glass = pane.point(pane.width >> 1, pane.height >> 1);
  expect(glass[3]).toBeGreaterThan(0);
  expect(glass[3]).toBeLessThan(160);
});

test("a graphics card that gives up in the middle saves no empty picture, and the page says so", async ({ playground, page }) => {
  await playground.work(TWO, "block");
  await page.evaluate(() => {
    const card = WebGL2RenderingContext.prototype;
    card.readPixels = function () {
      this.getExtension("WEBGL_lose_context")?.loseContext();
    };
  });
  let isSaved = false;
  page.on("download", () => (isSaved = true));
  await page.keyboard.press("ControlOrMeta+K");
  await page.keyboard.type("Download a picture");
  await page.getByRole("option", { name: "Download a picture", exact: true }).click();
  await expect(page.getByRole("button", { name: "Failed", exact: true })).toBeVisible();
  expect(isSaved).toBe(false);
});

/** The first and the last place of the middle row where the colour is as asked, as parts of the width. */
function edges(picture: Picture, is: (colour: number[]) => boolean): number[] {
  const columns = Array.from({ length: picture.width }, (_, column) => column).filter((column) => is(picture.point(column, picture.height >> 1)));
  return columns.length ? [columns[0] / picture.width, columns.at(-1)! / picture.width] : [];
}
