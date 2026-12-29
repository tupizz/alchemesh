/** A graphics card that goes away, and what a test waits for until it is back. */
import { expect, type Page } from "@playwright/test";

export const LOSSES: Record<string, (page: Page) => Promise<void>> = {
  "loses its memory": (page) =>
    page.evaluate(async () => {
      const card = document.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
      card.loseContext();
      await new Promise((lost) => setTimeout(lost, 300));
      card.restoreContext();
    }),
  crashes: crash,
};

export async function crash(page: Page): Promise<void> {
  const session = await page.context().browser()!.newBrowserCDPSession();
  // The process that has to answer is the one that ends.
  void session.send("Browser.crashGpuProcess" as "Browser.close").catch(() => {});
}

/** Loses the card, and waits until the browser gives it back. */
export async function loseAndWait(page: Page, lose: (page: Page) => Promise<void>): Promise<void> {
  const isBack = page.evaluate(() => new Promise((back) => document.querySelector("canvas")!.addEventListener("webglcontextrestored", back, { once: true })).then(() => true));
  await lose(page);
  expect(await isBack).toBe(true);
}
