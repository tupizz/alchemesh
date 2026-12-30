import { readFile } from "node:fs/promises";
import { expect, Playground, test } from "./playground.ts";

for (const { format, starts, row = `.${format}` } of [
  { format: "glb", starts: "glTF" },
  { format: "3mf", starts: "PK", row: "as in the scene .3mf" },
  { format: "step", starts: "ISO-10303-21;" },
]) {
  test(`a .${format} file downloads`, async ({ playground, page }) => {
    await page.getByRole("button", { name: "Download" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: row }).click()]);
    expect(download.suggestedFilename()).toBe(`alchemesh.${format}`);
    const bytes = await readFile(await download.path());
    expect(bytes.subarray(0, starts.length).toString("latin1")).toBe(starts);
    await expect(playground.parts).toHaveCount(5);
  });
}

test("a .stl file downloads with every triangle of the scene", async ({ playground, page }) => {
  await playground.replaceScript("a = box(1, 1, 1)\nb = box(1, 1, 1) | move(3, 0, 0)\n");
  await expect(playground.parts).toHaveCount(2);
  await page.getByRole("button", { name: "Download" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".stl" }).click()]);
  const bytes = await readFile(await download.path());
  // A binary STL has 80 bytes of header, the number of triangles, and 50 bytes for each one.
  expect(bytes.readUInt32LE(80)).toBe(24);
  expect(bytes).toHaveLength(84 + 24 * 50);
});

test("a copied link opens the same scene for someone else", async ({ playground, page, context, browser }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const script = '# Ação "é" 😀 + / =\nplate = box(30, 20, 4) | mat("oak", color=(1, 0, 0))\n';
  await playground.replaceScript(script);
  await expect(playground.partNames).toHaveText(["plate"]);
  await playground.stopClock();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());

  const someone = await browser.newContext();
  const other = new Playground(await someone.newPage());
  await other.page.goto(link);
  await expect(other.partNames).toHaveText(["plate"]);
  await expect(other.script).toContainText('# Ação "é" 😀 + / =');
  await someone.close();
});

test("a damaged link says so and the page still works", async ({ playground, page }) => {
  await page.goto("/#s=not-a-scene");
  await expect(playground.conversation.getByRole("alert")).toContainText("This link is damaged");
  await expect(playground.parts).toHaveCount(5);
});
