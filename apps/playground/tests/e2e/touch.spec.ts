/** Every control answers the hand that touches it, and says how it went. */
import type { Locator, Page } from "@playwright/test";
import { expect, Playground, test } from "./playground.ts";

/** The values that a field shows, frame by frame, from now until the last one. The clock of the page is stopped. */
async function values(page: Page, field: Locator, last: string): Promise<string[]> {
  const seen = [await field.inputValue()];
  await expect(async () => {
    await page.clock.runFor(16);
    seen.push(await field.inputValue());
    expect(seen.at(-1)).toBe(last);
  }).toPass({ intervals: [0] });
  return seen;
}

test("the mark of a choice slides to the next one, and the arrow keys move it", async ({ playground: _, page }) => {
  await page.getByRole("radio", { name: "Material" }).click();
  await page.waitForTimeout(400);
  // The browser stops the movement where the test asks, so a slow machine sees the same places.
  const places = page.getByRole("radiogroup", { name: "Shading" }).evaluate(
    (group) =>
      new Promise<number[]>((seen) =>
        group.addEventListener("transitionrun", (event) => {
          const slide = group.getAnimations({ subtree: true }).find((animation) => (animation as CSSTransition).transitionProperty === "translate");
          if ((event as TransitionEvent).propertyName !== "translate" || !slide) return;
          const end = Number(slide.effect!.getComputedTiming().duration);
          slide.pause();
          seen(
            [0, end / 2, end].map((time) => {
              slide.currentTime = time;
              return Number.parseFloat(getComputedStyle(group, "::before").translate.replace("calc(", ""));
            }),
          );
          slide.finish();
        }),
      ),
  );
  await page.getByRole("radio", { name: "Wireframe" }).click();
  const [from, middle, to] = await places;
  expect(middle).toBeLessThan(from);
  expect(middle).toBeGreaterThan(to);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Solid" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Solid" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: "Material" })).toBeChecked();
});

test("a number that something else changed runs to its new value, and stops at the exact one", async ({ playground, page }) => {
  await playground.work('units("mm")\nplate = box(30, 20, 4)\n', "plate");
  const width = page.getByRole("textbox", { name: "box width" });
  await width.click();
  await page.keyboard.type("90");
  await page.keyboard.press("Enter");
  await expect(playground.properties).toContainText("90 × 20 × 4 mm");
  await playground.stopClock();
  await page.getByRole("button", { name: "Undo" }).click();
  const seen = await values(page, width, "30");
  expect(seen[0]).toBe("90");
  for (const value of seen) expect(value).toMatch(/^\d+$/);
  const numbers = seen.map(Number);
  expect(numbers).toEqual(numbers.toSorted((a, b) => b - a));
  expect(numbers.some((value) => value > 30 && value < 90)).toBe(true);
});

test("a number that still runs stops for the person who types in it", async ({ playground, page }) => {
  await playground.work('units("mm")\nplate = box(30, 20, 4)\n', "plate");
  const width = page.getByRole("textbox", { name: "box width" });
  await width.click();
  await page.keyboard.type("90");
  await page.keyboard.press("Enter");
  await expect(playground.properties).toContainText("90 × 20 × 4 mm");
  await playground.stopClock();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(async () => {
    await page.clock.runFor(16);
    expect(Number(await width.inputValue())).toBeLessThan(90);
  }).toPass({ intervals: [0] });
  expect(Number(await width.inputValue())).toBeGreaterThan(30);
  await width.click();
  await expect(width).toHaveValue("30");
  await page.clock.runFor(60);
  await page.keyboard.type("45");
  await expect(width).toHaveValue("45");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("box(45, 20, 4)");
});

test("a person who asked for less motion gets the end at once", async ({ playground, page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await playground.work('units("mm")\nplate = box(30, 20, 4)\n', "plate");
  const width = page.getByRole("textbox", { name: "box width" });
  await width.click();
  await page.keyboard.type("90");
  await page.keyboard.press("Enter");
  await expect(playground.properties).toContainText("90 × 20 × 4 mm");
  await playground.stopClock();
  await page.getByRole("button", { name: "Undo" }).click();
  expect([...new Set(await values(page, width, "30"))].filter((value) => value !== "90")).toEqual(["30"]);

  const shading = page.getByRole("radiogroup", { name: "Shading" });
  const slides = await shading.evaluateHandle((group) => {
    const slides: string[] = [];
    group.addEventListener("transitionrun", (event) => slides.push((event as TransitionEvent).propertyName));
    return slides;
  });
  const place = () => shading.evaluate((group) => getComputedStyle(group, "::before").translate);
  const before = await place();
  await page.getByRole("radio", { name: "Wireframe" }).click();
  await expect.poll(place).not.toBe(before);
  await page.waitForTimeout(300);
  expect(await slides.jsonValue()).not.toContain("translate");
});

test("the button itself says that it worked, and nothing around it moves", async ({ playground, page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // It arrives when the site has said that it has shared scenes.
  await page.getByRole("button", { name: "Invite" }).waitFor();
  const places = () => page.getByRole("banner").evaluate((bar) => [...bar.querySelectorAll(".actions > button, a")].map((piece) => piece.getBoundingClientRect().x));
  const before = await places();
  await playground.stopClock();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await places()).toEqual(before);
  await page.clock.runFor(3000);
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();

  await page.getByRole("button", { name: "Download" }).click();
  await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".glb" }).click()]);
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  expect(await places()).toEqual(before);
  await page.clock.runFor(3000);
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeVisible();
});

test("a link that did not reach the clipboard is not called copied", async ({ page, claude }) => {
  claude.willAnswer();
  await page.addInitScript(() => {
    const refuse = () => Promise.reject(new DOMException("no", "NotAllowedError"));
    Object.defineProperty(navigator, "clipboard", { value: { write: refuse, writeText: refuse } });
  });
  const playground = new Playground(page);
  await playground.open();
  await playground.stopClock();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Not copied" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toHaveCount(0);
});

test("an action from the search shows its result on its button", async ({ playground, page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await playground.stopClock();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("share");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
});
