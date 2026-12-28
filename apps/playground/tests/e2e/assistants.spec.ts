import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const GUIDE = readFileSync("../../docs/how-to/connect-ai-agents.md", "utf8");
/** The paste of an assistant in the guide, which a person can read on GitHub. */
const inGuide = (name: string) => GUIDE.split(`#### ${name}\n`)[1].match(/```\w+\n([\s\S]*?)\n```/)![1];

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test("a person picks an assistant and copies its one paste, which is the one of the guide", async ({ page }) => {
  await page.goto("/about");
  const section = page.getByRole("region", { name: "Use it from your assistant." });
  const names = await section.getByRole("tab").allTextContents();
  expect(names).toEqual([...GUIDE.matchAll(/^#### (.*)$/gm)].map(([, name]) => name));
  for (const name of names) {
    await section.getByRole("tab", { name, exact: true }).click();
    await expect(section.getByLabel("Paste this")).toHaveCount(1);
    await section.getByRole("button", { name: "Copy" }).click();
    await expect(section.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(inGuide(name));
  }
});

test("the keyboard goes through the assistants, and then to what to paste", async ({ page }) => {
  await page.goto("/about");
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  await tab("Claude Code").focus();
  await page.keyboard.press("ArrowDown");
  await expect(tab("Claude Desktop")).toBeFocused();
  await page.keyboard.press("End");
  await expect(tab("A chat in the browser")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(tab("Claude Code")).toBeFocused();
  await expect(tab("Claude Code")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Paste this")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(inGuide("Claude Code"));
});

test("a phone shows every assistant and the whole paste without going sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/about");
  for (const name of ["ChatGPT and Codex", "A chat in the browser"]) {
    await page.getByRole("tab", { name, exact: true }).click();
    for (const place of [page.getByRole("main"), page.getByLabel("Paste this")]) {
      expect(await place.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
    }
  }
  for (const tab of await page.getByRole("tab").all()) expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
