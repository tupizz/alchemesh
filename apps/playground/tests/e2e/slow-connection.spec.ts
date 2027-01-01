/** A first visit on a train. Only the network stands in for something here. */
import { expect, test } from "@playwright/test";
import { toLink } from "../../src/studio/share.ts";
import { moduleDownloads } from "./engine-work.ts";
import { fontsReturn } from "./fonts.ts";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("the engine travels while the worker is still on its way, and only once", async ({ page }) => {
  const worker = Promise.withResolvers<void>();
  await page.route(/turbopack-worker[^/]*\.js/, async (route) => {
    await worker.promise;
    await route.continue();
  });
  const requests = moduleDownloads(page);
  await page.goto("/");
  await expect.poll(() => requests.length).toBe(1);
  worker.resolve();
  await expect(page.locator(".stats")).toContainText("5 parts");
  expect(requests).toHaveLength(1);
});

for (const source of ["page", "worker"]) {
  test(`an engine that gets no memory at the first try reuses the module from the ${source}`, async ({ page }) => {
    if (source === "worker") await page.addInitScript(() => Object.defineProperty(WebAssembly, "compileStreaming", { value: undefined }));
    const modules = moduleDownloads(page);
    await page.route(/turbopack-worker[^/]*\.js/, async (route) => {
      const response = await route.fetch();
      const once = `{
        const { instantiate } = WebAssembly;
        WebAssembly.instantiate = () => {
          WebAssembly.instantiate = instantiate;
          return Promise.reject(new RangeError("Out of memory"));
        };
      }`;
      await route.fulfill({ response, body: once + await response.text() });
    });
    await page.goto("/");
    await expect(page.locator(".stats")).toContainText("5 parts");
    expect(modules).toEqual([expect.stringMatching(/\/static\/br\//)]);
  });
}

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

for (const [file, script, name] of [
  [/alchemesh\.[^/]*\.wasm$/, "part = box(3, 2, 1)", "engine"],
  [/alchemesh-person[^/]*\.wasm$/, "ana = person()", "person"],
  [/round[^/]*\.ttf$/, 'sign = text3d("Ana", 20, 3, font="round")', "font"],
] as const) {
  test(`a scene that ran out of tries for the ${name} comes back with the connection`, async ({ page, context, baseURL }) => {
    await page.route(file, (route) => route.abort("internetdisconnected"));
    await page.goto(await toLink(script, baseURL!));
    await page.getByRole("tab", { name: "Script" }).tap();
    await expect(page.getByText(/did not arrive|could not be downloaded/).first()).toBeVisible();
    await context.setOffline(true);
    await page.unroute(file);
    await context.setOffline(false);
    await expect(page.locator(".stats")).toContainText("1 part");
    await expect(page.getByText(/did not arrive|could not be downloaded/)).toHaveCount(0);
  });
}

test("the demo goes on after a long gap in the connection", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator(".stats")).toContainText("5 parts");
  await page.waitForLoadState("networkidle");
  await page.clock.install();
  await page.route("**/*.js", async (route) => {
    await context.setOffline(true);
    await route.abort("internetdisconnected");
  }, { times: 1 });
  const failed = page.waitForEvent("requestfailed", (request) => request.url().endsWith(".js"));
  await page.getByRole("button", { name: "A little toy camper van" }).tap();
  await failed;
  // More than the whole series of tries, also for a browser that repeats a lost import itself.
  for (let i = 0; i < 12; i++) await page.clock.runFor(2000);
  const lost = page.getByRole("log").getByText("The connection to Alchemesh was lost.");
  await expect(lost).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole("log")).toContainText("Wrote the script", { timeout: 40_000 });
});

test("a lost clock does not cost the whole workshop", async ({ page }) => {
  await page.route("**/clock.glb", (route) => route.abort("internetdisconnected"), { times: 1 });
  await page.goto("/about");
  await expect(page.getByRole("link", { name: "Open the clock" })).toBeVisible();
});

test("the machine takes the last numbers chosen before it arrived", async ({ page }) => {
  let give = () => {};
  const waits = new Promise<void>((resolve) => (give = resolve));
  await page.route("**/clock.glb", async (route) => {
    await waits;
    await route.continue();
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const asked = page.waitForRequest("**/clock.glb");
  await page.goto("/about");
  await asked;
  const cylinders = page.getByRole("slider", { name: "cylinders" });
  await cylinders.press("ArrowRight");
  await cylinders.press("End");
  await expect(cylinders).toHaveAttribute("aria-valuenow", "7");
  give();
  await expect(page.locator("section[data-live]")).toHaveAttribute("data-made", /^cylinders = 7$/m);
});

test("the first scripts wait out an outage without losing a draft", async ({ page, context }) => {
  await page.clock.install();
  const offline = Promise.withResolvers<void>();
  await page.route("**/*.js", async (route) => {
    await offline.promise;
    await route.abort("internetdisconnected");
  });
  await page.goto("/", { waitUntil: "commit" });
  const message = page.getByRole("textbox", { name: "Message" });
  await message.fill("A small lamp");
  await context.setOffline(true);
  offline.resolve();
  for (let i = 0; i < 12; i++) await page.clock.runFor(2000);
  const words = page.getByRole("alert").filter({ hasText: "Part of this page did not arrive." });
  await expect(words).toBeVisible();
  await page.unroute("**/*.js");
  await context.setOffline(false);
  await expect(page.locator(".stats")).toContainText("5 parts");
  await expect(message).toHaveValue("A small lamp");
  await expect(words).toHaveCount(0);
});

test("a machine keeps a new number when its engine loses the connection", async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/about");
  const tour = page.locator("section[data-live]");
  await tour.waitFor();
  const lost = page.waitForEvent("requestfailed", (request) => request.url().endsWith(".wasm"));
  await page.route("**/*.wasm", (route) => route.abort("internetdisconnected"));
  await page.getByRole("slider", { name: "cylinders" }).press("End");
  await lost;
  await context.setOffline(true);
  const working = page.locator("#engine").getByRole("status").filter({ hasText: "Updating…" });
  await expect(working).toBeVisible();
  await expect(working).toHaveCount(0);
  await page.unroute("**/*.wasm");
  await context.setOffline(false);
  await expect(tour).toHaveAttribute("data-made", /^cylinders = 7$/m);
});

test("the editor fonts return without a reload", fontsReturn);
