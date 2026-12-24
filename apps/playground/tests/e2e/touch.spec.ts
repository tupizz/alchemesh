/** Every control answers the hand that touches it, and says how it went. */
import type { Page } from "@playwright/test";
import { expect, test } from "./playground.ts";

/** The values that something takes on the screen, frame by frame, while `act` runs and for a while after it. */
async function watch(page: Page, read: string, act: () => Promise<void>, ms = 600): Promise<string[]> {
  await page.evaluate(
    ([read, ms]) => {
      const seen: string[] = ((window as never as { seen: string[] }).seen = []);
      const look = new Function(`return (${read})`) as () => unknown;
      const until = performance.now() + (ms as number);
      const frame = () => {
        const value = String(look());
        if (seen.at(-1) !== value) seen.push(value);
        if (performance.now() < until) requestAnimationFrame(frame);
      };
      frame();
    },
    [read, ms + 1000] as const,
  );
  await act();
  await page.waitForTimeout(ms);
  return page.evaluate(() => (window as never as { seen: string[] }).seen);
}

const MARK = `getComputedStyle(document.querySelector("[aria-label=Shading]"), "::before").translate`;
const WIDTH = `document.querySelector("[aria-label='box width']").value`;

test("the mark of a choice slides to the next one, and the arrow keys move it", async ({ playground: _, page }) => {
  await page.getByRole("radio", { name: "Material" }).click();
  await page.waitForTimeout(400);
  const seen = await watch(page, MARK, () => page.getByRole("radio", { name: "Wireframe" }).click());
  expect(seen.length).toBeGreaterThan(3);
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
  const seen = await watch(page, WIDTH, () => page.getByRole("button", { name: "Undo" }).click());
  expect(seen[0]).toBe("90");
  expect(seen.at(-1)).toBe("30");
  expect(seen.length).toBeGreaterThan(4);
  for (const value of seen) expect(value).toMatch(/^\d+$/);
});

test("a person who asked for less motion gets the end at once", async ({ playground, page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await playground.work('units("mm")\nplate = box(30, 20, 4)\n', "plate");
  await page.getByRole("textbox", { name: "box width" }).click();
  await page.keyboard.type("90");
  await page.keyboard.press("Enter");
  await expect(playground.properties).toContainText("90 × 20 × 4 mm");
  expect(await watch(page, WIDTH, () => page.getByRole("button", { name: "Undo" }).click())).toEqual(["90", "30"]);
  expect((await watch(page, MARK, () => page.getByRole("radio", { name: "Wireframe" }).click())).length).toBe(2);
});

test("the button itself says that it worked, and nothing around it moves", async ({ playground: _, page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // It arrives when the site has said that it has shared scenes.
  await page.getByRole("button", { name: "Invite" }).waitFor();
  const places = () => page.getByRole("banner").evaluate((bar) => [...bar.querySelectorAll(".actions > button, a")].map((piece) => piece.getBoundingClientRect().x));
  const before = await places();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await places()).toEqual(before);
  await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();

  await page.getByRole("button", { name: "Download" }).click();
  await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".glb" }).click()]);
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  expect(await places()).toEqual(before);
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeVisible();
});

test("a link that did not reach the clipboard is not called copied", async ({ page, claude }) => {
  claude.willAnswer();
  await page.addInitScript(() => {
    const refuse = () => Promise.reject(new DOMException("no", "NotAllowedError"));
    Object.defineProperty(navigator, "clipboard", { value: { write: refuse, writeText: refuse } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Not copied" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toHaveCount(0);
});

test("an action from the search shows its result on its button", async ({ playground: _, page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("share");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
});
