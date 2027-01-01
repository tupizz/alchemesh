/** An image that a person drops goes on what is under the pointer, and the script says so. */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { drop, filesOnDisk, holdAt, png, squares } from "./dropping.ts";
import { Picture } from "./picture.ts";
import { expect, Playground, test } from "./playground.ts";

const WALL = 'wall = box(2, 0.2, 2, z0=0) | mat("paint", color=(0.1, 0.1, 0.1), roughness=0.9)\n';
const BRICK = { name: "brick.png", body: squares() };

/** From the front, with the wall in the middle. */
async function showWall(playground: Playground, script = WALL, part = "wall"): Promise<void> {
  await playground.work(script, part);
  await playground.page.keyboard.press("Escape");
  await playground.fit("1");
}

const nameOf = ([red, green, blue]: readonly number[]): string => {
  const [low, high] = [Math.min(red, green, blue), Math.max(red, green, blue)];
  if (high - low < 40) return "grey";
  const is = (value: number) => value > (low + high) / 2;
  return is(red) ? (is(green) ? "yellow" : "red") : is(green) ? "green" : "blue";
};

/** The colours around the middle of the view: upper left, upper right, lower left, lower right. */
async function quarters(page: Page, away = 0.08): Promise<string> {
  const picture = await Picture.take(page);
  const aside = (away * picture.height) / picture.width;
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => nameOf(picture.colour(0.5 + x * aside, 0.5 + y * away))).join(" ");
}

test("an image goes on the part under the pointer the right way up, and undo gives the colour back", async ({ playground, page }) => {
  await showWall(playground);
  const letGo = await holdAt(page, await playground.middle(), BRICK);
  await expect(page.getByText("Put on wall")).toBeVisible();
  await letGo();
  await expect(playground.script).toContainText('| box_uv(size=2) | mat("paint", texture="brick.png", roughness=0.9)');
  await expect.poll(() => quarters(page)).toBe("red green blue yellow");
  await expect(playground.scriptError).toBeHidden();
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.script).toHaveText(WALL.trim());
  await expect.poll(() => quarters(page)).toBe("grey grey grey grey");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect.poll(() => quarters(page)).toBe("red green blue yellow");
});

test("the clear half of a PNG lets the paint of the wall show through", async ({ playground, page }) => {
  await showWall(playground, "wall = box(2, 0.2, 2, z0=0) | color(1, 0, 0)\n");
  const body = png(64, 64, (x) => x < 32 ? [0, 180, 0, 255] : [0, 0, 0, 0]);
  await (await holdAt(page, await playground.middle(), { name: "label.png", body }))();
  await expect.poll(() => quarters(page)).toBe("green red green red");
});

test("the clear half of a label shows glass even when the PNG hides magenta there", async ({ playground, page }) => {
  await showWall(playground, 'wall = box(2, 0.2, 2, z0=0) | mat("glass")\n');
  await expect.poll(() => quarters(page)).toBe("grey grey grey grey");
  const body = png(64, 64, (x) => x < 32 ? [0, 180, 0, 255] : [255, 0, 255, 0]);
  await (await holdAt(page, await playground.middle(), { name: "label.png", body }))();
  await expect.poll(() => quarters(page)).toBe("green grey green grey");
});

test("a label on brick keeps its coordinates and the brick colour", async ({ playground, page }) => {
  await showWall(playground, 'wall = box(2, 0.2, 2, z0=0) | mat("brick")\n');
  const body = png(64, 64, (x) => x < 32 ? [0, 180, 0, 255] : [255, 0, 255, 0]);
  await (await holdAt(page, await playground.middle(), { name: "label.png", body }))();
  await expect(playground.script).toContainText('mat("brick") | mat(label="label.png") | box_uv(size=2)');
  await expect.poll(() => quarters(page)).toBe("green red green red");
});

test("one number in the panel is the width of the image, and a smaller one repeats it", async ({ playground, page }) => {
  await showWall(playground);
  await (await holdAt(page, await playground.middle(), BRICK))();
  const width = playground.properties.getByLabel("Image width");
  await expect(width).toHaveValue("2");
  await width.click();
  await width.fill("0.5");
  await width.press("Enter");
  await expect(playground.script).toContainText("box_uv(size=0.5)");
  // The middle of the wall is a corner of the image now: what is above it is the lower edge.
  await expect.poll(() => quarters(page, 0.03)).toBe("yellow blue green red");
});

test("with a face chosen, only that face gets the image, whole", async ({ playground, page }) => {
  await playground.work(WALL, "wall");
  await playground.fit("1");
  const middle = await playground.middle();
  // Beside the handles, which are in the middle.
  const { x, y } = { x: middle.x - middle.height * 0.2, y: middle.y - middle.height * 0.2 };
  await page.mouse.click(x, y);
  await expect(playground.properties.getByRole("heading")).toHaveText("wall box");
  const letGo = await holdAt(page, { x, y }, BRICK);
  await expect(page.getByText("Put on the chosen face of wall")).toBeVisible();
  await letGo();
  await expect(playground.script).toContainText('color=(0.1, 0.1, 0.1), roughness=0.9) | box_uv(rect=(0, 0, 1, 1), faces="front") | mat("brick", texture="brick.png", roughness=0.9, faces="front")');
  await expect.poll(() => quarters(page)).toBe("red green blue yellow");
  await page.keyboard.press("Escape");
  await playground.fit("3");
  await expect.poll(async () => nameOf((await Picture.take(page)).colour(0.5, 0.5))).toBe("grey");
});

test("with an edge chosen, the whole part gets the image", async ({ playground, page }) => {
  await playground.work(WALL, "wall");
  await playground.fit("1");
  const middle = await playground.middle();
  await page.keyboard.press("e");
  await expect(playground.properties.getByRole("heading")).toHaveText("wall box edge");
  const letGo = await holdAt(page, { x: middle.x, y: middle.y - middle.height * 0.2 }, BRICK);
  await expect(page.getByText("Put on wall")).toBeVisible();
  await letGo();
  await expect(playground.script).toContainText('box_uv(size=2) | mat("paint", texture="brick.png"');
});

test("an image on one of many copies goes on all of them, or says why it cannot", async ({ playground, page }) => {
  await showWall(playground, '_tile = box(1, 0.2, 2, z0=0)\ninst(_tile, at=[(-0.5, 0, 0), (0.5, 0, 0)], name="tile")\n', "tile copies ×2");
  await (await holdAt(page, await playground.middle(), BRICK))();
  await expect(playground.script).toContainText('_tile = box(1, 0.2, 2, z0=0) | box_uv(size=2) | mat("brick"');
  await expect(playground.scriptError).toBeHidden();
  const painted = '_tile = box(1, 0.2, 2, z0=0)\ninst(_tile | color(1, 0, 0), at=[(-0.5, 0, 0), (0.5, 0, 0)], name="tile")\n';
  await showWall(playground, painted, "tile copies ×2");
  await (await holdAt(page, await playground.middle(), BRICK))();
  await expect(playground.conversation.getByRole("alert")).toContainText("brick.png: the script paints the copies of tile in their inst()");
  await expect(playground.script).toHaveText(painted.replaceAll("\n", ""));
});

test("beside every part it is a plate of its own, with the proportion of the image", async ({ playground, page }) => {
  await showWall(playground);
  const { x, y, height } = await playground.middle();
  const letGo = await holdAt(page, { x, y: y - height * 0.47 }, { name: "poster.png", body: squares(80, 40) });
  await expect(page.getByText("Drop to add")).toBeVisible();
  await letGo();
  await expect(playground.partNames).toHaveText(["poster", "wall"]);
  await expect(playground.properties).toContainText("1 × 0.02 × 0.5 m");
});

test("beside a person, the image is there after undo, redo and a reload, and the .glb has it", async ({ playground, page }) => {
  const both = `${WALL}ana = person(pose="wave", at=(0, 1.5, 0))\n`;
  await showWall(playground, both);
  await expect(playground.partNames).toHaveText(["ana", "wall"]);
  await (await holdAt(page, await playground.middle(), BRICK))();
  await expect.poll(() => quarters(page)).toBe("red green blue yellow");
  const painted = await playground.script.innerText();
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.script).toHaveText(both.replaceAll("\n", ""));
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect.poll(() => playground.script.innerText()).toBe(painted);
  await expect.poll(() => filesOnDisk(page)).toEqual(["brick.png"]);

  await page.reload();
  await expect(playground.partNames).toHaveText(["ana", "wall"]);
  await playground.fit("1");
  await expect.poll(() => quarters(page)).toBe("red green blue yellow");
  await page.getByRole("button", { name: "Download" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".glb" }).click()]);
  const glb = await readFile(await download.path());
  const start = 20 + glb.readUInt32LE(12);
  const { images, bufferViews } = JSON.parse(glb.toString("utf8", 20, start));
  expect(images).toHaveLength(1);
  const { byteOffset = 0, byteLength } = bufferViews[images[0].bufferView];
  expect(glb.subarray(start + 8 + byteOffset, start + 8 + byteOffset + byteLength).equals(BRICK.body)).toBe(true);
  await expect(playground.notices.filter({ hasText: "does not get" })).toHaveCount(0);
});

test("without a pointer, a file that somebody chooses goes on the selected part", async ({ playground, page }) => {
  await playground.work(WALL, "wall");
  const asked = page.waitForEvent("filechooser");
  await page.keyboard.press("ControlOrMeta+K");
  await page.getByRole("combobox", { name: "Search" }).fill("import a file");
  await page.keyboard.press("Enter");
  await (await asked).setFiles({ name: "brick.png", mimeType: "image/png", buffer: squares() });
  await expect(playground.script).toContainText('texture="brick.png"');
});

const ASKS = `${WALL}post = box(0.2, 0.2, 3) | box_uv() | mat("oak", texture="oak.png")\n`;

test("whoever downloads a scene without one of its images reads which one is grey in the file", async ({ playground, page }) => {
  await playground.replaceScript(ASKS);
  await expect(playground.partNames).toHaveText(["post", "wall"]);
  const download = async (format: string) => {
    await page.getByRole("button", { name: "Download" }).click();
    await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: `.${format}` }).click()]);
  };
  const said = playground.notices.filter({ hasText: "The downloaded file does not get" });
  // This one has no images at all.
  await download("stl");
  await expect(said).toHaveCount(0);
  await download("glb");
  await expect(said).toHaveText("The downloaded file does not get oak.png. It is grey there. Drop it on this page and download again.");
});

test("whoever sends a link reads which image stays behind, and whoever opens it sees the scene with grey in its place", async ({ playground, page, browser }) => {
  await playground.replaceScript(ASKS);
  await expect(playground.partNames).toHaveText(["post", "wall"]);
  const missing = (one: Playground) => one.page.getByRole("button", { name: "This page does not have oak.png, so it is grey. Drop it, or choose it here." });
  await expect(missing(playground)).toBeVisible();
  await expect(playground.scriptError).toBeHidden();
  await drop(page, { name: "oak.png", body: squares() });
  await expect(missing(playground)).toBeHidden();
  await expect(playground.script).toHaveText(ASKS.replaceAll("\n", ""));
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(playground.notices).toContainText("Who opens the link does not get oak.png.");
  await expect(page).toHaveURL(/#s=/);

  const context = await browser.newContext();
  const friend = new Playground(await context.newPage());
  await friend.appear(page.url());
  await expect(friend.partNames).toHaveText(["post", "wall"]);
  await expect(missing(friend)).toBeVisible();
  await context.close();
});

test("an image that no script can use says why, and changes nothing", async ({ playground, page }) => {
  await showWall(playground);
  const damaged = squares().subarray(0, 60);
  await drop(page, { name: "photo.webp", body: "RIFF" }, { name: "notes.png", body: "hello" }, { name: "broken.png", body: damaged }, { name: "huge.png", body: Buffer.concat([damaged.subarray(0, 16), Buffer.from([0, 0, 0x40, 0]), damaged.subarray(20)]) });
  const alerts = playground.conversation.getByRole("alert");
  await expect(alerts).toHaveCount(4);
  await expect(alerts.nth(0)).toContainText("photo.webp: no script can use a WebP");
  await expect(alerts.nth(1)).toContainText("notes.png: it is no PNG or JPEG inside");
  await expect(alerts.nth(2)).toContainText("broken.png: it is damaged");
  await expect(alerts.nth(3)).toContainText("huge.png: it is 16384 × 64 points");
  await expect(playground.script).toHaveText(WALL.trim());
});

/** On the skin, the clothes and the hair it would be one picture over the face. */
for (const [how, script] of [["", "ana = person()\n"], [", also when the script turned them later", "_base = person()\nana = _base | rotate(0, 0, 10)\n"]] as const)
  test(`an image that is let go on a person stands beside them${how}`, async ({ playground, page }) => {
    await showWall(playground, script, "ana");
    const letGo = await holdAt(page, await playground.middle(), BRICK);
    await expect(page.getByText("Put beside the scene")).toBeVisible();
    await letGo();
    await expect(playground.partNames).toHaveText(["ana", "brick"]);
    await expect(playground.script).toContainText(script.trim().split("\n").at(-1)!);
    await expect(playground.script).not.toContainText(/ana = [^=]*texture/);
    await expect(playground.scriptError).toBeHidden();
    await page.keyboard.press("ControlOrMeta+Z");
    await expect(playground.partNames).toHaveText(["ana"]);
  });

test("an image for the selected person stands beside them too", async ({ playground, page }) => {
  await playground.work("ana = person()\n", "ana");
  const chat = (await page.getByRole("region", { name: "Chat" }).boundingBox())!;
  const letGo = await holdAt(page, { x: chat.x + chat.width / 2, y: chat.y + chat.height / 2 }, BRICK);
  await expect(page.getByText("Put beside the scene")).toBeVisible();
  await letGo();
  await expect(playground.partNames).toHaveText(["ana", "brick"]);
  await expect(playground.script).toContainText("ana = person()");
});

for (const kind of ["brass", "glass"]) {
  test(`white ink on ${kind} hides the surface only where the sticker is opaque`, async ({ playground, page }) => {
    await showWall(playground, `wall = box(2, 0.3, 2, z0=0) | bevel(all, 0.05, segs=4) | mat("${kind}")
back = box(2, 0.1, 2, z0=0) | move(0, 0.28, 0) | color(0.06, 0.19, 0.82)\n`);
    const before = (await Picture.take(page)).colour(0.65, 0.38);
    const body = png(64, 64, (x) => x < 32 ? [255, 255, 255, 255] : [255, 0, 255, 0]);
    await (await holdAt(page, await playground.middle(), { name: "mark.png", body }))();
    await expect(playground.script).toContainText('label="mark.png"');
    await expect.poll(async () => {
      const picture = await Picture.take(page);
      const gap = picture.colour(0.65, 0.38);
      return Math.min(...picture.colour(0.35, 0.38)) > 210 && gap.every((c, i) => Math.abs(c - before[i]) < 6);
    }).toBe(true);
  });
}
