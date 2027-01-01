import { expect, type Page } from "@playwright/test";
import { drop, LOGO } from "./dropping.ts";
import { Playground } from "./playground.ts";

/** The person looks at another tab, and comes back to this one. */
const changeTabs = (page: Page) =>
  page.evaluate(() => {
    for (const hidden of [true, false]) {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });

/**
 * Waits pass fast, and answers take their real time. The clock of Playwright also runs `AbortSignal.timeout`: one fast
 * minute would end a request that is on its way, sometimes before the route counts it.
 */
async function hurryWaits(page: Page) {
  await page.context().addInitScript(() => Object.assign(window, { realTimeout: AbortSignal.timeout }));
  await page.clock.install();
  await page.context().addInitScript(() => Object.assign(AbortSignal, { timeout: Reflect.get(window, "realTimeout") }));
}

/** Each minute of the page has a moment of the real clock, in which an answer can arrive. */
async function pass(page: Page, minutes: number) {
  for (let i = 0; i < minutes; i++) {
    await page.clock.runFor(60_000);
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

/** The page project uses Chromium. The addresses job runs the same interruptions in Firefox and WebKit. */
export const recovery: Record<string, (args: { page: Page }) => Promise<void>> = {
  "a lost demo leaves Projects open and never replaces a newer script": async ({ page }) => {
    const editor = new Playground(page);
    await editor.open();
    await page.waitForLoadState("networkidle");
    await page.context().setOffline(true);
    await page.getByRole("button", { name: "A little toy camper van" }).click();
    await expect(editor.conversation.getByRole("alert")).toContainText("The connection to Alchemesh was lost.");
    await expect(editor.stop).toBeVisible();
    await page.getByRole("button", { name: /^Projects: / }).click();
    const blank = page.getByRole("button", { name: "New project" });
    await blank.waitFor();
    const back = page.waitForResponse("**/*.js");
    await page.context().setOffline(false);
    await back;
    await blank.click();
    await expect(editor.conversation).toHaveCount(0);
    await editor.replaceScript("mine = box(3, 2, 1)");
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(editor.partNames).toHaveText(["mine"]);
  },

  "a connection that returns during a demo brings the missing scene back after Stop": async ({ page }) => {
    const editor = new Playground(page);
    const worker = /turbopack-worker[^/]*\.js/;
    await page.route(worker, (route) => route.abort("internetdisconnected"));
    await editor.appear("/");
    await expect(editor.waiting).toContainText("could not be downloaded");
    await page.unroute(worker);
    const demo = Promise.withResolvers<void>();
    await page.route("**/*.js", async (route) => {
      await demo.promise;
      await route.continue();
    }, { times: 1 });
    const asked = page.waitForRequest("**/*.js");
    await page.getByRole("button", { name: "A little toy camper van" }).click();
    await asked;
    await expect(editor.stop).toBeVisible();
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await editor.stop.click();
    await expect(editor.send).toBeVisible();
    demo.resolve();
    await expect(editor.parts).toHaveCount(5);
    await expect(editor.conversation).not.toContainText("Wrote the script");
  },

  "Invite comes back after broken JSON even without an online event": async ({ page }) => {
    let tries = 0;
    await hurryWaits(page);
    await page.route("**/api/rooms", (route) => {
      expect(route.request().method()).toBe("GET");
      return ++tries <= 4 ? route.fulfill({ body: "{" }) : route.fulfill({ json: { open: true } });
    });
    await new Playground(page).open();
    await expect(async () => {
      await page.clock.fastForward(15_000);
      await expect(page.getByRole("button", { name: "Invite" })).toBeVisible({ timeout: 300 });
    }).toPass({ timeout: 30_000 });
  },

  "a server that keeps failing hears seven requests in an hour, and then one when the person comes back": async ({ page }) => {
    let asked = 0;
    await hurryWaits(page);
    await page.route("**/api/rooms", (route) => {
      asked++;
      return route.fulfill({ status: 500, body: "no" });
    });
    await new Playground(page).open();
    await expect(async () => {
      await pass(page, 1);
      expect(asked).toBe(7);
    }).toPass({ timeout: 30_000 });
    await pass(page, 60);
    expect(asked).toBe(7);
    await changeTabs(page);
    await expect.poll(() => asked).toBe(8);
    for (let i = 0; i < 5; i++) await changeTabs(page);
    await pass(page, 5);
    expect(asked).toBe(8);
  },

  "an engine that does not arrive leaves Try again in reach and is not asked for on a timer": async ({ page }) => {
    let asked = 0;
    await page.clock.install();
    await page.route(/turbopack-worker[^/]*\.js/, (route) => {
      asked++;
      return route.fulfill({ status: 503, body: "no" });
    });
    const editor = new Playground(page);
    await editor.appear("/");
    const again = editor.waiting.getByRole("button", { name: "Try again" });
    await expect(async () => {
      await page.clock.runFor(1000);
      await expect(again).toBeVisible({ timeout: 100 });
    }).toPass({ timeout: 30_000 });
    const before = asked;
    await changeTabs(page);
    await pass(page, 30);
    await expect(again).toBeVisible();
    expect(asked).toBe(before);
    await page.unroute(/turbopack-worker[^/]*\.js/);
    await changeTabs(page);
    await expect(editor.parts).toHaveCount(5);
  },

  "a demo whose files are gone ends and says what to do": async ({ page }) => {
    const editor = new Playground(page);
    await editor.open();
    await page.waitForLoadState("networkidle");
    await page.route("**/*.js", (route) => route.fulfill({ status: 404, body: "gone" }));
    await page.getByRole("button", { name: "A little toy camper van" }).click();
    const problem = editor.conversation.getByRole("alert");
    await expect(problem).toContainText("Part of this page did not arrive.", { timeout: 30_000 });
    await expect(editor.stop).toHaveCount(0);
    await page.unroute("**/*.js");
    await problem.getByRole("button", { name: "Try again" }).click();
    await expect(editor.conversation).toContainText("Wrote the script", { timeout: 40_000 });
  },

  "two files dropped before the engine arrives each take one undo": async ({ page }) => {
    const editor = new Playground(page);
    const engine = Promise.withResolvers<void>();
    await page.route("**/*.wasm", async (route) => {
      await engine.promise;
      await route.continue();
    });
    await editor.appear("/");
    await expect(editor.waiting).toContainText("Loading the engine");
    await drop(page, { name: "first.svg", body: LOGO });
    await drop(page, { name: "second.svg", body: LOGO });
    engine.resolve();
    await expect(editor.parts).toHaveCount(7);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(editor.parts).toHaveCount(6);
    await expect(editor.partNames.filter({ hasText: "first" })).toHaveCount(1);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(editor.parts).toHaveCount(5);
  },

  "a drop on the editor frame waits for the first scripts": async ({ page }) => {
    const scripts = Promise.withResolvers<void>();
    await page.route("**/*.js", async (route) => {
      await scripts.promise;
      await route.abort("internetdisconnected");
    });
    await page.goto("/", { waitUntil: "commit" });
    const editor = new Playground(page);
    await editor.message.fill("Keep this draft");
    await drop(page, { name: "early.svg", body: LOGO });
    scripts.resolve();
    const warning = page.getByRole("alert").filter({ hasText: "Part of this page did not arrive" });
    await expect(warning).toBeVisible();
    await page.unroute("**/*.js");
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await expect(editor.partNames.filter({ hasText: "early" })).toHaveCount(1);
    await expect(editor.message).toHaveValue("Keep this draft");
    await expect(warning).toHaveCount(0);
  },
};
