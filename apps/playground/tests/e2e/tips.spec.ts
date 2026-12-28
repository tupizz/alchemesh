/** What a control is, and which key it has, without reading a manual. */
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./playground.ts";

const tip = (page: Page) => page.getByRole("tooltip");
/** Longer than the pause that a tip waits for. */
const LONG = 900;

test("a pause over an icon says its name and its key, and the next icon says it at once", async ({ playground, page }) => {
  await playground.fit();
  await playground.stopClock();
  await page.getByRole("button", { name: "Frame all" }).hover();
  await page.clock.runFor(200);
  await expect(tip(page)).toBeHidden();
  await page.clock.runFor(LONG);
  await expect(tip(page)).toContainText("Frame all");
  await expect(tip(page).locator("kbd")).toHaveText(["Home"]);
  await expect(tip(page)).toContainText("Fits the whole scene in the view");

  await page.getByRole("button", { name: "Perspective" }).hover();
  await page.clock.runFor(16);
  await expect(tip(page)).toContainText("Perspective");
  await page.mouse.move(600, 500);
  await expect(tip(page)).toBeHidden();
});

test("a button with its name on it gets no tip, and a disabled one says why", async ({ playground: _, page }) => {
  await page.getByRole("button", { name: "Download" }).hover();
  await page.waitForTimeout(LONG);
  await expect(tip(page)).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).hover();
  await expect(tip(page)).toContainText("Nothing to undo");
});

test("the three tools say their names, and the tip adds only the key", async ({ playground, page }) => {
  await playground.parts.getByRole("button", { name: "shade", exact: true }).click();
  const tools = page.getByRole("radiogroup", { name: "Tool" });
  await tools.getByRole("radio", { name: "Rotate" }).hover();
  await expect(tip(page).locator("kbd")).toHaveText(["R"]);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const name of ["Move", "Rotate", "Scale"]) {
      const word = tools.getByText(name, { exact: true });
      await expect(word).toBeInViewport({ ratio: 1 });
      expect(await word.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    }
  }
});

test("the keyboard opens a tip, and Escape closes only the tip", async ({ playground, page }) => {
  await playground.parts.getByRole("button", { name: "shade", exact: true }).click();
  await page.waitForTimeout(LONG);
  await expect(tip(page)).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Hide shade" })).toBeFocused();
  await expect(tip(page)).toContainText("Hide shade");
  await page.keyboard.press("Escape");
  await expect(tip(page)).toBeHidden();
  await expect(playground.properties.getByRole("heading")).toHaveText("shade");
  await page.keyboard.press("Escape");
  await expect(playground.properties).toHaveCount(0);
});

test("a tip covers no other control, and stays on the screen", async ({ playground, page }) => {
  await playground.parts.getByRole("button", { name: "shade", exact: true }).click();
  const controls = page.locator("[data-tip]:visible, [data-command]:visible");
  const covered: string[] = [];
  let shown = 0;
  await playground.stopClock();
  for (const control of await controls.all()) {
    await control.hover({ force: true });
    await page.clock.runFor(LONG);
    if (!(await tip(page).isVisible())) continue;
    shown++;
    const mistake = await control.evaluate((own) => {
      const tip = document.querySelector("[role=tooltip]")!.getBoundingClientRect();
      if (tip.left < 0 || tip.top < 0 || tip.right > innerWidth || tip.bottom > innerHeight) return "leaves the screen";
      const meets = [...document.querySelectorAll("button, a[href], input, select, [role=button]")].filter((other) => {
        // What people see of it: a row of the list is wider than its name.
        const range = document.createRange();
        range.selectNodeContents(other);
        const seen = range.getBoundingClientRect();
        const box = seen.width ? seen : other.getBoundingClientRect();
        const isSeen = box.width > 0 && !!other.checkVisibility({ visibilityProperty: true });
        return isSeen && !own.contains(other) && !other.contains(own) && box.left < tip.right && tip.left < box.right && box.top < tip.bottom && tip.top < box.bottom;
      });
      return meets.map((other) => other.getAttribute("aria-label") ?? other.textContent).join(", ");
    });
    if (mistake) covered.push(`${await control.getAttribute("aria-label")} covers ${mistake}`);
  }
  expect(shown).toBeGreaterThan(15);
  expect(covered).toEqual([]);
});

test("the cross of a window says its key, and the key closes the window from there", async ({ playground: _, page }) => {
  for (const [name, title] of [[/^Projects/, "Projects"], ["Connect Claude or GPT", "Connect"]] as const) {
    await page.getByRole("button", { name, exact: typeof name === "string" }).click();
    const window = page.getByRole("dialog", { name: title });
    await window.getByRole("button", { name: "Close" }).hover();
    await expect(tip(page)).toContainText("Close");
    await expect(tip(page).locator("kbd")).toHaveText(["Esc"]);
    await page.keyboard.press("Escape");
    await expect(window).toBeHidden();
    await expect(tip(page)).toBeHidden();
  }
});

test("whoever comes to the script with the keyboard reads how to leave it, and that works", async ({ playground, page }) => {
  await page.getByRole("button", { name: "Script", exact: true }).focus();
  await expect(async () => {
    await page.keyboard.press("Tab");
    await expect(playground.script).toBeFocused({ timeout: 100 });
  }).toPass({ intervals: [0] });
  await expect(tip(page)).toContainText("Esc, then Tab, leaves it");
  await expect(playground.script).toHaveAccessibleDescription("Esc, then Tab, leaves it");
  const before = await playground.script.innerText();
  await page.keyboard.press("Escape");
  await expect(tip(page)).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(playground.script).not.toBeFocused();
  expect(await playground.script.innerText()).toBe(before);
  // A click is for writing, and needs no such words.
  await playground.script.click();
  await page.waitForTimeout(LONG);
  await expect(tip(page).filter({ hasText: "leaves it" })).toBeHidden();
});

test("on a phone nothing invisible lies between the scene and the panel", async ({ playground: _, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("tab", { name: "Parts" })).toBeVisible();
  await expect(page.getByRole("separator")).toHaveCount(0);
});

test("the script says what an operation does and how to write it", async ({ playground, page }) => {
  await playground.replaceScript('# cyl(1, 2)\ndef leg(h) = cyl(2, h)\na = leg(9) | bevel(all, 0.2)\nb = pipe(5, 4, 9)\n');
  const line = (text: string) => playground.script.locator(".cm-line").filter({ hasText: text });
  await word(line("b = pipe"), "pipe");
  await expect(tip(page)).toContainText("pipe(ro, ri, h)");
  await expect(tip(page)).toContainText("Hollow cylinder");
  await word(line("| bevel"), "bevel");
  await expect(tip(page)).toContainText("bevel(edges, w, segs=1)");
  // A comment is not code, and nobody but the person knows what their own macro does.
  for (const [text, name] of [["# cyl", "cyl"], ["a = leg", "leg"]]) {
    await word(line(text), name);
    await page.waitForTimeout(LONG);
    await expect(tip(page)).toBeHidden();
  }
  await page.mouse.move(700, 500);
  await word(line("b = pipe"), "pipe");
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press("F1");
  await expect(tip(page)).toContainText("Hollow cylinder");
  await expect(page.locator("[aria-live]").filter({ hasText: "Hollow cylinder" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(tip(page)).toBeHidden();
  await page.keyboard.type("x");
  await expect(playground.script).toContainText("x");
});

test("a long touch opens a tip and does not press the button", async ({ browser, playground: _ }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: "http://localhost:4174", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("tab", { name: "Parts" }).tap();
  const eye = page.getByRole("button", { name: "Hide shade" });
  const { x, y, width, height } = (await eye.boundingBox())!;
  const touch = await context.newCDPSession(page);
  const at = { x: x + width / 2, y: y + height / 2 };
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await expect(tip(page)).toContainText("Hide shade");
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(100);
  await expect(eye).toHaveCount(1);
  await expect(tip(page)).toBeHidden();
  await eye.tap();
  await expect(page.getByRole("button", { name: "Show shade" })).toBeVisible();
  await page.waitForTimeout(LONG);
  await expect(tip(page)).toBeHidden();
  await context.close();
});

/** Puts the pointer over a word of a line. */
async function word(line: Locator, text: string): Promise<void> {
  const at = await line.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const from = node.textContent!.indexOf(text);
      if (from < 0) continue;
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, from + text.length);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }
    return null;
  }, text);
  await line.page().mouse.move(at!.x, at!.y);
}
