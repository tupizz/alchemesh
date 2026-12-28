import { execFileSync } from "node:child_process";
import type { BrowserContext, Page } from "@playwright/test";
import { expect } from "./playground.ts";
import { keepAtHome, line, presentation, RING, STOOL, test, WALL } from "./two-addresses.ts";

test.use({ engine: "firefox" });
const listenTo = (page: Page) =>
  page.addInitScript(() => {
    const log: string[] = [];
    Object.assign(globalThis, { log });
    const now = () => Math.round(performance.now());
    for (const kind of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "pointercancel", "blur", "focus", "dragstart"])
      addEventListener(kind, (event) => log.push(`${now()} ${kind} made ${Math.round(event.timeStamp)} on ${(event.target as Element).tagName ?? "window"} active ${navigator.userActivation?.isActive}`), true);
    let last = performance.now();
    setInterval(() => {
      if (performance.now() - last > 200) log.push(`${now()} held ${Math.round(performance.now() - last)}`);
      last = performance.now();
    }, 20);
  });
const NAME = "Open them in the editor";

async function press(page: Page, context: BrowserContext, mouse: string) {
  const link = page.getByRole("link", { name: NAME });
  await link.waitFor();
  const start = Date.now();
  const opened = context.waitForEvent("page", { timeout: 25_000 }).catch(() => null);
  if (mouse === "real") {
    const [x, y] = await link.evaluate((it) => {
      const { x, y, width, height } = it.getBoundingClientRect();
      const at = window as unknown as { mozInnerScreenX: number; mozInnerScreenY: number };
      return [Math.round(at.mozInnerScreenX + x + width / 2), Math.round(at.mozInnerScreenY + y + height / 2)];
    });
    execFileSync("xdotool", ["mousemove", String(x), String(y), "sleep", "0.15", "mousedown", "1", "sleep", "0.08", "mouseup", "1"]);
  } else await link.click({ timeout: 25_000 }).catch((error) => console.log("click", String(error).slice(0, 300)));
  const isOpen = !!(await opened);
  const log = await page.evaluate(() => (globalThis as any).log.join("\n"));
  console.log(`${isOpen ? "OPENED" : "LOST"} ${mouse} ${hasWindow ? "window" : "hidden"} ${Date.now() - start}\n${log}\nEND`);
  expect(isOpen).toBe(true);
}

/** The first worker has a window, and the second one makes the machine as busy as in the tests of the page. */
const hasWindow = process.env.MOUSE === "real" && process.env.TEST_PARALLEL_INDEX === "0";
const mouse = hasWindow ? process.env.MOUSE! : "tool";
{
  test("ours", async ({ at, page, context }) => {
    await keepAtHome(context, at.home, WALL, STOOL, RING);
    await listenTo(page);
    await page.goto(at.home);
    await expect(presentation(page)).toBeVisible();
    await expect(line(page)).toBeVisible();
    await press(page, context, mouse);
  });
  test("plain", async ({ page, context }) => {
    await context.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><title>Plain</title><p style="padding:80px"><a href="https://plain.test/next" target="_blank" rel="opener">${NAME}</a></p>
<script>if (location.pathname === "/") { let n = 0; const hold = () => { const end = performance.now() + 900 + (n++ % 4) * 500; while (performance.now() < end); if (n < 6) setTimeout(hold, 30); }; setTimeout(hold, 300); }</script>`,
      }),
    );
    await listenTo(page);
    await page.goto("https://plain.test/");
    await press(page, context, mouse);
  });
}
