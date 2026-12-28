/** Firefox lets a frame of the same site read what the first address keeps. */
import { answer, givenUp, openLate } from "./late.ts";
import { expect } from "./playground.ts";
import { bring, editorIn, expectWhole, keepAtHome, line, listed, namesOf, presentation, RING, STOOL, stopAfterOne, test, WALL } from "./two-addresses.ts";

test.use({ engine: "firefox" });

test("the projects are in the editor at the first visit, and there is no link to bring them", async ({ at, page, context }) => {
  await keepAtHome(context, at.home, WALL, STOOL, RING);
  await page.goto(at.editor);
  await expectWhole(page);
  await expect((await editorIn(page)).partNames).toHaveText(["wall"]);
  await listed(page);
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
  await expect(editor.getByText(/^3 projects from alchemesh\.\w+ are here now/)).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  expect(new URL(editor.url()).hash).toBe("");
  await page.reload();
  await expect(presentation(page)).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(line(page)).toHaveCount(0);
});

test("all the projects come when the editor gets its place for files after them", async ({ at, page, context }) => {
  await keepAtHome(context, at.home, WALL, STOOL, RING);
  await openLate(context, ["alchemesh.files"]);
  await page.goto(at.home);
  await answer(page);
  await expect(line(page)).toBeVisible();
  const [editor] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Open them in the editor" }).click()]);
  await givenUp(editor);
  await answer(editor);
  await expectWhole(editor);
  await expect(line(page)).toHaveCount(0);
});

test("a copy that stops goes on when the editor opens again", async ({ at, page, context }) => {
  await keepAtHome(context, at.home, WALL, STOOL, RING);
  await stopAfterOne(page);
  await page.goto(at.home);
  await expect(line(page)).toBeVisible();
  const [editor] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Open them in the editor" }).click()]);
  await editorIn(editor);
  await expect.poll(() => namesOf(editor)).toEqual(["Brick wall"]);
  await page.close();
  await editor.reload();
  await expectWhole(editor);
});
