import { expect, type Page } from "@playwright/test";
import { drop, LOGO } from "./dropping.ts";
import { Playground } from "./playground.ts";

/** The page project uses Chromium. The addresses job runs the same interruptions in Firefox and WebKit. */
export const recovery: Record<string, (args: { page: Page }) => Promise<void>> = {
  "a lost demo leaves Projects open and never replaces a newer script": async ({ page }) => {
    const editor = new Playground(page);
    await editor.open();
    await page.waitForLoadState("networkidle");
    await page.route("**/*.js", (route) => route.abort("internetdisconnected"));
    await page.getByRole("button", { name: "A little toy camper van" }).click();
    await expect(editor.conversation.getByRole("alert")).toContainText("The connection to Alchemesh was lost.");
    await expect(editor.stop).toBeVisible();
    await page.getByRole("button", { name: /^Projects: / }).click();
    const blank = page.getByRole("button", { name: "New project" });
    await blank.waitFor();
    await page.unroute("**/*.js");
    const back = page.waitForResponse("**/*.js");
    await page.evaluate(() => dispatchEvent(new Event("online")));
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
    await page.clock.install();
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
