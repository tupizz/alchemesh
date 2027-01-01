import { expect, test } from "@playwright/test";
import { drop, LOGO } from "./dropping.ts";
import { Playground } from "./playground.ts";

test("a lost demo leaves Projects open and never replaces a newer script", async ({ page }) => {
  const editor = new Playground(page);
  await editor.open();
  await page.waitForLoadState("networkidle");
  await page.route("**/*.js", (route) => route.abort("internetdisconnected"));
  await page.getByRole("button", { name: "A little toy camper van" }).click();
  await expect(editor.conversation.getByRole("alert")).toContainText("The connection to Alchemesh was lost.");
  await expect(editor.stop).toBeVisible();
  await page.getByRole("button", { name: /^Projects: / }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await expect(editor.conversation).toHaveCount(0);
  await page.unroute("**/*.js");
  await editor.replaceScript("mine = box(3, 2, 1)");
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await expect(editor.partNames).toHaveText(["mine"]);
});

test("a connection that returns during a demo brings the missing scene back after Stop", async ({ page, context }) => {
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
  await context.setOffline(true);
  await context.setOffline(false);
  await editor.stop.click();
  await expect(editor.send).toBeVisible();
  demo.resolve();
  await expect(editor.parts).toHaveCount(5);
  await expect(editor.conversation).not.toContainText("Wrote the script");
});

test("Invite comes back after broken JSON even without an online event", async ({ page }) => {
  let tries = 0;
  await page.route("**/api/rooms", (route) => {
    expect(route.request().method()).toBe("GET");
    return ++tries <= 4 ? route.fulfill({ body: "{" }) : route.fulfill({ json: { open: true } });
  });
  await new Playground(page).open();
  await expect(page.getByRole("button", { name: "Invite" })).toBeVisible({ timeout: 35_000 });
});

test("two files dropped before the engine arrives each take one undo", async ({ page }) => {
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
});

test("a drop on the editor frame waits for the first scripts", async ({ page }) => {
  const scripts = Promise.withResolvers<void>();
  await page.route("**/*.js", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  await page.getByRole("textbox", { name: "Message" }).waitFor();
  await drop(page, { name: "early.svg", body: LOGO });
  scripts.resolve();
  await expect(new Playground(page).partNames.filter({ hasText: "early" })).toHaveCount(1);
});
