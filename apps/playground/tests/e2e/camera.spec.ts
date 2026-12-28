/** The view goes with the camera of the script, and a person takes it back at any moment. That it shows what the video has is in `video.spec.ts`. */
import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, test } from "./playground.ts";
import { turn } from "./wheel.ts";

/** A red ball, and a camera that goes from its front to its right side and comes near. */
const BALL = 'units("m")\nball = sphere(0.5) | color(0.9, 0, 0)\npost = box(0.2, 0.2, 1, at=(0, 1.5, 0)) | color(0, 0.1, 0.9)\n';
const TOUR = `${BALL}camera(eye=animate(keys=[(0, (0, -9, 0.5)), (4, (4, 0, 0.5))]), target=(0, 0, 0), fov=40)\n`;

const through = (page: Page) => page.getByRole("region", { name: "3D view" }).getByRole("button", { name: "Look through the camera" });
const time = (page: Page) => page.getByRole("slider", { name: "Time" });
const frame = (page: Page) => page.locator(".film");
const compass = (page: Page) => page.getByRole("group", { name: "View direction" });
const isRed = (r: number, g: number, b: number) => r > 110 && g < r / 2.5 && b < r / 2.5;

/** Where the ball is in the view, and how wide, in points of the page. */
async function ball(page: Page) {
  const { width, height } = (await page.locator("canvas").boundingBox())!;
  const picture = await Picture.take(page);
  const at = picture.find(isRed);
  expect(at.length).toBeGreaterThan(200);
  const [columns, rows] = [at.map(([x]) => x), at.map(([, y]) => y)];
  const [left, right, top, bottom] = [Math.min(...columns), Math.max(...columns), Math.min(...rows), Math.max(...rows)];
  return { x: ((left + right) / 2 / picture.width) * width, y: ((top + bottom) / 2 / picture.height) * height, wide: ((right - left) / picture.width) * width };
}

test("the button is there only when the script has a camera", async ({ playground, page }) => {
  await playground.replaceScript(`# camera(eye=(0, -9, 1))\n${BALL}`);
  await expect(playground.partNames).toHaveText(["ball", "post"]);
  await expect(through(page)).toBeHidden();
  await playground.replaceScript(TOUR);
  await expect(through(page)).toHaveAttribute("aria-pressed", "false");
  await expect(frame(page)).toBeHidden();

  await through(page).click();
  await expect(frame(page)).toBeVisible();
  await expect(through(page)).toHaveAttribute("aria-pressed", "true");
  await playground.replaceScript(BALL);
  await expect(through(page)).toBeHidden();
  await expect(frame(page)).toBeHidden();
});

test("a camera that no line of the script uses gives the view back, and takes its button with it", async ({ playground, page }) => {
  await playground.replaceScript(`${BALL}def shot(x) = camera(eye=(x, -9, 1), target=(0, 0, 0))\n`);
  await expect(playground.partNames).toHaveText(["ball", "post"]);
  await through(page).click();
  await expect(through(page)).toBeHidden();
  await expect(frame(page)).toBeHidden();
  await expect(compass(page)).toBeVisible();
  // It is there as soon as a line uses it.
  await playground.replaceScript(`${BALL}def shot(x) = camera(eye=(x, -9, 1), target=(0, 0, 0))\nshot(0)\n`);
  await through(page).click();
  await expect(frame(page)).toBeVisible();
});

test("the view moves with the time, and the second click gives the own view back", async ({ playground, page }) => {
  await playground.replaceScript(TOUR);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await time(page).fill("0");
  await playground.fit("1");
  const own = await ball(page);
  await through(page).click();
  await expect(frame(page)).toBeVisible();
  // It would show where the own view looks.
  await expect(compass(page)).toBeHidden();
  const far = await ball(page);
  await time(page).fill("4");
  // From 9 away to 4 away
  await expect.poll(async () => (await ball(page)).wide / far.wide).toBeGreaterThan(2);
  await through(page).click();
  await expect(frame(page)).toBeHidden();
  await expect(compass(page)).toBeVisible();
  await time(page).fill("0");
  await playground.cameraStops();
  const back = await ball(page);
  expect(Math.abs(back.x - own.x)).toBeLessThan(2);
  expect(Math.abs(back.wide - own.wide)).toBeLessThan(3);
});

test("the zero of the number pad and the search do the same", async ({ playground, page }) => {
  await playground.replaceScript(TOUR);
  await expect(through(page)).toBeVisible();
  await page.getByRole("region", { name: "3D view" }).focus();
  await page.keyboard.press("Numpad0");
  await expect(frame(page)).toBeVisible();
  await page.keyboard.press("Numpad0");
  await expect(frame(page)).toBeHidden();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("through camera");
  await page.keyboard.press("Enter");
  await expect(frame(page)).toBeVisible();
});

test("Tab comes to the view directions once, the arrows go around them, and Enter looks from there", async ({ playground, page }) => {
  /** How far the two ends of the axis are from each other on the screen. Whoever looks along it sees them in one place. */
  const long = async () => {
    const [right, left] = await Promise.all(["Right view", "Left view"].map(async (name) => (await compass(page).getByRole("button", { name }).boundingBox())!));
    return Math.hypot(right.x + right.width / 2 - left.x - left.width / 2, right.y + right.height / 2 - left.y - left.height / 2);
  };
  await page.getByRole("region", { name: "3D view" }).focus();
  await playground.fit("1");
  expect(await long()).toBeGreaterThan(40);
  await page.getByRole("radio", { name: "Material" }).focus();
  const focused = () => page.evaluate(() => [!!document.activeElement!.closest("[aria-label='View direction']"), document.activeElement!.getAttribute("aria-label")]);
  await page.keyboard.press("Tab");
  expect(await focused()).toEqual([true, "Right view"]);
  await page.keyboard.press("ArrowLeft");
  expect(await focused()).toEqual([true, "Bottom view"]);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await playground.cameraStops();
  expect(await long()).toBeLessThan(1);
  // The ends change places while the view turns, and the keyboard stays on its own.
  expect(await focused()).toEqual([true, "Right view"]);
  await page.keyboard.press("Tab");
  expect(await focused()).toEqual([false, "Frame all"]);
  await page.keyboard.press("Shift+Tab");
  expect(await focused()).toEqual([true, "Right view"]);
});

for (const [name, take] of [
  ["a click", (page: Page, x: number, y: number) => page.mouse.click(x, y)],
  ["a drag", async (page: Page, x: number, y: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 5, y);
    await page.mouse.up();
  }],
  ["two fingers on the trackpad", (page: Page, x: number, y: number) => turn(page, { x, y }, [{ deltaY: 4, wheelDeltaY: -12 }])],
] as const)
  test(`${name} gives the camera back, from where it was`, async ({ playground, page }) => {
    await playground.replaceScript(TOUR);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await through(page).click();
    await expect(frame(page)).toBeVisible();
    await time(page).fill("2");
    await playground.cameraStops();
    const before = await ball(page);
    const { x, y } = await playground.middle();
    await take(page, x, y);
    await expect(frame(page)).toBeHidden();
    await expect(through(page)).toHaveAttribute("aria-pressed", "false");
    await expect(compass(page)).toBeVisible();
    await expect(page.locator("li[aria-selected=true]")).toHaveCount(0);
    await playground.cameraStops();
    const after = await ball(page);
    // The ball is in the middle, and a turn goes around it.
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(4);
    expect(Math.abs(after.wide / before.wide - 1)).toBeLessThan(0.03);
    await time(page).fill("4");
    await playground.cameraStops();
    expect(Math.abs((await ball(page)).wide / after.wide - 1)).toBeLessThan(0.03);
  });

for (const [width, height] of [[1440, 900], [390, 844], [844, 390]])
  test(`all of the picture is in a view of a window of ${width} by ${height}`, async ({ playground, page }) => {
    await playground.replaceScript(TOUR);
    await expect(through(page)).toBeVisible();
    await page.setViewportSize({ width, height });
    await through(page).click();
    await expect(frame(page)).toBeVisible();
    const [view, picture] = [(await page.locator("canvas").boundingBox())!, (await frame(page).boundingBox())!];
    expect(picture.width / picture.height).toBeCloseTo(16 / 9, 1);
    expect(picture.x).toBeGreaterThanOrEqual(view.x);
    expect(picture.y).toBeGreaterThanOrEqual(view.y);
    expect(picture.x + picture.width).toBeLessThanOrEqual(view.x + view.width);
    expect(picture.y + picture.height).toBeLessThanOrEqual(view.y + view.height);
  });
