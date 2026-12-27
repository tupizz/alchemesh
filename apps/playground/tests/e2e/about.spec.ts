import { expect, type Page, test } from "@playwright/test";

const live = (page: Page) => page.locator("section[data-live]");
const object = (page: Page, name: string) => page.getByRole("link", { name, exact: true });

/** How bright the table is beside an object, from 0 to 255. */
async function light(page: Page, name: string): Promise<number> {
  const box = (await object(page, name).boundingBox())!;
  const picture = await page.screenshot({ clip: { x: box.x + box.width / 2 - 15, y: box.y + box.height + 8, width: 30, height: 10 } });
  return page.evaluate(async (bytes) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    return data.reduce((sum, value, i) => sum + (i % 4 === 3 ? 0 : value), 0) / (data.length * 0.75);
  }, [...picture]);
}

/** Counts what the page draws, before its own code. */
const countDraws = (page: Page) =>
  page.addInitScript(() => {
    const draw = WebGL2RenderingContext.prototype.drawElements;
    Object.assign(globalThis, { draws: 0 });
    WebGL2RenderingContext.prototype.drawElements = function (...what) {
      (globalThis as unknown as { draws: number }).draws++;
      draw.apply(this, what);
    };
  });
const draws = (page: Page) => page.evaluate(() => (globalThis as unknown as { draws: number }).draws);

test.describe("with a pointer", () => {
  test("the lamp turns to the pointer, and a click opens the object in the editor", async ({ page }) => {
    const broken: string[] = [];
    page.on("console", (message) => message.type() === "error" && broken.push(message.text()));
    await page.goto("/about");
    await live(page).waitFor();
    await object(page, "Spring").hover();
    await expect.poll(() => light(page, "Flange")).toBeLessThan(40);
    await object(page, "Flange").hover();
    await expect.poll(() => light(page, "Flange")).toBeGreaterThan(80);
    expect(broken).toEqual([]);

    await object(page, "Flange").click();
    await expect(page.locator(".cm-content")).toContainText("flange");
    expect(new URL(page.url()).pathname).toBe("/");
  });

  test("the keyboard reaches the editor first and then every object", async ({ page }) => {
    await page.goto("/about");
    await live(page).waitFor();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Open the editor" })).toBeFocused();
    for (const name of ["Spring", "Mug", "Die", "Duck", "Rook", "Gear", "Flange", "Vase"]) {
      await page.keyboard.press("Tab");
      await expect(object(page, name)).toBeFocused();
    }
    await expect.poll(() => light(page, "Spring")).toBeLessThan(40);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the first tap lights an object, and the second one opens it", async ({ page }) => {
    await page.goto("/about");
    await live(page).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await object(page, "Rook").tap();
    await expect(object(page, "Rook").locator("span")).toHaveCSS("opacity", "1");
    expect(new URL(page.url()).pathname).toBe("/about");
    await object(page, "Rook").tap();
    await page.waitForURL((url) => url.pathname === "/" && url.hash.startsWith("#s="));
  });
});

test("with less motion the pointer moves nothing, and a click still moves the light at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await countDraws(page);
  await page.goto("/about");
  await live(page).waitFor();
  await page.waitForTimeout(500);
  const before = await draws(page);
  await page.mouse.move(700, 700, { steps: 5 });
  await page.waitForTimeout(300);
  expect(await draws(page)).toBe(before);
  await page.mouse.down();
  const once = await draws(page);
  expect(once).toBeGreaterThan(before);
  await page.waitForTimeout(300);
  expect(await draws(page)).toBe(once);
});

test("the lamp gets there as soon when the computer draws slowly", async ({ page }) => {
  // Four pictures a second, as without a graphics card.
  await page.addInitScript(() => {
    const ask = requestAnimationFrame;
    globalThis.requestAnimationFrame = (draw) =>
      ask((time) => {
        const end = performance.now() + 250;
        while (performance.now() < end);
        draw(time);
      });
  });
  await countDraws(page);
  await page.goto("/about");
  await live(page).waitFor();
  // From the move of the pointer to the last picture. The first pictures of the page come before.
  const took = await page.evaluate(async () => {
    const drawn = () => (globalThis as unknown as { draws: number }).draws;
    const rest = async () => {
      let last = performance.now();
      for (let count = drawn(); performance.now() - last < 1000; await new Promise((resolve) => setTimeout(resolve, 20))) {
        if (drawn() !== count) [count, last] = [drawn(), performance.now()];
      }
      return last;
    };
    await rest();
    const start = performance.now();
    document.querySelector("section")!.dispatchEvent(new PointerEvent("pointermove", { clientX: 500, clientY: 720 }));
    return (await rest()) - start;
  });
  expect(took).toBeGreaterThan(250);
  expect(took).toBeLessThan(2500);
});

test("without WebGL a picture stands there, and the way to the editor works", async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) => unknown;
    Object.assign(HTMLCanvasElement.prototype, {
      getContext(this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
        return kind.startsWith("webgl") ? null : get.call(this, kind, ...rest);
      },
    });
  });
  const said = page.waitForEvent("console", (message) => message.text().includes("stays a picture"));
  await page.goto("/about");
  await said;
  await expect(live(page)).toHaveCount(0);
  expect(await page.locator("section img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(1000);
  // Nobody can say which object a link would open.
  await expect(page.locator("[data-object]:visible")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open the editor" })).toHaveAttribute("href", "/");
});

test("the editor loads nothing of this page", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  await page.goto("/");
  await page.locator(".cm-content").waitFor();
  await page.waitForLoadState("networkidle");
  expect(asked.filter((path) => path.includes("about"))).toEqual([]);
});
