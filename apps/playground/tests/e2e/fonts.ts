import { expect, type Page, type BrowserContext } from "@playwright/test";

/** The font files are lost on the first visit, and the connection comes back later. WebKit reports a lost font in its own way. */
export async function fontsReturn({ page, context }: { page: Page; context: BrowserContext }) {
  await page.route("**/*.woff2", (route) => route.abort("internetdisconnected"));
  await page.goto("/");
  await expect(page.locator(".stats")).toContainText("5 parts");
  const loaded = () => page.evaluate(() => [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family.replaceAll('"', "")));
  await expect.poll(loaded).not.toContain("JetBrains Mono");
  await context.setOffline(true);
  await page.unroute("**/*.woff2");
  await context.setOffline(false);
  await expect.poll(loaded).toEqual(expect.arrayContaining(["Inter", "JetBrains Mono"]));
}
