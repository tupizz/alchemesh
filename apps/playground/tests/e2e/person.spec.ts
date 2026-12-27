/** People in a scene: the page gets their body with the first one, and each is one line of the script. */
import { Footage, type Frame } from "./footage.ts";
import { Picture } from "./picture.ts";
import { expect, test } from "./playground.ts";

/** The names that the build gives to the two files of a person. */
const FILES = /alchemesh-person[^/]*\.wasm|person[^/]*\.bin/;

test("a person comes from the menu, and only then does the page get the body", async ({ playground, page }) => {
  const files: string[] = [];
  page.on("request", (request) => FILES.test(request.url()) && files.push(request.url()));
  await playground.replaceScript('units("cm")\nbench = box(160, 40, 39, z0=0)\n');
  await expect(playground.partNames).toHaveText(["bench"]);
  expect(files).toEqual([]);

  await page.getByRole("region", { name: "3D view" }).getByRole("button", { name: "Add a shape" }).click();
  await page.getByRole("group", { name: "Add a shape" }).getByRole("button", { name: "Person" }).click();
  await expect(playground.script).toContainText("person_1 = person(at=(");
  await expect(playground.partNames).toHaveText(["bench", "person_1"]);
  await expect(playground.properties).toContainText("Closed");
  expect(new Set(files).size).toBe(2);
});

test("the line of a person can change, and a wrong word says the right ones", async ({ playground }) => {
  await playground.replaceScript('ana = person(pose="sit", smile=0.6)\n');
  await expect(playground.partNames).toHaveText(["ana"]);
  await playground.replaceScript('ana = person(pose="sitting")\n');
  await expect(playground.scriptError).toContainText("stand, sit, crouch");
});

test("a page that cannot get the body says so, and keeps the scene", async ({ playground, page }) => {
  await page.route(FILES, (route) => route.abort());
  await playground.replaceScript("floor = box(4, 4, 0.1)\n");
  await expect(playground.partNames).toHaveText(["floor"]);
  await playground.replaceScript("floor = box(4, 4, 0.1)\nana = person()\n");
  await expect(playground.scriptError).toContainText("did not arrive");
  await expect(playground.partNames).toHaveText(["floor"]);
});

test("a body that takes long to arrive does not count as a slow script", async ({ playground, page }) => {
  await page.clock.install();
  let arrives = () => {};
  const arrival = new Promise<void>((resolve) => (arrives = resolve));
  await page.route(FILES, async (route) => {
    await arrival;
    await route.continue();
  });
  const asked = page.waitForRequest(FILES);
  await playground.replaceScript("ana = person()\n");
  await page.clock.runFor(1000);
  await asked;
  await page.clock.fastForward(60_000);
  await expect(playground.stopCalculating).toBeVisible();
  await expect(playground.scriptError).toBeHidden();
  arrives();
  await expect(playground.partNames).toHaveText(["ana"]);
});

const isTop = (r: number, g: number, b: number) => r > 100 && g < r / 2.5 && b < r / 2.5;
/** Someone who goes from 0 to 3 in front of the camera, and then stands there. */
const walk = (wait: number, more = "") => `units("m")\nana = person(top=(0.9, 0, 0), moves=[("walk", (3, 0, 0)), ("stop", ${wait})])\n${more}`;

test("someone who walks is drawn on their way, and all of it fits in the view", async ({ playground, page }) => {
  await playground.replaceScript(walk(60));
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const time = page.getByRole("slider", { name: "Time" });
  await time.fill("0");
  await playground.fit("1");
  /** The middle of their chest, as a part of the width. */
  const chest = async () => {
    const picture = await Picture.take(page);
    const columns = picture.find(isTop).map(([column]) => column);
    expect(columns.length).toBeGreaterThan(200);
    return (Math.min(...columns) + Math.max(...columns)) / 2 / picture.width;
  };
  const start = await chest();
  expect(start).toBeLessThan(0.45);
  await time.fill("3");
  await expect.poll(chest).toBeGreaterThan(start + 0.02);
  const between = await chest();
  await time.fill("60");
  await expect.poll(chest).toBeGreaterThan(between + 0.02);
  const end = await chest();
  expect(end).toBeGreaterThan(0.55);
  expect(end).toBeLessThan(1);
  await time.fill("0");
  await expect.poll(async () => Math.abs((await chest()) - start)).toBeLessThan(0.01);
});

test("a video has each moment of someone who walks, whatever the view shows", async ({ playground, page }) => {
  test.setTimeout(180_000);
  await playground.replaceScript(walk(0.2, "camera(eye=(1.5, -12, 1), target=(1.5, 0, 1), fov=30)\n"));
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("slider", { name: "Time" }).fill("1");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await page.getByRole("menuitem", { name: "Video" }).click();
  const arrives = page.waitForEvent("download", { timeout: 170_000 });
  await page.getByRole("region", { name: "Video" }).getByRole("button", { name: "Make video" }).click();
  const footage = await Footage.open(await (await arrives).path());
  const frames = await footage.frames();
  const chest = (frame: Frame) => {
    const columns = frame.find(isTop).map(([column]) => column);
    return 1.5 + (((Math.min(...columns) + Math.max(...columns)) / 2 - frame.width / 2) * (24 * Math.tan(Math.PI / 12))) / frame.height;
  };
  expect(Math.abs(chest(frames[0]))).toBeLessThan(0.12);
  expect(Math.abs(chest(frames.at(-1)!) - 3)).toBeLessThan(0.12);
});
