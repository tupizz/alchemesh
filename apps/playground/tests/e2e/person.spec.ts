/** People in a scene: the page gets their body with the first one, and each is one line of the script. */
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
