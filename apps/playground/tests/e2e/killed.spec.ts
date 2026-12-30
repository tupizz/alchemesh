/** A scene that takes the tab down does not do it again each time that somebody opens the page. */
import type { Page } from "@playwright/test";
import { toLink } from "../../src/studio/share.ts";
import { ENDLESS, expect, Playground, test } from "./playground.ts";

/** Some seconds of work, and little to draw. */
const SOME_SECONDS = `_sieves = [box(20, 20, 1) | cut(cyl(0.3 + k*0.01, 3, segs=96), at=[(i % 20 - 9.5, i // 20 - 9.5, 0) for i in range(400)]) for k in range(3)]\nplate = box(20, 20, 1)\n`;

/** The page works on the script, and longer than anything small would take. */
async function calculates(playground: Playground): Promise<void> {
  await expect(playground.stopCalculating).toBeVisible({ timeout: 30_000 });
  await playground.page.waitForTimeout(1000);
}

/** What the browser does to a tab without memory: nothing in it hears of it. */
async function kill(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const isGone = page.waitForEvent("crash");
  void session.send("Page.crash").catch(() => {});
  await isGone;
}

async function openAgain(page: Page): Promise<Playground> {
  const next = await page.context().newPage();
  const playground = new Playground(next);
  await playground.appear("/");
  return playground;
}

async function writeAndDie(page: Page, script: string): Promise<void> {
  const playground = new Playground(page);
  await playground.open();
  await playground.replaceScript(script);
  await calculates(playground);
  await kill(page);
}

test("after the tab died, the script is there and waits until the person changes it", async ({ page }) => {
  await writeAndDie(page, ENDLESS);

  for (const time of ["first", "second"]) {
    const again = await openAgain(page);
    await expect(again.script, `${time} time`).toContainText("slow =");
    await expect(again.scriptError).toContainText("closed while it calculated this script");
    await again.page.waitForTimeout(2500);
    await expect(again.stopCalculating).toBeHidden();
    if (time === "first") {
      await again.page.close();
      continue;
    }
    await again.replaceScript("a = box(1, 1, 1)\n");
    await expect(again.partNames).toHaveText(["a"]);
    await expect(again.scriptError).toBeHidden();
    await again.page.reload();
    await expect(again.partNames).toHaveText(["a"]);
  }
});

test("the person can ask for the scene that the tab died on, and then it opens as before", async ({ page }) => {
  await writeAndDie(page, SOME_SECONDS);
  const again = await openAgain(page);
  await expect(again.scriptError).toBeVisible();
  await again.waiting.getByRole("button", { name: "Calculate again" }).click();
  await expect(again.partNames).toHaveText(["plate"], { timeout: 40_000 });
  await expect(again.scriptError).toBeHidden();
  await again.page.waitForTimeout(500);
  await again.page.reload();
  await expect(again.partNames).toHaveText(["plate"], { timeout: 40_000 });
});

test("a reload in the middle, twice in a row, is no accident", async ({ page }) => {
  const playground = new Playground(page);
  await playground.open();
  await playground.replaceScript(SOME_SECONDS);
  for (let i = 0; i < 2; i++) {
    await calculates(playground);
    await page.reload();
  }
  await expect(playground.partNames).toHaveText(["plate"], { timeout: 40_000 });
  await expect(playground.scriptError).toBeHidden();
});

test("a second tab with the same script calculates it too", async ({ page }) => {
  const first = new Playground(page);
  await first.appear(await toLink(ENDLESS, "http://localhost:4174/"));
  await calculates(first);
  const next = await page.context().newPage();
  const second = new Playground(next);
  await second.appear(await toLink(ENDLESS, "http://localhost:4174/"));
  await calculates(second);
  await expect(second.scriptError).toBeHidden();
  await expect(first.stopCalculating).toBeVisible();
});
