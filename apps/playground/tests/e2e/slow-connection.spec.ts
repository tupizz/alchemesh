/** A first visit on a train. Only the network stands in for something here. */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("the engine travels while the worker is still on its way, and only once", async ({ page }) => {
  const worker = Promise.withResolvers<void>();
  await page.route(/turbopack-worker[^/]*\.js/, async (route) => {
    await worker.promise;
    await route.continue();
  });
  let requests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith(".wasm")) requests++;
  });
  await page.goto("/");
  await expect.poll(() => requests).toBe(1);
  worker.resolve();
  await expect(page.locator(".stats")).toContainText("5 parts");
  expect(requests).toBe(1);
});

test("the film posters wait until someone goes down the page", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (/\/about\/(editor|terminal)\.webp$/.test(request.url())) asked.push(request.url());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about");
  await page.locator("section[data-live]").waitFor();
  expect(asked).toEqual([]);
  const film = page.locator('video[src="/about/editor.mp4"]');
  await film.scrollIntoViewIfNeeded();
  await expect.poll(() => asked.some((url) => url.endsWith("/editor.webp"))).toBe(true);
});

test("on a tablet the demo film leaves the connection to the first scene", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  const engine = Promise.withResolvers<void>();
  await page.route("**/*.wasm", async (route) => {
    await engine.promise;
    await route.continue();
  });
  const films: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(".mp4")) films.push(request.url());
  });
  await page.goto("/");
  await expect(page.getByRole("status", { name: "Scene" })).toHaveText("Loading the engine");
  expect(films).toEqual([]);
  engine.resolve();
  await expect(page.locator(".stats")).toContainText("5 parts");
  await expect.poll(() => films.length).toBeGreaterThan(0);
});
