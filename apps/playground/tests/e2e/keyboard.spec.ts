/** The keyboard of a phone takes half of the screen, and what somebody writes about is in the other half. */
import type { Page } from "@playwright/test";
import { expect, test } from "./playground.ts";

/** What an iPhone 17 shows above its keyboard, as its Safari told: it moved the page up to the message box. */
const IPHONE = { page: { width: 402, height: 714 }, seen: { height: 384, offsetTop: 330 } };

/** Safari lays the keyboard over the page and tells it only here. A browser of a desktop has no such keyboard. */
const show = (page: Page, seen: { height: number; offsetTop: number; scale?: number }) =>
  page.evaluate((seen) => {
    for (const [name, value] of Object.entries(seen)) Object.defineProperty(visualViewport, name, { value, configurable: true });
    for (const name of ["resize", "scroll"]) visualViewport!.dispatchEvent(new Event(name));
  }, seen);

/** From the top to the bottom of it, in the page. */
const spanOf = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return { top, bottom };
  });

const expectInside = async (page: Page, selector: string, from: number, to: number) =>
  expect(async () => {
    const { top, bottom } = await spanOf(page, selector);
    expect(top).toBeGreaterThanOrEqual(from);
    expect(bottom).toBeLessThanOrEqual(to);
  }).toPass({ timeout: 5_000 });

test("on an iPhone the scene stays above the keyboard while somebody writes", async ({ playground: _, page }) => {
  await page.setViewportSize(IPHONE.page);
  const before = [await spanOf(page, "canvas"), await spanOf(page, ".composer")];
  await page.getByRole("textbox", { name: "Message" }).click();
  await show(page, IPHONE.seen);
  const { offsetTop, height } = IPHONE.seen;
  await expectInside(page, "canvas", offsetTop, offsetTop + height);
  await expectInside(page, ".composer", offsetTop, offsetTop + height);
  const canvas = await spanOf(page, "canvas");
  expect(canvas.bottom - canvas.top).toBeGreaterThan(120);
  // Safari can also move the page back while the keyboard is there.
  await show(page, { height, offsetTop: 0 });
  await expectInside(page, "canvas", 0, height);
  await expectInside(page, ".composer", 0, height);
  await show(page, { height: IPHONE.page.height, offsetTop: 0 });
  await expect.poll(async () => [await spanOf(page, "canvas"), await spanOf(page, ".composer")]).toEqual(before);
});

test("a page that gets lower keeps the scene and the message box, and clears the scene of its buttons", async ({ playground: _, page }) => {
  // Chrome on Android makes the page lower only when it says so.
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /interactive-widget=resizes-content/);
  await page.setViewportSize({ width: 412, height: 400 });
  const frame = page.getByRole("button", { name: "Frame all" });
  await expect(frame).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).click();
  await expectInside(page, "canvas", 0, 400);
  await expectInside(page, ".composer", 0, 400);
  await expect(frame).toBeHidden();
  // A screen that is always this low keeps them.
  await page.getByRole("textbox", { name: "Message" }).blur();
  await expect(frame).toBeVisible();
});

test("a look from nearer with two fingers moves nothing", async ({ playground: _, page }) => {
  await page.setViewportSize(IPHONE.page);
  const before = await spanOf(page, ".composer");
  await show(page, { height: 357, offsetTop: 200, scale: 2 });
  await page.evaluate(() => new Promise((seen) => requestAnimationFrame(() => requestAnimationFrame(seen))));
  expect(await spanOf(page, ".composer")).toEqual(before);
});

/** A phone on its side, between the bars of its browser: an iPhone 17 and a wide Android. The keyboard takes half of that. */
for (const [width, height] of [[740, 340], [892, 360]])
  test(`on its side, ${width} by ${height}, a phone shows the scene beside the panel, also while somebody writes`, async ({ playground, page }) => {
    await page.setViewportSize({ width, height });
    const size = async () => (await page.locator("canvas").boundingBox())!;
    expect((await size()).height).toBeGreaterThan(height * 0.8);
    expect((await size()).width).toBeGreaterThan(width * 0.4);
    await page.getByRole("tab", { name: "Parts" }).click();
    await playground.parts.getByRole("button", { name: "shade", exact: true }).click();
    await expect(playground.properties.getByRole("button", { name: "Delete" })).toBeInViewport({ ratio: 1 });
    await page.getByRole("tab", { name: "Chat" }).click();
    await playground.message.click();

    // Chrome makes the page lower.
    await page.setViewportSize({ width, height: 165 });
    await expectInside(page, ".composer", 0, 165);
    await expectInside(page, "canvas", 0, 165);
    expect((await size()).height).toBeGreaterThan(120);
    await page.setViewportSize({ width, height });
    await expectInside(page, ".tabs", 0, height);

    // Safari lays the keyboard over it.
    await show(page, { height: 165, offsetTop: height - 165 });
    await expectInside(page, ".composer", height - 165, height);
    await expectInside(page, "canvas", height - 165, height);
    await expect(page.getByRole("tab", { name: "Parts" })).toBeHidden();
    await show(page, { height, offsetTop: 0 });
    await expect(page.getByRole("tab", { name: "Parts" })).toBeVisible();
  });
