import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const GUIDE = readFileSync("../../docs/how-to/connect-ai-agents.md", "utf8");
/** The paste of an assistant in the guide, which a person can read on GitHub. */
const inGuide = (name: string) => GUIDE.split(`# ${name}\n`)[1].match(/```\w+\n([\s\S]*?)\n```/)![1];

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test("a person picks an assistant and copies its one paste, which is the one of the guide", async ({ page }) => {
  await page.goto("/about");
  const section = page.getByRole("region", { name: "Use it from your assistant." });
  const names = await section.getByRole("tab").allTextContents();
  expect(names).toEqual([...GUIDE.matchAll(/^#### (.*)$/gm)].map(([, name]) => name));
  for (const name of names) {
    await section.getByRole("tab", { name, exact: true }).click();
    await expect(section.getByLabel("Paste this")).toHaveCount(1);
    await section.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(section.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(inGuide(name));
  }
});

for (const [tab, name, line] of [
  ["Claude Code", "Claude Code without Node", "claude mcp add --transport http --scope user alchemesh https://mcp.alchemesh.dev"],
  ["ChatGPT and Codex", "Codex without Node", "codex mcp add alchemesh --url https://mcp.alchemesh.dev"],
]) {
  test(`${name}: a person copies the line with the address, which is the one of the guide`, async ({ page }) => {
    await page.goto("/about");
    await page.getByRole("tab", { name: tab, exact: true }).click();
    const other = page.getByRole("region", { name, exact: true });
    await expect(other.getByRole("heading", { name })).toBeVisible();
    await expect(other).toContainText("This line needs no Node, but only the one before it opens and saves files on your computer.");
    await other.getByRole("button", { name: "Copy the line with the address" }).click();
    await expect(other.getByRole("button", { name: "Copied the line with the address" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(line);
    expect(inGuide(name)).toBe(line);
  });
}

test("only the assistants that were tried with the address have a line for it", async ({ page }) => {
  await page.goto("/about");
  const section = page.getByRole("region", { name: "Use it from your assistant." });
  const withAddress = [];
  for (const tab of await section.getByRole("tab").all()) {
    await tab.click();
    if (await section.getByText("mcp.alchemesh.dev").count()) withAddress.push(await tab.textContent());
  }
  expect(withAddress).toEqual(["Claude Code", "ChatGPT and Codex"]);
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
    for (const place of [page.getByRole("main"), ...(await page.getByRole("tabpanel").locator("pre").all())]) {
      expect(await place.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
    }
  }
  for (const tab of await page.getByRole("tab").all()) expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
