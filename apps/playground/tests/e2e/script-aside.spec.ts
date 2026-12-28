/** The chat has the column. The script is one click or one key away, and stays where the person left it. */
import { drop, squares } from "./dropping.ts";
import { expect, test } from "./playground.ts";

test.use({ startsWithScript: false });

const LIDLESS = "v 0 0 0\nv 200 0 0\nv 200 200 0\nv 0 200 0\nv 0 0 200\nv 200 0 200\nv 200 200 200\nv 0 200 200\nf 1 4 3 2\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n";

test("somebody who comes for the first time finds the chat from top to bottom, and no code", async ({ playground, page }) => {
  await expect(playground.script).toBeHidden();
  const [chat, view] = await Promise.all([page.getByRole("region", { name: "Chat" }).boundingBox(), page.getByRole("region", { name: "3D view" }).boundingBox()]);
  expect(chat!.y).toBe(view!.y);
  expect(chat!.height).toBe(view!.height);
});

test("the script opens with a click, and a reload leaves it open or closed as it was", async ({ playground, page }) => {
  const button = page.getByRole("button", { name: "Script", exact: true });
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(playground.script).toContainText("Desk lamp");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  // The chat is still there, as whoever writes code has it today.
  await expect(playground.message).toBeVisible();
  await page.reload();
  await expect(playground.script).toContainText("Desk lamp");
  await button.click();
  await expect(playground.script).toBeHidden();
  await page.reload();
  await playground.parts.first().waitFor();
  await expect(playground.script).toBeHidden();
});

test("a key opens the script and closes it, also while somebody writes in it, and never writes a letter", async ({ playground, page }) => {
  await page.keyboard.press("ControlOrMeta+b");
  const before = await playground.script.innerText();
  await playground.script.click();
  await page.keyboard.press("ControlOrMeta+b");
  await expect(playground.script).toBeHidden();
  // The keys belong to the scene again.
  await page.keyboard.type("xyz");
  await page.keyboard.press("ControlOrMeta+b");
  expect(await playground.script.innerText()).toBe(before);
});

test("the part that somebody chose is in sight when the script opens", async ({ playground, page }) => {
  await playground.parts.getByRole("button", { name: "bulb", exact: true }).click();
  await page.getByRole("button", { name: "Script", exact: true }).click();
  await expect(page.locator(".cm-line", { hasText: "bulb = sphere(20" })).toBeInViewport({ ratio: 1 });
});

test("an error in a closed script is told on the scene, and leads to its line", async ({ playground, page }) => {
  await playground.replaceScript("a = box(1, 1, 1)\nb = bocks(1, 1, 1)\n");
  await page.getByRole("button", { name: "Script", exact: true }).click();
  await expect(playground.script).toBeHidden();
  const said = page.getByRole("region", { name: "3D view" }).getByRole("alert");
  await expect(said).toContainText("The script has an error in line 2");
  await said.getByRole("button", { name: "Show" }).click();
  await expect(playground.scriptError).toContainText("bocks");
  // It is told once, where the person looks now.
  await expect(said).toBeHidden();
  await expect(playground.script).toBeFocused();
});

test("somebody who only dropped a file reads what is wrong with it without a word of the engine", async ({ playground, page }) => {
  await drop(page, { name: "crate.obj", body: LIDLESS });
  const said = page.getByRole("region", { name: "3D view" }).getByRole("status", { name: "About the scene" });
  await expect(said).toHaveText("crate has open edges, so it may not print in 3D");
  await said.getByRole("button", { name: "Close" }).click();
  await expect(said).toBeHidden();
  // Whoever writes the script still has all of it.
  await page.keyboard.press("ControlOrMeta+b");
  await expect(page.locator(".message.warning")).toContainText("B=4");
});

for (const [where, width, height] of [["on a computer", 1280, 800], ["on a phone", 390, 844]] as const)
  test(`${where}, whoever opens a link reads which image is missing, and chooses it there`, async ({ playground, page, browser }) => {
    await playground.replaceScript('wall = box(2, 0.2, 2, z0=0) | box_uv() | mat("brick", texture="brick.png")\n');
    await expect(playground.partNames).toHaveText(["wall"]);
    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page).toHaveURL(/#s=/);
    const context = await browser.newContext({ viewport: { width, height } });
    const friend = await context.newPage();
    await friend.goto(page.url());
    const said = friend.getByRole("region", { name: "3D view" }).getByRole("status", { name: "About the scene" });
    await expect(said).toContainText("This page does not have brick.png, so it is grey.");
    await expect(said).toBeInViewport({ ratio: 1 });
    const asked = friend.waitForEvent("filechooser");
    await said.getByRole("button", { name: "Choose file" }).click();
    await (await asked).setFiles({ name: "brick.png", mimeType: "image/png", buffer: squares() });
    await expect(said).toBeHidden();
    await context.close();
  });

test("on a phone an error leads to the script too", async ({ playground, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Script", exact: true }).click();
  await playground.replaceScript("a = box(1, 1, 1)\nb = bocks(1, 1, 1)\n");
  await expect(playground.scriptError).toBeVisible();
  await page.getByRole("tab", { name: "Chat" }).click();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Script", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(playground.scriptError).toBeVisible();
});
