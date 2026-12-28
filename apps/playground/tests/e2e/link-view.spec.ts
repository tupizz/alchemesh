/** A link shows the scene as it was on the screen of whoever copied it. */
import { Picture } from "./picture.ts";
import { expect, Playground, test } from "./playground.ts";

const TABLE = `units("mm")
top = box(60, 40, 3, at=(0, 0, 40)) | mat("oak", color=(0.6, 0.35, 0.15), roughness=0.6)
leg = cyl(3, 39)
vase = sphere(6, at=(0, 0, 60)) | mat("red", color=(0.8, 0.05, 0.05), roughness=0.5)
`;

test("whoever opens a link looks from the same place, with the same part hidden", async ({ playground, page, browser }) => {
  await playground.replaceScript(TABLE);
  await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
  await playground.cameraStops();
  const start = await Picture.take(page);
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -200);
  await page.getByRole("button", { name: "Hide leg" }).click();
  await playground.cameraStops();
  const seen = await Picture.take(page);
  await page.getByRole("button", { name: "Copy link" }).first().click();
  await expect(page).toHaveURL(/#s=.+&view=/);

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const guest = new Playground(await context.newPage());
  await guest.page.goto(page.url());
  await expect(guest.partNames).toHaveText(["leg", "top", "vase"]);
  await expect(guest.page.getByRole("button", { name: "Show leg" })).toBeVisible();
  await guest.cameraStops();
  const theirs = await Picture.take(guest.page);

  expect(seen.apart(start, 8)).toBeGreaterThan(40);
  expect(theirs.apart(seen, 8)).toBeLessThan(4);
  await guest.page.getByRole("button", { name: "Show leg" }).click();
  await expect(guest.page.getByRole("button", { name: "Hide leg" })).toBeVisible();
  await guest.page.reload();
  await expect(guest.page.getByRole("button", { name: "Show leg" })).toBeVisible();
  await context.close();
});

for (const [name, key] of [["above", "7"], ["below", "Control+7"]]) {
  test(`a link from straight ${name} opens there`, async ({ playground, page, browser }) => {
    await playground.work(TABLE, "vase");
    // What is chosen is not a part of the link.
    await page.keyboard.press("Escape");
    await playground.cameraStops();
    const start = await Picture.take(page);
    await page.keyboard.press(key);
    await playground.cameraStops();
    const seen = await Picture.take(page);
    await page.getByRole("button", { name: "Copy link" }).first().click();
    await expect(page).toHaveURL(/#s=.+&view=/);

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guest = new Playground(await context.newPage());
    await guest.page.goto(page.url());
    await expect(guest.partNames).toHaveText(["leg", "top", "vase"]);
    await guest.cameraStops();
    const theirs = await Picture.take(guest.page);

    expect(seen.apart(start, 8)).toBeGreaterThan(40);
    // Seen flat, an outline can lie on the border between two steps of how solid a point is, and the link rounds the camera.
    expect(theirs.moved(seen, 8)).toBeLessThan(4);
    await context.close();
  });
}
