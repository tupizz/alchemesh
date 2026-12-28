/** Firefox lets a frame of the same site read what the first address keeps. */
import { expect } from "./playground.ts";
import { bring, editorIn, expectWhole, keepAtHome, line, listed, namesOf, presentation, RING, STOOL, test, WALL } from "./two-addresses.ts";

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
  await expect(line(page)).toHaveCount(0);
  expect(new URL(editor.url()).hash).toBe("");
  await page.reload();
  await expect(presentation(page)).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(line(page)).toHaveCount(0);
});
