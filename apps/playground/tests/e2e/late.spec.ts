/** A browser on a busy device can need seconds to give the page its projects. */
import type { BrowserContext, Page } from "@playwright/test";
import { toLink } from "../../src/studio/share.ts";
import { drop, filesOnDisk, LOGO } from "./dropping.ts";
import { answer, openLate } from "./late.ts";
import { expect, Playground, test } from "./playground.ts";

const STOOL = "stool = cyl(150, 20)\n";
const TABLE = "table = box(900, 600, 30)\n";
/** The first scene, which the page has without any project. */
const LAMP = ["bulb", "foot", "shade", "stem", "switch"];

const button = (page: Page) => page.getByRole("button", { name: /^Projects: / });
const status = (page: Page) => page.getByRole("status", { name: "Project" });
const make = async (playground: Playground, script: string, ...parts: string[]) => {
  await playground.replaceScript(script);
  await expect(playground.partNames).toHaveText(parts);
};
/** The scripts of the projects, as the disk has them. */
const scripts = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const opening = indexedDB.open("alchemesh", 1);
        opening.onsuccess = () => {
          const reading = opening.result.transaction("projects").objectStore("projects").getAll();
          reading.onsuccess = () => (opening.result.close(), resolve(reading.result.map(({ script }) => script).sort()));
        };
      }),
  );
/** The page opened, and the browser has not given the projects yet. */
async function early(context: BrowserContext, address = "/"): Promise<{ page: Page; playground: Playground }> {
  const page = await context.newPage();
  const playground = new Playground(page);
  await page.goto(address);
  await playground.parts.first().waitFor();
  await expect(button(page)).toBeHidden();
  return { page, playground };
}

test("the projects come late: the page is there before them, and then opens the one of last time", async ({ playground, page, context }) => {
  await make(playground, STOOL, "stool");
  await openLate(context);
  await page.reload();
  await expect(playground.partNames).toHaveText(LAMP);
  await expect(button(page)).toBeHidden();
  await answer(page);
  await expect(playground.partNames).toHaveText(["stool"]);
  await expect(button(page)).toBeVisible();
  // It is that project, and no copy of it.
  await make(playground, TABLE, "table");
  await expect.poll(() => scripts(page)).toEqual([TABLE]);
});

test("what somebody makes before the projects come is a project of its own, and the others stay as they were", async ({ playground, page, context }) => {
  await make(playground, STOOL, "stool");
  await page.close();
  await openLate(context);
  const next = await early(context);
  await make(next.playground, TABLE, "table");
  await expect(button(next.page)).toBeHidden();
  await answer(next.page);
  await expect(button(next.page)).toBeVisible();
  await expect(next.playground.partNames).toHaveText(["table"]);
  await expect.poll(() => scripts(next.page)).toEqual([STOOL, TABLE]);
  await expect(status(next.page)).toHaveText("");
});

test("what somebody made before the projects came gets its picture too", async ({ playground, page, context }) => {
  await make(playground, STOOL, "stool");
  await page.close();
  await openLate(context);
  const next = await early(context);
  await make(next.playground, TABLE, "table");
  // The page takes the picture of a scene that rests, and had no place for it then.
  await next.page.waitForTimeout(3000);
  await answer(next.page);
  await expect(button(next.page)).toBeVisible();
  // Nobody opens the list here, because that takes a picture too.
  await next.page.waitForTimeout(4000);
  await next.page.close();
  const linked = await early(context, await toLink("cup = cyl(80, 40)\n", "/"));
  await answer(linked.page);
  await button(linked.page).click();
  const made = linked.page.getByRole("dialog", { name: "Projects" }).getByRole("listitem");
  await expect(made).toHaveCount(2);
  await expect(made.first().locator("img")).toBeVisible();
});

test("a page that closes before the projects come leaves its work for the next one", async ({ playground, page, context }) => {
  await make(playground, STOOL, "stool");
  await page.close();
  await openLate(context);
  const next = await early(context);
  await make(next.playground, TABLE, "table");
  await next.page.reload();
  await expect(next.playground.partNames).toHaveText(LAMP);
  await answer(next.page);
  await expect(next.playground.partNames).toHaveText(["table"]);
  await expect.poll(() => scripts(next.page)).toEqual([STOOL, TABLE]);
});

test("a link that opens before the projects come stays where it is", async ({ playground, page, context }) => {
  await make(playground, STOOL, "stool");
  await make(playground, TABLE, "table");
  await page.getByRole("button", { name: "Copy link" }).click();
  await page.waitForURL(/#s=/);
  const link = page.url();
  await make(playground, STOOL, "stool");
  await page.close();
  await openLate(context);
  const linked = await early(context, link);
  await answer(linked.page);
  await expect(button(linked.page)).toBeVisible();
  await expect(linked.playground.partNames).toHaveText(["table"]);
});

test("a demo that plays before the projects come goes on", async ({ playground, page, context }) => {
  await make(playground, STOOL, "stool");
  await page.close();
  await openLate(context);
  const demo = await early(context, "/?demo=camper-van");
  await answer(demo.page);
  await expect(button(demo.page)).toBeVisible();
  await expect(demo.page.getByText("Scripted demo, not written by Claude")).toBeVisible();
  await expect(demo.playground.partNames).not.toHaveText(["stool"]);
});

test("the browser never answers: the page says that the change is not saved", async ({ context }) => {
  await openLate(context);
  const { page, playground } = await early(context);
  await expect(status(page)).toHaveText("");
  await make(playground, STOOL, "stool");
  await expect(status(page)).toHaveText("Not saved");
  await expect(button(page)).toBeHidden();
});

test.describe("only the files of the projects come late", () => {
  const logo = { name: "logo.svg", body: LOGO };
  const withLogo = async (playground: Playground, page: Page) => {
    await make(playground, STOOL, "stool");
    await drop(page, logo);
    await expect(playground.partNames).toHaveText(["logo", "stool"]);
    await expect.poll(() => filesOnDisk(page)).toEqual(["logo.svg"]);
  };

  test("the project opens without them, and is whole when they are there", async ({ playground, page, context }) => {
    await withLogo(playground, page);
    await openLate(context, ["alchemesh.files"]);
    await page.reload();
    await expect(button(page)).toBeVisible();
    await expect(playground.scriptError).toBeVisible();
    await answer(page);
    await expect(playground.partNames).toHaveText(["logo", "stool"]);
    await expect(playground.scriptError).toBeHidden();
  });

  test("a file that somebody drops in the meantime is kept, and the script does not wait for it", async ({ playground, page, context }) => {
    await make(playground, STOOL, "stool");
    await openLate(context, ["alchemesh.files"]);
    await page.reload();
    await expect(playground.partNames).toHaveText(["stool"]);
    await drop(page, logo);
    await expect(playground.partNames).toHaveText(["logo", "stool"]);
    await expect.poll(async () => (await scripts(page))[0]).toContain("logo.svg");
    await answer(page);
    await expect.poll(() => filesOnDisk(page)).toEqual(["logo.svg"]);
    await page.reload();
    await expect(playground.scriptError).toBeVisible();
    await answer(page);
    await expect(playground.partNames).toHaveText(["logo", "stool"]);
  });

  test("a project that was deleted in the meantime comes back whole", async ({ playground, page, context }) => {
    await withLogo(playground, page);
    await openLate(context, ["alchemesh.files"]);
    await page.reload();
    await button(page).click();
    const list = page.getByRole("dialog", { name: "Projects" });
    const card = list.getByRole("listitem").first();
    await card.getByRole("button", { name: /^Delete/ }).click();
    await list.getByRole("button", { name: "Undo" }).click();
    await page.keyboard.press("Escape");
    await answer(page);
    await expect(playground.partNames).toHaveText(["logo", "stool"]);
    await page.reload();
    await expect(playground.scriptError).toBeVisible();
    await answer(page);
    await expect(playground.partNames).toHaveText(["logo", "stool"]);
  });
});
