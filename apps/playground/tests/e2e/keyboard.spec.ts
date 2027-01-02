/** The keyboard of a phone takes half of the screen, and what somebody writes about is in the other half. */
import type { Page } from "@playwright/test";
import { squares } from "./dropping.ts";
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

test.describe("a finger on the message box", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });

  test("the line being edited stays visible when the keyboard covers the rest of the draft", async ({ page }) => {
    await page.goto("/");
    const message = page.getByRole("textbox", { name: "Message" });
    const draft = Array.from({ length: 10 }, (_, i) => `Line ${i + 1}`).join("\n");
    await message.fill(draft);
    const at = draft.indexOf("Line 5") + "Line 5".length;
    await message.evaluate((field: HTMLTextAreaElement, at) => field.setSelectionRange(at, at), at);
    await page.setViewportSize({ width: 844, height: 165 });
    await expectInside(page, ".composer", 0, 165);
    await expect.poll(() => message.evaluate((field) => {
      const style = getComputedStyle(field);
      const line = parseFloat(style.lineHeight);
      const top = parseFloat(style.paddingTop) + 4 * line - field.scrollTop;
      return top >= 0 && top + line <= field.clientHeight;
    }), { timeout: 3000 }).toBe(true);
    await message.press("!");
    await expect(message).toHaveValue(draft.replace("Line 5", "Line 5!"));
  });

  test("a long draft about a part keeps the last line and Send above either keyboard", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("tab", { name: "Parts" }).tap();
    await page.getByRole("button", { name: "shade", exact: true }).tap();
    await page.getByRole("tab", { name: "Chat" }).tap();
    const message = page.getByRole("textbox", { name: "Message" });
    const picking = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add a picture" }).tap();
    await (await picking).setFiles({ name: "lamp.png", mimeType: "image/png", buffer: squares(80, 80) });
    await expect(page.getByRole("img", { name: "Picture 1" })).toBeVisible();
    const draft = "a long line\n".repeat(9) + "the last line";
    await message.fill(draft);
    await message.press("End");
    const hiddenBelow = () => message.evaluate((field) => field.scrollHeight - field.scrollTop - field.clientHeight);
    await page.setViewportSize({ width: 844, height: 165 });
    await expectInside(page, ".composer", 0, 165);
    await expect(message).toBeInViewport({ ratio: 1 });
    await expect.poll(hiddenBelow, { timeout: 3000 }).toBeLessThanOrEqual(1);
    await expect(page.getByRole("button", { name: "Send" })).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 844, height: 390 });
    await show(page, { height: 165, offsetTop: 225 });
    await expectInside(page, ".composer", 225, 390);
    await expectInside(page, ".composer textarea", 225, 390);
    await expectInside(page, ".composer .send", 225, 390);
    await expect.poll(hiddenBelow, { timeout: 3000 }).toBeLessThanOrEqual(1);
    await show(page, { height: 390, offsetTop: 0 });
    await page.setViewportSize({ width: 360, height: 318 });
    await show(page, { height: 318, offsetTop: 0 });
    await expectInside(page, ".composer .send", 0, 318);
    await expect(page.getByRole("button", { name: "Send" })).toBeInViewport({ ratio: 1 });
    await expect(message).toHaveValue(draft);
  });
});
