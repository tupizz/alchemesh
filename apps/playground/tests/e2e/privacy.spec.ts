import { expect, test } from "./playground.ts";

// As somebody who comes for the first time.
test.use({ startsWithScript: false });

test("the page about privacy opens beside the scene, from the first screen and from where a key goes", async ({ playground, page, context }) => {
  await playground.replaceScript("mine = box(1, 2, 3)");
  await expect(playground.partNames).toHaveText(["mine"]);

  const [first] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Privacy" }).click()]);
  await expect(first.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();
  await expect(first.getByText("30 days after")).toBeVisible();
  // The page scrolls to its end, although the editor never does.
  await first.setViewportSize({ width: 390, height: 600 });
  await first.getByRole("link", { name: "issues on GitHub" }).scrollIntoViewIfNeeded();
  await expect(first.getByRole("link", { name: "issues on GitHub" })).toBeInViewport();
  expect(await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await first.close();

  await page.getByRole("button", { name: "Connect Claude or GPT" }).click();
  await expect(playground.connect.getByRole("link", { name: "Privacy" })).toBeVisible();
  await page.getByRole("button", { name: "Anthropic API key" }).click();
  await expect(playground.connect.getByRole("link", { name: "Privacy" })).toBeVisible();
  await expect(playground.partNames).toHaveText(["mine"]);
});

test("someone who only looks around leaves nothing behind and is told to no other site", async ({ playground, page }) => {
  const hosts = new Set<string>();
  page.on("request", (request) => /^https?:/.test(request.url()) && hosts.add(new URL(request.url()).host));
  await playground.open();
  await page.getByRole("button", { name: "Top view" }).click();
  await playground.parts.first().getByRole("button").first().click();
  const kept = () =>
    page.evaluate(
      () =>
        new Promise<{ stored: number; projects: number }>((resolve) => {
          const request = indexedDB.open("alchemesh");
          request.onsuccess = () => {
            const count = request.result.transaction("projects").objectStore("projects").count();
            count.onsuccess = () => resolve({ stored: localStorage.length, projects: count.result });
          };
        }),
    );
  expect(await kept()).toEqual({ stored: 0, projects: 0 });
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  // What they make stays with them, as the page about privacy says, and still goes nowhere.
  await page.keyboard.press("Shift+A");
  await page.getByRole("group", { name: "Add a shape" }).getByRole("button", { name: "Box" }).click();
  await expect(playground.partNames).toContainText(["box_1"]);
  await expect.poll(kept).toEqual({ stored: 0, projects: 1 });
  expect([...hosts]).toEqual([new URL(page.url()).host]);
  expect(await page.context().cookies()).toEqual([]);
});
