/** A part with 393,216 triangles: eight sides, divided seven times, make 48 * 4^6 squares. */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { withMemoryLimit } from "../../../mcp/src/memory.mjs";
import { toLink } from "../../src/studio/share.ts";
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

/** 60 corners and seven divisions make 245,760 squares, or 491,520 triangles. With eight sides there are 393,216. */
const drum = (sides: number) => `drum = cyl(1, 2, segs=${sides}) | subsurf(4) | subsurf(3)\n`;

test("a click on a part above 400,000 triangles is about all of it, and the panel has only what works there", async ({ page }) => {
  test.setTimeout(120_000);
  const playground = new Playground(page);
  await playground.open();
  const heading = playground.properties.getByRole("heading");
  const width = playground.properties.getByLabel("Width", { exact: true });
  const { x, y } = await playground.middle();

  await playground.work(drum(8), "drum");
  await expect(width).toBeEnabled({ timeout: 60_000 });
  await page.mouse.click(x, y);
  // The step that made the side.
  await expect(heading).toHaveText("drum subsurf");

  await page.keyboard.press("Escape");
  await playground.work(drum(10), "drum");
  await expect(page.getByRole("region", { name: "3D view" })).toContainText("491,520 triangles");
  await expect(heading).toHaveText("drum");
  // The measure is there to read.
  await expect(playground.properties).toContainText("Width");
  await expect(width).toHaveCount(0);
  await page.mouse.click(x, y);
  await page.keyboard.press("f");
  await page.keyboard.press("e");
  await expect(heading).toHaveText("drum");
  await expect(playground.properties.locator("[disabled]")).toHaveCount(0);

  // What works on a whole part: its colour.
  await playground.properties.getByRole("textbox", { name: "Color" }).fill("#c02020");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("color(");
  await expect(playground.scriptError).toBeHidden();
});

const NINE = "cube = box(2, 2, 2) | subsurf(4) | subsurf(4) | subsurf(1)\n";
const linkTo = (script: string) => toLink(script, "http://localhost:4174/");
const view = (page: Page) => page.getByRole("region", { name: "3D view" });

test("a cube that is divided 9 times opens, the view turns meanwhile, and one division more leaves it there", async ({ page }) => {
  // A link has no limit of time, and a machine without a graphics card draws each of these frames for seconds.
  test.setTimeout(240_000);
  const playground = new Playground(page);
  await playground.appear(await linkTo(NINE));
  await expect(playground.stopCalculating).toBeVisible({ timeout: 60_000 });
  const compass = page.getByRole("button", { name: "Top view" });
  const before = await compass.boundingBox();
  await page.keyboard.press("1");
  await expect.poll(async () => JSON.stringify(await compass.boundingBox())).not.toBe(JSON.stringify(before));
  await expect(playground.stopCalculating).toBeVisible();

  // 2 * 6 * 4^9
  await expect(view(page)).toContainText("3,145,728 triangles", { timeout: 120_000 });
  await playground.replaceScript(NINE.replace("subsurf(1)", "subsurf(2)"));
  // 6 * 4^10 squares
  await expect(playground.scriptError).toContainText("6291456 faces", { timeout: 60_000 });
  await expect(playground.scriptError).toContainText("4000000");
  await expect(view(page)).toContainText("3,145,728 triangles");
});

test("when the memory runs out the page says so, keeps the scene of before, and the next script works", async ({ page }) => {
  test.setTimeout(120_000);
  // Room for a small scene, and not for the 175 MB of 8 divisions.
  await page.route("**/*.wasm", async (route) => {
    const response = await route.fetch();
    const module = await response.body();
    const isEngine = module.length > 2_000_000;
    await route.fulfill({ response, body: isEngine ? withMemoryLimit(module, 100 * 16) : module });
  });
  const playground = new Playground(page);
  await playground.open();
  await playground.replaceScript("small = box(1, 1, 1)\n");
  await expect(playground.partNames).toHaveText(["small"]);
  await playground.replaceScript("large = box(1, 1, 1) | subsurf(4) | subsurf(4)\n");
  await expect(playground.scriptError).toContainText("memory", { timeout: 60_000 });
  await expect(playground.scriptError).toContainText("fewer divisions");
  await expect(playground.partNames).toHaveText(["small"]);
  await playground.replaceScript("next = box(1, 1, 1)\n");
  await expect(playground.partNames).toHaveText(["next"]);
  await expect(playground.scriptError).toBeHidden();
});
