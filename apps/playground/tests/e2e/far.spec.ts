/** What is far away has fewer triangles, and nobody sees it. The counts are of what the page asks of the graphics card. */
import { readdir, readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { holdAt, squares } from "./dropping.ts";
import { Picture } from "./picture.ts";
import { expect, type Playground, test } from "./playground.ts";

const PERSON = 'units("m")\nana = person(hair=(0.2, 0.13, 0.08), haircut="bob")\n';
/** Sharp corners, two colours that meet along round holes, and three copies of something round for an image. */
const THINGS = `units("m")
plate = box(1.2, 0.2, 1.2, z0=0) | cut(cyl(0.05, 1, segs=256) | rotate(90, 0, 0), at=[(-0.525 + 0.15*(i % 8), 0, 0.075 + 0.15*(i // 8)) for i in range(64)]) | color(0.8, 0.15, 0.1) | color(0.1, 0.3, 0.8, faces="front")
_ball = sphere(0.35, segs=256) | mat("paint", color=(0.9, 0.9, 0.9), roughness=0.9)
inst(_ball, at=[(1.1, 0, 0.35), (1.9, 0, 0.35), (1.5, 0, 0.95)], name="ball")
`;
const BRICK = { name: "brick.png", body: squares() };

const CHUNKS = new URL("../../.next/static/chunks/", import.meta.url);
/** The file with the code that finds the triangles. */
async function simplifier(): Promise<(url: URL) => boolean> {
  for (const name of await readdir(CHUNKS)) if (name.endsWith(".js") && (await readFile(new URL(name, CHUNKS), "utf8")).includes("simplifyPrune")) return (url) => url.pathname.endsWith(name);
  throw new Error("The build has no file with the simplifier.");
}

/** Counts the triangles of each picture, before the code of the page. */
const count = (page: Page) =>
  page.addInitScript(() => {
    const seen = { last: 0, most: 0, now: 0 };
    Object.assign(globalThis, { seen });
    const add = (kind: number, corners: number, copies = 1) => {
      if (kind !== WebGL2RenderingContext.TRIANGLES) return;
      if (!seen.now)
        setTimeout(() => {
          seen.last = seen.now;
          seen.most = Math.max(seen.most, seen.now);
          seen.now = 0;
        });
      seen.now += (corners / 3) * copies;
    };
    const { drawElements, drawElementsInstanced } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.drawElements = function (...what) {
      add(what[0], what[1]);
      drawElements.apply(this, what);
    };
    WebGL2RenderingContext.prototype.drawElementsInstanced = function (...what) {
      add(what[0], what[1], what[4]);
      drawElementsInstanced.apply(this, what);
    };
  });
type Seen = { last: number; most: number };
const seen = (page: Page): Promise<Seen> => page.evaluate(() => ({ ...(globalThis as unknown as { seen: Seen }).seen }));
const forget = (page: Page) => page.evaluate(() => void Object.assign((globalThis as unknown as { seen: Seen }).seen, { most: 0 }));

/** Opens a scene with nothing selected, from the front, with the pointer over it. */
async function show(playground: Playground, script: string, part: string): Promise<void> {
  await playground.work(script, part);
  await playground.page.keyboard.press("Escape");
  await playground.fit("1");
}
/** Steps of the wheel, away from the scene or towards it. */
async function zoom(playground: Playground, steps: number): Promise<void> {
  for (let i = 0; i < Math.abs(steps); i++) await playground.page.mouse.wheel(0, 100 * Math.sign(steps));
  await playground.cameraStops();
}
/** The work starts when the scene is still, and nobody can see when it is over. */
const settles = (page: Page) => page.waitForTimeout(3000);
const shownCount = (page: Page) => page.locator(".stats span").innerText();

test("someone far away has fewer triangles, and all of them when the camera is near", async ({ playground, page }) => {
  await count(page);
  const isSimplifier = await simplifier();
  const asked: string[] = [];
  page.on("request", (request) => isSimplifier(new URL(request.url())) && asked.push(request.url()));
  await page.reload();
  await show(playground, "a = box(1, 1, 1)\n", "a");
  await settles(page);
  expect(asked, "a small scene needs nothing").toEqual([]);

  await show(playground, PERSON, "ana");
  const total = await shownCount(page);
  await expect.poll(() => asked.length).toBe(1);
  await settles(page);
  await zoom(playground, 3);
  const { last: far } = await seen(page);
  await zoom(playground, -12);
  const { last: near } = await seen(page);
  expect(near).toBeGreaterThan(70_000);
  expect(far).toBeLessThan(near * 0.45);
  expect(await shownCount(page), "the count is of the scene").toBe(total);
  expect(asked).toHaveLength(1);
});

test("a saved picture and a video have every triangle", async ({ playground, page }) => {
  await count(page);
  await page.reload();
  await show(playground, PERSON.replace('"bob")', '"bob", moves=[("walk", (0.5, 0, 0)), ("wave", 1)])'), "ana");
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await settles(page);
  await zoom(playground, 3);
  // The shadow and the light of the corners take two more drawings of everybody.
  const { last: far } = await seen(page);
  expect(far).toBeLessThan(70_000);

  await forget(page);
  await page.keyboard.press("ControlOrMeta+K");
  await page.keyboard.type("Download a picture");
  await Promise.all([page.waitForEvent("download"), page.getByRole("option", { name: "Download a picture", exact: true }).click()]);
  expect((await seen(page)).most).toBeGreaterThan(140_000);

  await page.getByRole("button", { name: "Download", exact: true }).click();
  await page.getByRole("menuitem", { name: "Video" }).click();
  await page.getByRole("region", { name: "Video" }).waitFor();
  await expect.poll(async () => (await seen(page)).last).toBeGreaterThan(140_000);
});

for (const [name, script, part] of [
  ["a person", PERSON, "ana"],
  ["sharp corners, two colours and an image on copies", THINGS, "ball copies ×3"],
] as const)
  test(`${name}: the picture and the shadow are the same with fewer triangles, and without the file for them nobody reads an error`, async ({ playground, page }, info) => {
    const isSimplifier = await simplifier();
    let isLost = true;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(isSimplifier, (route) => (isLost ? route.abort() : route.continue()));
    await count(page);
    const take = async () => {
      await page.reload();
      await show(playground, script, part);
      if (script === THINGS) {
        const { x, y, height } = await playground.middle();
        await (await holdAt(page, { x: x + height * 0.33, y: y + height * 0.12 }, BRICK))();
        await expect(playground.script).toContainText("brick.png");
        // The part is selected once its image is there.
        await playground.cameraStops();
        await page.keyboard.press("Escape");
        await page.mouse.move(x, y);
        await playground.fit("1");
      }
      // Three tries of a file that does not come take longer.
      await page.waitForTimeout(isLost ? 9000 : 3000);
      const picture = await Picture.take(page);
      const path = info.outputPath(isLost ? "whole.png" : "far.png");
      await page.locator("canvas").screenshot({ path, style: ".canvas ~ * { visibility: hidden }" });
      await info.attach(isLost ? "whole" : "far", { path });
      // The picture of now, after the photo that the page takes of a new scene.
      await zoom(playground, 1);
      return { picture, triangles: (await seen(page)).last };
    };
    const whole = await take();
    // Next.js has an empty one for itself.
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
    expect(errors).toEqual([]);
    isLost = false;
    const far = await take();
    expect(far.triangles).toBeLessThan(whole.triangles * 0.7);
    const apart = far.picture.apart(whole.picture, 8);
    await info.attach("difference", { body: JSON.stringify({ apart, whole: whole.triangles, far: far.triangles }) });
    // Blotches on a face make 13, and the few points along an outline make 7.
    expect(apart).toBeLessThan(10);
  });
