/** Who prints the scene gets every part on its best side, and who wants the parts in place still does. */
import { readFile } from "node:fs/promises";
import type { Download, Page } from "@playwright/test";
import { expect, type Playground, test } from "./playground.ts";

/** A sign that hangs on a wall: a board, a letter on it, three pins and a post behind it. */
const SIGN = `units("mm")
board = box(180, 90, 4) | rot(90, 0, 0)
letter = text3d("A", 22, 3, at=(0, 0, 2)) | rot(90, 0, 0)
pin = cyl(3, 4) | rot(90, 0, 0)
pins = inst(pin, at=[(80, 0, 40), (-80, 0, 40)])
post = box(10, 10, 150, at=(0, 20, 0))
`;
const FLAT = "3D printing, laid flat .3mf";
const IN_PLACE = "3D printing, as in the scene .3mf";
const openMenu = (page: Page) => page.getByRole("button", { name: "Download", exact: true }).click();
const row = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
const told = (page: Page) => page.getByRole("status", { name: "About the file" });

async function download(page: Page, name: string): Promise<Download> {
  await openMenu(page);
  const [file] = await Promise.all([page.waitForEvent("download"), row(page, name).click()]);
  return file;
}

/** The lowest and the highest point of each part of a 3MF, and where its box is on the bed. The file is not compressed. */
async function parts(file: Download): Promise<Record<string, { z: number[]; x: number[]; y: number[] }>> {
  const objects = (await readFile(await file.path())).toString("latin1").matchAll(/<object id="\d+" name="([^"]+)".*?<\/object>/g);
  const reach = (xml: string, axis: string) => {
    const at = [...xml.matchAll(new RegExp(` ${axis}="([^"]+)"`, "g"))].map(([, number]) => Number(number));
    return [Math.min(...at), Math.max(...at)].map((number) => Math.round(number * 100) / 100 + 0);
  };
  return Object.fromEntries([...objects].map(([xml, name]) => [name, { x: reach(xml, "x"), y: reach(xml, "y"), z: reach(xml, "z") }]));
}
const heights = (found: Awaited<ReturnType<typeof parts>>) => Object.fromEntries(Object.entries(found).map(([name, { z }]) => [name, z]));

async function begin(playground: Playground, script = SIGN): Promise<void> {
  await playground.replaceScript(script);
  await expect(playground.partNames).toHaveText(["board", "letter", "pin", "pin copies", "post"]);
}

test("the menu has a file with every part laid flat, and the one with the parts in place", async ({ playground, page }) => {
  await begin(playground);

  const flat = await download(page, FLAT);
  const inPlace = await download(page, IN_PLACE);

  expect([flat, inPlace].map((file) => file.suggestedFilename())).toEqual(["alchemesh-laid-flat.3mf", "alchemesh.3mf"]);
  const lying = await parts(flat);
  expect(heights(lying)).toEqual({ board: [0, 4], letter: [0, 3], pin: [0, 4], pin_0: [0, 4], pin_1: [0, 4], post: [0, 10] });
  const boxes = Object.values(lying);
  for (const [at, one] of boxes.entries())
    for (const other of boxes.slice(at + 1)) expect(Math.max(one.x[0] - other.x[1], other.x[0] - one.x[1], one.y[0] - other.y[1], other.y[0] - one.y[1])).toBeGreaterThanOrEqual(4.99);
  expect(heights(await parts(inPlace))).toMatchObject({ board: [-45, 45], post: [-75, 75] });
  await expect(told(page)).toHaveCount(0);
});

test("a hidden part stays out of both files, and the line about it is above both", async ({ playground, page }) => {
  await begin(playground);
  await page.getByRole("button", { name: "Hide post" }).click();

  await openMenu(page);
  const menu = page.getByRole("menu", { name: "Download" });
  await expect(menu.getByRole("note")).toHaveText("4 of 5 parts, without the hidden one");
  await expect(menu.locator("p, button")).toHaveText([/^4 of 5/, /^games and the web/i, /^3D printing, laid flat/, /^3D printing, as in the scene/, /^older 3D printers/i, /^CAD/, /^Video/]);
  await page.keyboard.press("Escape");

  const names = ["board", "letter", "pin", "pin_0", "pin_1"];
  expect(Object.keys(await parts(await download(page, FLAT)))).toEqual(names);
  expect(Object.keys(await parts(await download(page, IN_PLACE)))).toEqual(names);
});

const LARGE = SIGN.replace("post = box(10, 10, 150", "post = box(10, 10, 300");
const SENTENCE = "post is larger than a common bed (220 x 220 mm)";

test("a part that a common bed is too small for has its name told with both files, until the scene is another", async ({ playground, page }) => {
  await begin(playground, LARGE);

  await download(page, FLAT);
  await expect(told(page)).toHaveText(SENTENCE);
  await told(page).getByRole("button", { name: "Close" }).click();
  await expect(told(page)).toHaveCount(0);

  await download(page, IN_PLACE);
  await expect(told(page)).toHaveText(SENTENCE);
  await playground.replaceScript(SIGN);
  await expect(told(page)).toHaveCount(0);

  await playground.replaceScript(LARGE);
  await expect(playground.parts).toHaveCount(5);
  await page.getByRole("button", { name: "Hide post" }).click();
  await download(page, FLAT);
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  await expect(told(page)).toHaveCount(0);
});

test("the file for CAD has the names of the parts told that are flat facets in it", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\nbody = box(20, 20, 20) | bevel(all, 2, segs=8)\npin = cyl(5, 20, at=(40, 0, 0))\n');
  await expect(playground.partNames).toHaveText(["body", "pin"]);

  const file = await download(page, "CAD .step");
  expect(file.suggestedFilename()).toBe("alchemesh.step");
  await expect(told(page)).toHaveText("The STEP file has flat facets in place of round faces of body");

  await page.getByRole("button", { name: "Hide body" }).click();
  await download(page, "CAD .step");
  await expect(told(page)).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("both lines fit in the menu, and the sentence about a large part is over the 3D view", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("tab", { name: "Script" }).click();
    await page.getByRole("region", { name: "Script", exact: true }).getByRole("textbox").fill('units("mm")\npost = box(10, 10, 300)\n');
    await expect(page.getByRole("region", { name: "3D view" })).toContainText("1 part");

    await openMenu(page);
    for (const name of [FLAT, IN_PLACE]) {
      // The menu grows while it opens.
      await expect.poll(async () => (await row(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const box = (await row(page, name).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(await row(page, name).evaluate((button) => [...button.children].every((text) => text.getClientRects().length === 1 && text.scrollWidth <= text.clientWidth + 1))).toBe(true);
    }
    await Promise.all([page.waitForEvent("download"), row(page, FLAT).click()]);

    await expect(told(page)).toHaveText(SENTENCE);
    const note = (await told(page).boundingBox())!;
    expect(note.x >= 0 && note.x + note.width <= 390).toBe(true);
  });
});
