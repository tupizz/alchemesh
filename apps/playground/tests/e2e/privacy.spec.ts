import { expect, test } from "./playground.ts";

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

  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(playground.connect.getByRole("link", { name: "Privacy" })).toBeVisible();
  await page.getByRole("button", { name: "Anthropic API key" }).click();
  await expect(playground.connect.getByRole("link", { name: "Privacy" })).toBeVisible();
  await expect(playground.partNames).toHaveText(["mine"]);
});

test("someone who only looks around leaves nothing behind and is told to no other site", async ({ playground, page }) => {
  const hosts = new Set<string>();
  page.on("request", (request) => /^https?:/.test(request.url()) && hosts.add(new URL(request.url()).host));
  await playground.open();
  await playground.replaceScript("mine = box(1, 2, 3)");
  await expect(playground.partNames).toHaveText(["mine"]);
  expect([...hosts]).toEqual([new URL(page.url()).host]);
  expect(await page.context().cookies()).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});
