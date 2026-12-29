/** A material of a file that lets through what is behind it, wherever somebody sees it. */
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { drop } from "./dropping.ts";
import { type Alpha, leaf, THERE } from "./leaf.ts";
import { Picture } from "./picture.ts";
import { expect, type Playground, test } from "./playground.ts";

// The video takes a while without a graphics card.
test.setTimeout(120_000);

/** A red wall right behind the leaves, as large as all of them. Then their columns share the width of what stands there. */
const behind = (leaves: number) => `units("m")\nwall = box(${2 * leaves}, 0.1, 2, z0=0) | move(${leaves - 1}, 0.2, 0) | mat("red", color=(0.8, 0.05, 0.05), roughness=1)\n`;
const LEAF = `${behind(1)}leaf = load("leaf.glb")\n`;

const OPAQUE: Alpha = { alphaMode: "OPAQUE" };
const BLEND: Alpha = { alphaMode: "BLEND" };
const MASK: Alpha = { alphaMode: "MASK", alphaCutoff: 0.3 };

const nameOf = ([red, green]: readonly number[]): string => (green > red * 2 ? "leaf" : red > green * 2 ? "wall" : "both");

/** What is at the middle of each column, in a picture from the front. */
function columns(picture: Picture, leaves = 1): string {
  const isScene = (x: number) => Math.max(...picture.colour(x, 0.5)) > 2 * Math.min(...picture.colour(x, 0.5));
  const across = Array.from({ length: picture.width - 8 }, (_, i) => (i + 4) / picture.width).filter(isScene);
  const [left, right] = [across[0], across.at(-1)!];
  const count = leaves * THERE.length;
  return Array.from({ length: count }, (_, i) => nameOf(picture.colour(left + ((i + 0.5) / count) * (right - left), 0.5))).join(" ");
}

async function show(playground: Playground, page: Page, script: string, files: Record<string, Buffer>, parts: string[]): Promise<void> {
  await playground.replaceScript(script);
  await drop(page, ...Object.entries(files).map(([name, body]) => ({ name, body })));
  await expect(playground.partNames).toHaveText(parts);
  await playground.parts.getByRole("button", { name: "wall", exact: true }).click();
  await page.keyboard.press("Escape");
}

/** The middle of a video as another page of the browser plays it. */
async function filmed(page: Page, path: string): Promise<Picture> {
  const cinema = await page.context().newPage();
  await cinema.evaluate(async (base64) => {
    const video = Object.assign(document.createElement("video"), { muted: true, src: `data:video/mp4;base64,${base64}` });
    document.body.append(video);
    const hears = (event: string) => new Promise((resolve, reject) => (video.addEventListener(event, resolve), video.addEventListener("error", () => reject(video.error))));
    await hears("loadeddata");
    video.currentTime = video.duration / 2;
    await hears("seeked");
  }, (await readFile(path)).toString("base64"));
  const picture = Picture.read(await cinema.locator("video").screenshot());
  await cinema.close();
  return picture;
}

for (const [alpha, seen] of [
  // An opaque material ignores the alpha of its image.
  [OPAQUE, "leaf leaf leaf leaf"],
  [BLEND, "leaf both wall wall"],
  // Whole or not there: half of the green is over the level, and a tenth is under it.
  [MASK, "leaf leaf wall wall"],
] as const)
  test(`a leaf with ${alpha.alphaMode} shows what the file says, in the view, to the model and in the file that somebody takes`, async ({ playground, page, claude }) => {
    await show(playground, page, LEAF, { "leaf.glb": leaf(alpha) }, ["leaf", "wall"]);
    await playground.fit("1");
    await expect.poll(async () => columns(await Picture.take(page))).toBe(seen);

    claude.willAnswer({ blocks: [{ tool: "look", input: { view: "front" } }] }, { blocks: [{ text: "I looked." }] });
    await playground.ask("What do you see?");
    await playground.giveKey();
    await expect(playground.conversation).toContainText("I looked.", { timeout: 45_000 });
    const [{ content }] = claude.received.at(-1)!.body.messages.at(-1)!.content;
    const photo = (content as { type: string; source?: { data: string } }[]).find(({ type }) => type === "image");
    expect(columns(await Picture.decode(page, photo!.source!.data))).toBe(seen);

    await page.getByRole("button", { name: "Download", exact: true }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: ".glb" }).click()]);
    const glb = await readFile(await download.path());
    const { materials } = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
    const { alphaMode = "OPAQUE", alphaCutoff } = materials.find(({ name }: { name: string }) => name === "leaf");
    expect({ alphaMode, ...(alphaCutoff !== undefined && { alphaCutoff }) }).toEqual(alpha);
  });

test("a video shows what is behind a leaf that blends and one with a mask", async ({ playground, page }) => {
  // What moves is behind the wall.
  const script = `${behind(2)}blend = load("blend.glb")
mask = load("mask.glb") | move(2, 0, 0)
unseen = box(0.1, 0.1, 0.1, z0=1) | move(0, 0.5 + 0.2 * animate(0, 1, seconds=0.25), 0)
`;
  await show(playground, page, script, { "blend.glb": leaf(BLEND), "mask.glb": leaf(MASK) }, ["blend", "mask", "unseen", "wall"]);
  await playground.fit("1");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await page.getByRole("menuitem", { name: "Video" }).click();
  const film = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("region", { name: "Video" }).getByRole("button", { name: "Make video" }).click();
  expect(columns(await filmed(page, await (await film).path()), 2)).toBe("leaf both wall wall leaf leaf wall wall");
});

test("where a mask has a hole there is no trace of the leaf, in the light and on the floor", async ({ playground, page }) => {
  // Two images, because the page draws the shapes of all things with one material before it draws the picture.
  const picture = async (kind: string, left: Buffer, right: Buffer) => {
    const script = `${behind(2).replace("(0.8, 0.05, 0.05)", "(0.8, 0.8, 0.8)")}left = load("left-${kind}.glb")\nright = load("right-${kind}.glb") | move(2, 0, 0)\n`;
    await show(playground, page, script, { [`left-${kind}.glb`]: left, [`right-${kind}.glb`]: right }, ["left", "right", "wall"]);
    await playground.fit();
    return Picture.take(page);
  };
  const [half, quarter] = [[1, 1, 0, 0], [1, 0, 0, 0]];
  const masked = await picture("masked", leaf(MASK, { there: half }), leaf(MASK, { there: quarter }));
  // The same leaves out of the hand of somebody with scissors.
  const cut = await picture("cut", leaf(OPAQUE, { there: half, share: 0.5 }), leaf(OPAQUE, { there: quarter, share: 0.25 }));
  const apart = (one: Picture, other: Picture, [x, y]: number[], [across, down]: readonly [number, number] = [0, 0]) => {
    const there = other.colour(x + across / other.width, y + down / other.height, 3);
    return Math.max(...one.colour(x, y, 3).map((value, k) => Math.abs(value - there[k])));
  };
  // An edge can be a point beside the other one, because the level of the mask is between two points of the image.
  const isSmooth = (place: number[]) => ([[-5, 0], [5, 0], [0, -5], [0, 5]] as const).every((step) => apart(cut, cut, place, step) < 5);
  const places = Array.from({ length: 80 * 80 }, (_, i) => [((i % 80) + 1) / 82, (Math.floor(i / 80) + 1) / 82]).filter(isSmooth);
  expect(places.length).toBeGreaterThan(4000);
  expect(Math.max(...places.map((place) => apart(masked, cut, place)))).toBeLessThan(4);
});
