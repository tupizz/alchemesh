/** While a script is written again, the person keeps the scene that they had. */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import type { Answer } from "../../src/agent/replay.ts";
import { expect, type Playground, test } from "./playground.ts";

const STOOL = `units("mm")
base = cyl(40, 8, z0=0)
post = cyl(6, 80, z0=8)
seat = cyl(45, 6, z0=88)
`;
/** Numbers and a function, which make no part. */
const BEGINNING = `units("mm")
wide = 900
deep = 400
def leg(x) = box(40, 40, 700, z0=0, at=(x, 0, 0))
`;
const TABLE = `${BEGINNING}top = box(wide, deep, 30, z0=700)
left = leg(-400)
right = leg(400)
`;
const say = (text: string): Answer => ({ blocks: [{ text }] });
const write = (script: string): Answer => ({ blocks: [{ tool: "write_script", input: { script } }] });
const edit = (old_text: string, new_text: string): Answer => ({ blocks: [{ tool: "edit_script", input: { old_text, new_text } }] });

const corner = (page: Page) => page.locator(".stats");
const BEFORE = "Scene before this change";

/** A stool of the person, and a message for which the model writes another scene. */
async function begin(playground: Playground, ask = "Make it a table"): Promise<void> {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  await watch(playground.page);
  await playground.ask(ask);
  await playground.giveKey();
}

/** Notes every moment in which the list of the parts is empty. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen = Object.assign(window, { empty: 0 });
    const list = document.querySelector(".outliner")!;
    new MutationObserver(() => void (seen.empty += Number(!list.querySelector("li")))).observe(list, { childList: true, subtree: true });
  });
const timesEmpty = (page: Page) => page.evaluate(() => (window as unknown as { empty: number }).empty);

test("the scene stays until the new one has a part, says that it is the one of before, and can be downloaded", async ({ playground, page, claude }) => {
  claude.willAnswer({ ...write(TABLE), holdAfter: "top = box(wide" }, say("A table."));
  await begin(playground);
  await claude.held;
  await expect(playground.script).toContainText("def leg(x)");
  await expect(corner(page)).toHaveText(BEFORE);
  const [words, buttons] = await Promise.all([corner(page).boundingBox(), page.getByRole("radiogroup", { name: "Shading" }).or(page.getByRole("group", { name: "Shading" })).boundingBox()]);
  expect(words!.x + words!.width).toBeLessThanOrEqual(buttons!.x);
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);

  await page.getByRole("button", { name: "Download", exact: true }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".glb" }).click()]);
  const glb = (await readFile(await file.path())).toString("latin1");
  for (const part of ["base", "post", "seat"]) expect(glb).toContain(`"${part}"`);

  claude.resume();
  await expect(playground.conversation).toContainText("A table.");
  await expect(playground.partNames).toHaveText(["left", "right", "top"]);
  await expect(corner(page)).not.toContainText(BEFORE);
  expect(await timesEmpty(page)).toBe(0);
});

test("a new script that ends with an error leaves the scene of before, and the corrected one takes its place", async ({ playground, page, claude }) => {
  const seen = Promise.withResolvers<void>();
  claude.willAnswer(write(`${BEGINNING}top = slab_of_doom(wide)\n`), { ...edit("slab_of_doom(wide)", "box(wide, deep, 30)"), thinksUntil: [seen.promise] }, say("A table top."));
  await begin(playground);
  await expect(playground.conversation).toContainText("Wrote a script with an error");
  await expect(corner(page)).toContainText(BEFORE);
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  seen.resolve();
  await expect(playground.conversation).toContainText("A table top.");
  await expect(playground.partNames).toHaveText(["top"]);
  await expect(corner(page)).not.toContainText(BEFORE);
  expect(await timesEmpty(page)).toBe(0);
});

test("the finished parts of a script with an error are not called the scene of before", async ({ playground, page, claude }) => {
  const seen = Promise.withResolvers<void>();
  claude.willAnswer({ ...write(TABLE.replace("right = leg(400)", "right = slab_of_doom(400)")), holdAfter: "right = " }, { ...edit("slab_of_doom(400)", "leg(400)"), thinksUntil: [seen.promise] }, say("A table."));
  await begin(playground);
  // A slow page can get the whole script before it shows a part of it, and then the scene of before stays.
  await claude.held;
  await expect(playground.partNames).toHaveText(["left", "top"]);
  claude.resume();
  await expect(playground.conversation).toContainText("Wrote a script with an error");
  await expect(playground.partNames).toHaveText(["left", "top"]);
  await expect(corner(page)).toContainText("2 parts");
  await expect(corner(page)).not.toContainText(BEFORE);
  seen.resolve();
  await expect(playground.conversation).toContainText("A table.");
  await expect(playground.partNames).toHaveText(["left", "right", "top"]);
});

test("an answer that is stopped before its first part gives the scene of before back, never an empty one", async ({ playground, page, claude }) => {
  claude.willAnswer({ ...write(TABLE), holdAfter: "top = box(wide" });
  await begin(playground);
  await claude.held;
  await expect(corner(page)).toContainText(BEFORE);
  await playground.stop.click();
  await expect(playground.send).toBeVisible();
  await expect(corner(page)).not.toContainText(BEFORE);
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  await expect(playground.script).toContainText("seat = cyl(45, 6, z0=88)");
  expect(await timesEmpty(page)).toBe(0);
  claude.resume();
});

test("a script that is meant to end empty leaves an empty scene, and undo brings the parts back", async ({ playground, page, claude }) => {
  claude.willAnswer(write(BEGINNING), say("Empty, with the sizes ready."));
  await begin(playground, "Take everything away");
  await expect(playground.conversation).toContainText("Empty, with the sizes ready.");
  await expect(playground.parts).toHaveCount(0);
  await expect(corner(page)).toContainText("0 parts");
  await expect(corner(page)).not.toContainText(BEFORE);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
});
