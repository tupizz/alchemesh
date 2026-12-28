import type { Locator, Page } from "@playwright/test";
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

const centre = async (thing: Locator) => {
  const { x, y, width, height } = (await thing.boundingBox())!;
  return { x: x + width / 2, y: y + height / 2 };
};

test("a pointer at rest over the plus shows the shapes, and one click adds one", async ({ playground, page }) => {
  await playground.message.click();
  const from = await centre(plus(page));
  await page.mouse.move(from.x, from.y);
  await expect(shapes(page)).toBeVisible();
  // Whoever writes goes on writing.
  await page.keyboard.type("a");
  await expect(playground.message).toHaveValue("a");
  // A slow hand goes to the last picture on a straight line.
  const last = await centre(shapes(page).getByRole("button", { name: "File" }));
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(from.x + ((last.x - from.x) * i) / 12, from.y + ((last.y - from.y) * i) / 12);
    await page.waitForTimeout(90);
    await expect(shapes(page)).toBeVisible();
  }
  await shapes(page).getByRole("button", { name: "Box" }).click();
  await expect(shapes(page)).toBeHidden();
  await expect(playground.partNames.filter({ hasText: "box_1" })).toBeVisible();
});

test("whoever writes and then adds a shape works in the scene from there", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\npin = cyl(2, 6)\n');
  await expect(playground.partNames).toHaveText(["pin"]);
  const { x, y } = await centre(plus(page));
  await page.mouse.move(x, y);
  await expect(shapes(page)).toBeVisible();
  // Whoever only looks at the shapes and goes away still writes.
  await page.mouse.move(x + 500, y + 500);
  await expect(shapes(page)).toBeHidden();
  await page.keyboard.type("# short");
  await expect(playground.script).toContainText("# short");

  await page.mouse.move(x, y);
  await expect(shapes(page)).toBeVisible();
  await shapes(page).getByRole("button", { name: "Box" }).click();
  await expect(playground.partNames).toHaveText(["box_1", "pin"]);

  // Each of these keys would be a letter in the script, or take one away.
  await page.keyboard.press("Shift+A");
  await expect(shapes(page)).toBeVisible();
  await page.keyboard.press("2");
  await expect(playground.partNames).toHaveText(["box_1", "cylinder_1", "pin"]);
  await page.keyboard.press("g");
  await expect(page.getByRole("status").filter({ hasText: "Move" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Delete");
  await expect(playground.partNames).toHaveText(["box_1", "pin"]);
  await expect(playground.script).toContainText("box_1 = box(");
  await expect(playground.scriptError).toBeHidden();
});

test("a pointer that only goes over the plus opens nothing, and one that goes away closes the shapes", async ({ playground: _, page }) => {
  const { x, y } = await centre(plus(page));
  await page.mouse.move(x - 60, y);
  await page.mouse.move(x + 60, y, { steps: 6 });
  await page.waitForTimeout(500);
  await expect(shapes(page)).toBeHidden();
  await page.mouse.move(x, y);
  await expect(shapes(page)).toBeVisible();
  await page.mouse.move(x + 500, y + 400);
  await expect(shapes(page)).toBeHidden();
});

test("a click on the plus never closes what the pointer just opened, and the next click does", async ({ playground: _, page }) => {
  const { x, y } = await centre(plus(page));
  await page.mouse.move(x, y);
  await expect(shapes(page)).toBeVisible();
  await page.mouse.click(x, y);
  await expect(shapes(page)).toBeVisible();
  // It was asked for, so it stays when the pointer goes.
  await page.mouse.move(x + 500, y + 400);
  await page.waitForTimeout(600);
  await expect(shapes(page)).toBeVisible();
  await page.mouse.click(x, y);
  await expect(shapes(page)).toBeHidden();
});

test("the key opens the shapes with their numbers, and a number adds one", async ({ playground, page }) => {
  const numbers = shapes(page).locator("kbd");
  await plus(page).click();
  await expect(numbers.first()).toBeHidden();
  await page.keyboard.press("Escape");
  await page.mouse.move(700, 600);
  await page.keyboard.press("Shift+A");
  await expect(shapes(page)).toBeVisible();
  for (let i = 0; i < 8; i++) await expect(numbers.nth(i)).toBeVisible();
  await page.keyboard.press("2");
  await expect(shapes(page)).toBeHidden();
  await expect(playground.partNames.filter({ hasText: "cylinder_1" })).toBeVisible();
  // With the shapes closed, a number is a view again.
  await page.keyboard.press("3");
  await playground.cameraStops();
  await expect(playground.partNames).toHaveCount(6);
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

  test("a finger goes from the plus to a shape without a lift, and a tap opens and closes", async ({ playground: _, page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const touch = await page.context().newCDPSession(page);
    const finger = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
    const from = await centre(plus(page));
    await finger("touchStart", from);
    await expect(shapes(page)).toBeVisible();
    // Long enough for a tip, whose touch presses nothing.
    await page.waitForTimeout(700);
    const to = await centre(shapes(page).getByRole("button", { name: "Cone" }));
    for (let i = 1; i <= 6; i++) await finger("touchMove", { x: from.x + ((to.x - from.x) * i) / 6, y: from.y + ((to.y - from.y) * i) / 6 });
    await finger("touchEnd");
    await expect(shapes(page)).toBeHidden();
    await expect(page.getByText("6 parts")).toBeVisible();

    await plus(page).tap();
    await expect(shapes(page)).toBeVisible();
    await page.waitForTimeout(400);
    await expect(shapes(page)).toBeVisible();
    await plus(page).tap();
    await expect(shapes(page)).toBeHidden();
    await expect(page.getByText("6 parts")).toBeVisible();
  });
});
