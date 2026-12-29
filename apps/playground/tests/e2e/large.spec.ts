/** A part with 393,216 triangles: eight sides, divided seven times, make 48 * 4^6 squares. */
import type { Page } from "@playwright/test";
import { expect, Playground, test } from "./playground.ts";

const LARGE = "drum = cyl(1, 2, segs=8) | subsurf(4, crease=true) | subsurf(3, crease=true)\n";

/** How many corners of lines the page asked the graphics card for in one drawing, and how often it had its turn. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const seen = { corners: 0, turns: 0 };
    Object.assign(globalThis, { seen });
    const { drawArrays } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.drawArrays = function (kind, first, count) {
      if (kind === WebGL2RenderingContext.LINES) seen.corners = Math.max(seen.corners, count);
      drawArrays.call(this, kind, first, count);
    };
    const { postMessage } = Worker.prototype;
    // Holds the question about the lines, for as long as the test looks at the page without them.
    Worker.prototype.postMessage = function (this: Worker, ...message: [never]) {
      const go = () => postMessage.apply(this, message);
      if ("solid" in (message[0] as object)) Object.assign(globalThis, { letLinesGo: go });
      else go();
    };
  });

test("the lines of a large part come while the page goes on, and a click finds the part before and after", async ({ page }) => {
  test.setTimeout(120_000);
  await watch(page);
  const playground = new Playground(page);
  await playground.open();
  await playground.replaceScript(LARGE);
  await expect(playground.partNames).toHaveText(["drum"]);

  await page.getByRole("radio", { name: "Wireframe" }).click();
  await page.waitForFunction(() => "letLinesGo" in globalThis);
  const view = page.locator("canvas").first();
  await view.click();
  await expect(playground.properties).toContainText("drum");
  const corners = () => page.evaluate(() => (globalThis as unknown as { seen: { corners: number } }).seen.corners);
  const without = await corners();

  await page.evaluate(() => (globalThis as unknown as { letLinesGo(): void }).letLinesGo());
  // The sides turn 45 degrees into each other and get round, so the two rims are sharp, with eight edges each.
  // Seven divisions make 128 lines of an edge, and a line has two corners.
  const all = 2 * 16 * 128;
  await expect.poll(corners).toBe(all);
  expect(without).toBeLessThan(all);
  await page.keyboard.press("Escape");
  await view.click();
  await expect(playground.properties).toContainText("drum");
});
