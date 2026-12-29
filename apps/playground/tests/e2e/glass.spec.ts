/** Glass bends what is behind it: as much as its shape and its index say, wherever a person sees it. */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, test } from "./playground.ts";

const glass = (more = "") => `mat("glass", color=(1, 1, 1), transmission=1, roughness=0${more})`;
/** From the front, the left half of the wall is red and the right half is blue. */
const before = (thing: string) => `units("mm")
left = box(100, 4, 160) | move(-50, 150, 0) | mat("red", color=(0.7, 0.03, 0.03), roughness=0.9)
right = box(100, 4, 160) | move(50, 150, 0) | mat("blue", color=(0.03, 0.05, 0.7), roughness=0.9)
thing = ${thing}
`;
const BALL = "sphere(40, segs=96)";

const isRed = (red: number, _green: number, blue: number) => red > blue + 40;
const isBlue = (red: number, _green: number, blue: number) => blue > red + 40;

/** What is seen to the left and to the right of the middle, a third of the way to the edge of the ball. */
function sides(picture: Picture, row = 0.5): string {
  const columns = [...picture.find(isRed), ...picture.find(isBlue)].map(([column]) => column);
  const [first, last] = [columns.reduce((a, b) => Math.min(a, b)), columns.reduce((a, b) => Math.max(a, b))];
  // The wall is 200 wide, and most of what is before it is nearer to the camera.
  const at = (x: number) => picture.colour((first + last + 1 + (x / 100) * (last - first)) / 2 / picture.width, row, 5);
  return [-14, 14].map(at).map((colour) => (isRed(...colour) ? "red" : isBlue(...colour) ? "blue" : "none")).join(" ");
}

async function show(playground: { work(script: string, part: string): Promise<void>; fit(view: "1"): Promise<void> }, page: Page, thing: string): Promise<void> {
  await playground.work(before(thing), "thing");
  await page.keyboard.press("Escape");
  await playground.fit("1");
}

async function save(page: Page, name: string): Promise<Picture> {
  await page.keyboard.press("ControlOrMeta+K");
  await page.keyboard.type(name);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("option", { name, exact: true }).click()]);
  return Picture.read(await readFile(await download.path()));
}

test("a ball turns what is behind it around", async ({ playground, page }) => {
  await show(playground, page, `${BALL} | ${glass()}`);
  expect(sides(await Picture.take(page))).toBe("blue red");
});

for (const name of ["Download a picture", "Download a picture without background"])
  test(`a ball turns what is behind it around: ${name}`, async ({ playground, page }) => {
    await show(playground, page, `${BALL} | ${glass()}`);
    expect(sides(await save(page, name))).toBe("blue red");
  });

for (const [what, thing] of [
  ["a pane", `box(90, 4, 90) | ${glass()}`],
  ["a cup", `cyl(40, 90, segs=96) | diff(cyl(37, 90, segs=96) | move(0, 0, 5)) | ${glass()}`],
  ["a ball that bends the light as little as air", `${BALL} | ${glass(", ior=1.001")}`],
  ["a sheet without a back", `sheet([[(-45, 0, -45), (45, 0, -45)], [(-45, 0, 45), (45, 0, 45)]], open=true) | ${glass(", double_sided=true")}`],
] as const)
  test(`${what} leaves what is behind it in its place`, async ({ playground, page }) => {
    await show(playground, page, thing);
    expect(sides(await Picture.take(page))).toBe("red blue");
  });

test("the chosen part with its outline bends the same", async ({ playground, page }) => {
  await playground.work(before(`${BALL} | ${glass()}`), "thing");
  await playground.fit("1");
  // The arrows that move the part lie along the middle.
  expect(sides(await Picture.take(page), 0.54)).toBe("blue red");
});

test("what stands before the glass is not seen in it", async ({ playground, page }) => {
  const isGreen = (red: number, green: number, blue: number) => green > red + 40 && green > blue + 40;
  const post = 'post = box(8, 8, 200) | move(-24, -80, 0) | mat("green", color=(0.03, 0.6, 0.05), roughness=0.9)\n';
  await playground.work(before(`${BALL} | ${glass()}`) + post, "thing");
  await page.keyboard.press("Escape");
  await playground.fit("1");
  const picture = await Picture.take(page);
  // Along the middle of the ball it is as wide as above the ball.
  const wide = (row: number) => picture.find(isGreen).filter(([, at]) => at === row).length;
  const rows = picture.find(isGreen).map(([, row]) => row);
  const top = rows.reduce((a, b) => Math.min(a, b));
  expect(wide(top + 10)).toBeGreaterThan(3);
  expect(Math.abs(wide(picture.height >> 1) - wide(top + 10))).toBeLessThanOrEqual(2);
});
