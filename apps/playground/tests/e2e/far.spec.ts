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

/** Counts the triangles of each time that the page draws the scene: the view, its shadow and the light of its corners. */
const count = (page: Page) =>
  page.evaluate(() => {
    const seen = { last: 0, most: 0, now: 0, inFrame: 0, frame: document.timeline.currentTime };
    Object.assign(globalThis, { seen });
    const add = (card: WebGL2RenderingContext, kind: number, corners: number, copies = 1) => {
      if (kind !== WebGL2RenderingContext.TRIANGLES) return;
      // On a slow machine a frame can come before anything else has its turn, and only this tells the two apart.
      if (seen.frame !== document.timeline.currentTime) Object.assign(seen, { inFrame: 0, now: 0, frame: document.timeline.currentTime });
      seen.now += (corners / 3) * copies;
      seen.inFrame = Math.max(seen.inFrame, seen.now);
      seen.most = Math.max(seen.most, seen.now);
      // The photo for the list of projects has every triangle, and comes when the page has nothing else to do. It never gets to the screen.
      if (card.getParameter(card.DRAW_FRAMEBUFFER_BINDING) === null) seen.last = seen.inFrame;
    };
    const { clear, drawElements, drawElementsInstanced } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.clear = function (what) {
      seen.now = 0;
      clear.call(this, what);
    };
    WebGL2RenderingContext.prototype.drawElements = function (...what) {
      add(this, what[0], what[1]);
      drawElements.apply(this, what);
    };
    WebGL2RenderingContext.prototype.drawElementsInstanced = function (...what) {
      add(this, what[0], what[1], what[4]);
      drawElementsInstanced.apply(this, what);
    };
  });
type Seen = { last: number; most: number };
/** `last` is of the last frame on the screen, and `most` of everything. Both since `forget`. */
const seen = (page: Page): Promise<Seen> => page.evaluate(() => ({ ...(globalThis as unknown as { seen: Seen }).seen }));
const forget = (page: Page) => page.evaluate(() => void Object.assign((globalThis as unknown as { seen: Seen }).seen, { last: 0, most: 0 }));
/** Waits for a count of the view. */
const last = (page: Page) => expect.poll(async () => (await seen(page)).last);

/** Nothing selected, all of it in the view, with the pointer over the scene. The keys go to the view, and not to the script. */
async function look(playground: Playground, part: string): Promise<void> {
  await playground.parts.getByRole("button", { name: part, exact: true }).click();
  const { x, y } = await playground.middle();
  await playground.page.keyboard.press("Escape");
  await playground.page.mouse.move(x, y);
  await playground.fit();
}
/** Steps of the wheel, away from the scene or towards it. */
async function zoom(playground: Playground, steps: number): Promise<void> {
  for (let i = 0; i < Math.abs(steps); i++) await playground.page.mouse.wheel(0, 100 * Math.sign(steps));
  await playground.cameraStops();
}
const shownCount = (page: Page) => page.locator(".stats span").innerText();

/** The triangles of the person, and more than they have when they are far away. */
const WHOLE = 70_000;
const FEWER = 45_000;

test("someone far away has fewer triangles, and all of them when the camera is near", async ({ playground, page }) => {
  await count(page);
  const isSimplifier = await simplifier();
  const asked: string[] = [];
  page.on("request", (request) => isSimplifier(new URL(request.url())) && asked.push(request.url()));
  await playground.work("a = box(1, 1, 1)\n", "a");
  // Nothing says that a page will not ask, so this waits longer than the page does with a heavy one.
  await page.waitForTimeout(2000);
  expect(asked, "a small scene needs nothing").toEqual([]);

  await playground.replaceScript(PERSON);
  await look(playground, "ana");
  const total = await shownCount(page);
  await zoom(playground, 3);
  await last(page).toBeLessThan(FEWER);
  await zoom(playground, -12);
  await last(page).toBeGreaterThan(WHOLE);
  expect(await shownCount(page), "the count is of the scene").toBe(total);
  expect(asked).toHaveLength(1);
});

test("someone who walks far away has fewer triangles, and a saved picture and a video have all of them", async ({ playground, page }) => {
  await count(page);
  await playground.replaceScript(PERSON.replace('"bob")', '"bob", moves=[("walk", (0.5, 0, 0)), ("wave", 1)])'));
  // The scene of before has a button for its own movement.
  await playground.parts.getByRole("button", { name: "ana", exact: true }).waitFor();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await look(playground, "ana");
  await zoom(playground, 3);
  await last(page).toBeLessThan(FEWER);

  // The soft shadow is drawn again only while something moves.
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await forget(page);
  await last(page).toBeGreaterThan(0);
  expect((await seen(page)).last, "the shadow too").toBeLessThan(FEWER);
  await page.getByRole("button", { name: "Pause", exact: true }).click();

  await forget(page);
  await page.keyboard.press("ControlOrMeta+K");
  await page.keyboard.type("Download a picture");
  await Promise.all([page.waitForEvent("download"), page.getByRole("option", { name: "Download a picture", exact: true }).click()]);
  expect((await seen(page)).most).toBeGreaterThan(WHOLE);

  await page.getByRole("button", { name: "Download", exact: true }).click();
  await page.getByRole("menuitem", { name: "Video" }).click();
  await page.getByRole("region", { name: "Video" }).waitFor();
  await last(page).toBeGreaterThan(WHOLE);
});

for (const [name, script, part] of [
  ["a person", PERSON, "ana"],
  ["sharp corners, two colours and an image on copies", THINGS, "ball copies ×3"],
] as const)
  test(`${name}: the picture and the shadow are the same with fewer triangles`, async ({ playground, page }, info) => {
    // The file for them waits until there is a picture without them.
    const file = Promise.withResolvers<void>();
    await page.route(await simplifier(), async (route) => {
      await file.promise;
      await route.continue();
    });
    await count(page);
    await playground.replaceScript(script);
    await look(playground, part);
    if (script === THINGS) {
      const { x, y, height } = await playground.middle();
      await (await holdAt(page, { x: x + height * 0.33, y: y + height * 0.12 }, BRICK))();
      await expect(playground.script).toContainText("brick.png");
      // The part is selected once its image is there.
      await playground.properties.waitFor();
      await look(playground, part);
    }
    const take = async (name: string) => {
      const path = info.outputPath(`${name}.png`);
      const file = await page.locator("canvas").screenshot({ path, style: ".canvas ~ * { visibility: hidden }" });
      await info.attach(name, { path });
      return { picture: Picture.read(file), triangles: (await seen(page)).last };
    };
    const whole = await take("whole");
    file.resolve();
    await last(page).toBeLessThan(whole.triangles * 0.7);
    await playground.fit();
    const far = await take("far");
    expect(far.triangles, "the picture is of fewer triangles").toBeLessThan(whole.triangles * 0.7);
    const apart = far.picture.apart(whole.picture, 8);
    await info.attach("difference", { body: JSON.stringify({ apart, whole: whole.triangles, far: far.triangles }) });
    // Blotches on a face make 13, and the few points along an outline make 7.
    expect(apart).toBeLessThan(10);
  });

test("without the file for them the scene stays whole, and nobody reads an error", async ({ playground, page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // The page asks three times before it goes on without the file.
  let tries = 0;
  await page.route(await simplifier(), (route) => {
    tries++;
    return route.abort();
  });
  await count(page);
  await playground.replaceScript(PERSON);
  await look(playground, "ana");
  await expect.poll(() => tries).toBeGreaterThanOrEqual(3);
  await zoom(playground, 1);
  await last(page).toBeGreaterThan(WHOLE);
  // Next.js has an empty one for itself.
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});
