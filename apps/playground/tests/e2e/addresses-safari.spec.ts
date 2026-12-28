/** WebKit hides from a frame what the first address keeps, as Safari does. Whoever comes there needs one click. */
import { answer, openLate } from "./late.ts";
import { expect } from "./playground.ts";
import { bring, editorIn, expectWhole, keepAtHome, keptBy, line, listed, namesOf, presentation, RING, STOOL, stopAfterOne, test, WALL } from "./two-addresses.ts";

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

test("a copy that stops can be started again from the list", async ({ at, page, context }) => {
  await keepAtHome(context, at.home, WALL, STOOL, RING);
  await stopAfterOne(page);
  await page.goto(at.home);
  await expect(line(page)).toBeVisible();
  const [editor] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Open them in the editor" }).click()]);
  await editorIn(editor);
  await expect.poll(() => namesOf(editor)).toEqual(["Brick wall"]);
  await page.close();
  await editor.reload();
  await editorIn(editor);
  await listed(editor);
  await bring(editor).click();
  await expectWhole(editor);
});

test("a project that another tab gives back late is deleted beside the link, and stays away when the others come", async ({ at, page, context }) => {
  await keepAtHome(context, at.home, WALL, STOOL, RING);
  await page.goto(at.editor);
  const playground = await editorIn(page);
  await playground.replaceScript("chair = box(10, 10, 10)\n");
  await expect.poll(async () => (await namesOf(page))?.length).toBe(1);
  const list = await listed(page);
  await list.getByRole("textbox", { name: "Name" }).fill("Chair");
  await page.keyboard.press("Enter");
  await expect.poll(() => namesOf(page)).toEqual(["Chair"]);
  const [{ id }] = (await keptBy(page))!;
  await list.getByRole("button", { name: "New project" }).click();
  await playground.replaceScript("table = box(20, 20, 2)\n");
  await expect.poll(async () => (await namesOf(page))?.length).toBe(2);
  await listed(page);
  await expect(bring(page)).toBeVisible();
  // The tab that had it closed, and the browser gives the lock back 300 ms after the click.
  await page.evaluate(
    (name) =>
      new Promise<void>((held) => {
        void navigator.locks.request(name, () => {
          held();
          return new Promise((release) => document.addEventListener("click", () => setTimeout(release, 300), { capture: true, once: true }));
        });
      }),
    `alchemesh.project.${id}`,
  );
  await list.getByRole("listitem", { name: "Chair" }).getByRole("button", { name: "Delete" }).click();
  await expect(list.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(bring(page)).toBeVisible();
  await bring(page).click();
  await expect.poll(() => namesOf(page)).toEqual(["Brick wall", "Ring", "Stool", "Untitled"]);
  await expect(bring(page)).toHaveCount(0);
  await list.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => namesOf(page)).toEqual(["Brick wall", "Chair", "Ring", "Stool", "Untitled"]);
});

test("the projects come after the page when the browser is slow, and what somebody made until then is kept too", async ({ at, page, context }) => {
  await page.goto(at.editor);
  const playground = await editorIn(page);
  await playground.replaceScript(STOOL.script);
  await expect(playground.partNames).toHaveText(["stool"]);
  await openLate(context);
  await page.reload();
  await expect(playground.parts.first()).toBeVisible();
  await expect(playground.partNames).not.toHaveText(["stool"]);
  await answer(page);
  await expect(playground.partNames).toHaveText(["stool"]);
  await page.reload();
  await expect(playground.parts.first()).toBeVisible();
  await playground.replaceScript(RING.script);
  await expect(playground.partNames).toHaveText(["ring"]);
  await answer(page);
  await expect.poll(async () => (await keptBy(page))?.map(({ script }) => script).sort()).toEqual([RING.script, STOOL.script]);
});
