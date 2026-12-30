/** A file that moves: it plays here, goes where a person puts it, and comes out with all that it had. */
import { readFile } from "node:fs/promises";
import type { Browser, Page } from "@playwright/test";
import { AnimationMixer, type Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { kinds } from "../../../../tests/clip_files.mjs";
import { drop, emptyIn } from "./dropping.ts";
import { expect, Playground, test } from "./playground.ts";

const HERO = { name: "hero.glb", body: kinds() };
/** As `clip=` calls them. The third has no name in the file, and two have the same. */
const CLIPS = ["Jumps", "Bends", "clip 2", "Walk", "Walk (2)"];

const time = (page: Page) => page.getByRole("slider", { name: "Time" });
const second = async (page: Page) => Number(await time(page).inputValue());
const clip = (page: Page) => page.getByRole("combobox", { name: "Clip" });

async function download(page: Page, row: string): Promise<Buffer> {
  await page.getByRole("button", { name: "Download", exact: true }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: row }).click()]);
  return readFile(await file.path());
}

/** Every point of a file at five moments of each clip, as three.js plays it. The clips come in the order of `names`. */
async function played(file: Buffer, names: readonly string[]) {
  const { scene, animations } = await new GLTFLoader().parseAsync(new Uint8Array(file).buffer, "");
  const left = [...animations];
  return names.map((name) => {
    const [animation] = left.splice(left.findIndex((one) => one.name === name), 1);
    const mixer = new AnimationMixer(scene);
    mixer.clipAction(animation).play();
    const moments = [0, 0.21, 0.5, 0.77, 0.999].map((part) => {
      mixer.setTime(part * animation.duration);
      scene.updateMatrixWorld(true);
      const points: Vector3[] = [];
      scene.traverse((node) => {
        const mesh = node as Mesh;
        if (mesh.isMesh && mesh.name !== "post") for (let i = 0; i < mesh.geometry.getAttribute("position").count; i++) points.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
      });
      return points;
    });
    mixer.stopAllAction();
    return moments;
  });
}

test("a file that moves plays, does another clip, goes to its place, and comes out with all that it had", async ({ playground, page }) => {
  test.setTimeout(120_000);
  await emptyIn(playground, "m");
  await playground.replaceScript('units("m")\npost = box(0.1, 0.1, 1, at=(0, 0, 0.5))\n');
  await expect(playground.partNames).toHaveText(["post"]);
  await drop(page, HERO);
  await expect(playground.script).toContainText('hero = load("hero.glb", clip="Jumps")');
  await expect(playground.partNames).toHaveText(["hero", "post"]);
  await expect(time(page)).toHaveAttribute("max", "1.5");
  const before = await second(page);
  await expect.poll(() => second(page)).not.toBe(before);
  // Nothing is lost, so nothing says so.
  await expect(page.getByRole("region", { name: "Script", exact: true })).not.toContainText(/not kept|invalid|Has holes/);

  await expect(clip(page).getByRole("option")).toHaveText(CLIPS);
  await clip(page).selectOption("Bends");
  await expect(playground.script).toContainText('clip="Bends"');
  await expect(time(page)).toHaveAttribute("max", "2");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(time(page)).toHaveAttribute("max", "1.5");
  await expect(clip(page)).toHaveValue("Jumps");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(time(page)).toHaveAttribute("max", "2");

  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  const placed = async () => /clip="Bends"\) \| move\(([-\d.]+), ([-\d.]+), ([-\d.]+)\)/.exec(await playground.script.innerText())!.slice(1).map(Number);
  const start = await placed();
  await page.keyboard.press("g");
  await page.keyboard.type("x1");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await placed())[0]).toBeCloseTo(start[0] + 1, 4);
  await expect(time(page)).toBeVisible();

  const file = await download(page, ".glb");
  const [right, back, up] = await placed();
  // The first clip of the file is the one that plays here.
  const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString());
  expect(json.animations.map(({ name }: { name?: string }) => name)).toEqual(["Bends", "Jumps", undefined, "Walk", "Walk"]);
  expect(json.nodes.some(({ name }: { name: string }) => name === "post")).toBe(true);
  const names = ["Bends", "Jumps", "Walk", "Walk"];
  const [is, was] = await Promise.all([played(file, names), played(HERO.body, names)]);
  const by = new Vector3(right, up, -back);
  const worst = Math.max(...was.flatMap((moments, i) => moments.flatMap((points, k) => points.map((point, at) => point.add(by).distanceTo(is[i][k][at])))));
  expect(worst).toBeLessThan(1e-4);

  // The same file opens again, and it is still a file that moves.
  await playground.replaceScript('units("m")\n');
  await expect(playground.parts).toHaveCount(0);
  await drop(page, { name: "again.glb", body: file });
  await expect(playground.script).toContainText('again = load("again.glb", clip="Bends")');
  await expect(time(page)).toHaveAttribute("max", "2");
  await page.reload();
  await expect(playground.partNames).toHaveText(["again"]);
  await expect(time(page)).toHaveAttribute("max", "2");
});

test("a file without a place for a movement says who stands still in it", async ({ playground, page }) => {
  await emptyIn(playground, "m");
  await drop(page, HERO);
  await expect(time(page)).toBeVisible();
  await download(page, ".stl");
  await expect(playground.notices).toContainText("hero stands still in this file, as when the clip starts. The .glb keeps the skeleton and the clips.");
});

/** Somebody else, who has only the address. */
async function outside(browser: Browser, link: string): Promise<Playground> {
  const context = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": crypto.randomUUID() } });
  const other = new Playground(await context.newPage());
  await other.page.goto(link);
  return other;
}

for (const how of ["a link", "a shared scene"]) {
  test(`who comes by ${how} is asked for the file, and then sees it move`, async ({ playground, page, context, browser }) => {
    test.setTimeout(180_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await emptyIn(playground, "m");
    await drop(page, HERO);
    await expect(time(page)).toBeVisible();
    if (how === "a link") await page.getByRole("button", { name: "Copy link" }).click();
    else {
      await page.getByRole("button", { name: "Invite" }).click();
      await page.getByRole("dialog", { name: "Invite" }).getByRole("button", { name: "Copy link, can edit" }).click();
    }
    await expect(playground.notices).toContainText("hero.glb");
    const other = await outside(browser, await page.evaluate(() => navigator.clipboard.readText()));
    await expect(other.page.getByText("This page does not have hero.glb")).toBeVisible({ timeout: 60_000 });
    await drop(other.page, HERO);
    await expect(time(other.page)).toHaveAttribute("max", "1.5", { timeout: 60_000 });
    await expect(other.script).toContainText('clip="Jumps"');
    await other.page.context().close();
  });
}
