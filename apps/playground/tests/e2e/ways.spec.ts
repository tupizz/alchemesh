import { type Browser, expect, type Page, test } from "@playwright/test";

const part = (page: Page) => page.getByRole("region", { name: "It runs where you work." });
const commands = (page: Page, name: string) => part(page).getByLabel(`Commands: ${name}`);
const NAMES = ["Terminal", "JavaScript", "Rust"];
/** Words of each one that no other has. */
const OF = { Terminal: "npx alchemesh eval cup.alchemesh", JavaScript: "import { exportMesh }", Rust: "cargo add" };

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test("the keyboard goes through the ways to run it, and copies the commands of the one in sight", async ({ page }) => {
  await page.goto("/about");
  const tab = (name: string) => part(page).getByRole("tab", { name, exact: true });
  await expect(part(page).getByRole("tab")).toHaveText(NAMES);
  await tab("Terminal").focus();
  for (const [key, name] of [["ArrowRight", "JavaScript"], ["End", "Rust"], ["ArrowDown", "Terminal"], ["ArrowLeft", "Rust"], ["Home", "Terminal"], ["ArrowRight", "JavaScript"]]) {
    await page.keyboard.press(key);
    await expect(tab(name)).toBeFocused();
    await expect(tab(name)).toHaveAttribute("aria-selected", "true");
    for (const one of NAMES) await expect(commands(page, one)).toBeVisible({ visible: one === name });
  }
  await page.keyboard.press("Tab");
  await expect(commands(page, "JavaScript")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(part(page).getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe((await commands(page, "JavaScript").textContent())!.trimEnd());
});

test("words that somebody looks for in the browser open the tab that has them", async ({ page }) => {
  // The browser looks for the words of such a link as its own search does, also in what is closed.
  await page.goto("/about#:~:text=cargo%20add");
  await expect(commands(page, "Rust")).toBeInViewport();
  await expect(part(page).getByRole("tab", { name: "Rust" })).toHaveAttribute("aria-selected", "true");
  await expect(commands(page, "Terminal")).toBeHidden();
});

test("without JavaScript all commands are there, each under its name", async ({ browser }: { browser: Browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto("/about");
  await expect(part(page).getByRole("tab")).toHaveCount(0);
  for (const [name, words] of Object.entries(OF)) {
    await expect(part(page).getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(part(page).getByText(words)).toBeVisible();
  }
  await page.close();
});

for (const width of [1440, 1024, 390])
  test(`the film of the terminal stands with its commands at ${width}, and is never higher than half a page`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/about");
    const film = part(page).locator('video[src="/about/terminal.mp4"]');
    await film.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect.poll(() => film.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0.2);
    const [box, above] = [(await film.boundingBox())!, (await commands(page, "Terminal").boundingBox())!];
    expect(box.height).toBeLessThanOrEqual(480);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    // The commands in it are 28 of 800 points high, and are never shown at less than 11. What it prints is 24.
    expect((box.width * 28) / 800).toBeGreaterThanOrEqual(11);
    if (width === 1440) expect(box.x).toBeGreaterThan(above.x + above.width);
    else expect(box.y).toBeGreaterThan(above.y + above.height);
    expect(await page.getByRole("main").evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(0);
    // Every line of every tab is whole, and no word is cut in two at its dashes.
    for (const name of NAMES) {
      await part(page).getByRole("tab", { name }).click();
      expect(await commands(page, name).evaluate((one) => [one.scrollWidth - one.clientWidth, one.scrollHeight - one.clientHeight])).toEqual([0, 0]);
      for (const word of await commands(page, name).getByText(/^--/).all()) expect(await word.evaluate((one) => one.getClientRects().length)).toBe(1);
    }
    // Nobody sees it behind another tab.
    await expect.poll(() => film.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
  });
