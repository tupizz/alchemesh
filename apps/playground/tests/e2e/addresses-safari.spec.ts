/** WebKit hides from a frame what the first address keeps, as Safari does. Whoever comes there needs one click. */
import { expect } from "./playground.ts";
import { bring, editorIn, expectWhole, keepAtHome, line, listed, namesOf, presentation, RING, STOOL, test, WALL } from "./two-addresses.ts";

test.use({ engine: "webkit" });

test("the list has a link that brings the projects, and what it opens closes itself", async ({ at, page, context }) => {
  await keepAtHome(context, at.home, WALL, STOOL, RING);
  await page.goto(at.editor);
  await editorIn(page);
  await listed(page);
  await expect(bring(page)).toBeVisible();
  expect(await namesOf(page)).toEqual([]);
  const [opened] = await Promise.all([context.waitForEvent("page"), bring(page).click()]);
  await expectWhole(page);
  await expect.poll(() => opened.isClosed()).toBe(true);
  await expect((await editorIn(page)).partNames).toHaveText(["wall"]);
  await page.reload();
  await expect((await listed(page)).getByRole("listitem")).toHaveCount(3);
  await page.waitForTimeout(1500);
  await expect(bring(page)).toHaveCount(0);
});

test("the link goes away for somebody who does not want it", async ({ at, page }) => {
  await page.goto(at.editor);
  await editorIn(page);
  const list = await listed(page);
  await expect(bring(page)).toBeVisible();
  await list.getByRole("button", { name: "Not now" }).click();
  await expect(bring(page)).toHaveCount(0);
  await page.reload();
  await editorIn(page);
  await listed(page);
  await page.waitForTimeout(1500);
  await expect(bring(page)).toHaveCount(0);
});

test("the line of the presentation opens the projects in the editor, and goes away", async ({ at, page, context }) => {
  await keepAtHome(context, at.home, WALL, STOOL, RING);
  await page.goto(at.home);
  await expect(presentation(page)).toBeVisible();
  await expect(line(page)).toBeVisible();
  const [editor] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Open them in the editor" }).click()]);
  await expectWhole(editor);
  await expect((await editorIn(editor)).partNames).toHaveText(["wall"]);
  await expect(line(page)).toHaveCount(0);
  expect(new URL(editor.url()).hash).toBe("");
  await page.reload();
  await expect(presentation(page)).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(line(page)).toHaveCount(0);
});
