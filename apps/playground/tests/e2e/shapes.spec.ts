import type { Page } from "@playwright/test";
import { expect, test } from "./playground.ts";

test.use({ startsWithScript: false });

const plus = (page: Page) => page.getByRole("region", { name: "3D view" }).getByRole("button", { name: "Add a shape" });
const shapes = (page: Page) => page.getByRole("group", { name: "Add a shape" });

test("somebody who writes no code adds a shape from the scene, and can move it at once", async ({ playground, page }) => {
  await plus(page).click();
  await shapes(page).getByRole("button", { name: "Ring" }).click();
  await expect(shapes(page)).toBeHidden();
  await expect(playground.partNames.filter({ hasText: "ring_1" })).toBeVisible();
  await expect(playground.properties.getByRole("heading")).toHaveText("ring_1");
  await expect(page.getByRole("radio", { name: "Move" })).toBeVisible();
});

test("the keyboard walks over the shapes, and leaves them where it came from", async ({ playground, page }) => {
  await plus(page).focus();
  await page.keyboard.press("Enter");
  await expect(shapes(page).getByRole("button", { name: "Box" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(plus(page)).toBeFocused();

  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(shapes(page).getByRole("button", { name: "Sphere" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(playground.partNames.filter({ hasText: "cylinder_1" })).toBeVisible();
});

test("the list of parts opens the same shapes, beside its own button", async ({ playground, page }) => {
  const button = page.getByRole("region", { name: "Parts" }).getByRole("button", { name: "Add a shape" });
  await button.click();
  const [menu, from] = [(await shapes(page).boundingBox())!, (await button.boundingBox())!];
  expect(menu.y - (from.y + from.height)).toBeLessThan(20);
  expect(Math.abs(menu.x + menu.width - (from.x + from.width))).toBeLessThan(20);
  await shapes(page).getByRole("button", { name: "Cone" }).click();
  await expect(playground.partNames.filter({ hasText: "cone_1" })).toBeVisible();
});

test("a file of the person is one of the choices", async ({ playground: _, page }) => {
  await plus(page).click();
  const chooser = page.waitForEvent("filechooser");
  await shapes(page).getByRole("button", { name: "File" }).click();
  await chooser;
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true });

  test("the shapes are pictures that a finger can reach without another tab", async ({ playground: _, page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await plus(page).tap();
    for (const shape of await shapes(page).getByRole("button").all()) {
      await expect(shape).toBeInViewport({ ratio: 1 });
      const { width, height } = (await shape.boundingBox())!;
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
    }
    for (const picture of await shapes(page).locator("img").all()) await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await shapes(page).getByRole("button", { name: "Sphere" }).tap();
    await expect(page.getByText("6 parts")).toBeVisible();
    await expect(page.getByRole("radio", { name: "Move" })).toBeVisible();
  });
});
