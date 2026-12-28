/** A click inside the selected part chooses one of its faces, and the numbers are those of the step that made it. */
import type { Page } from "@playwright/test";
import { arm, FORE_BEFORE, Front } from "./arm.ts";
import { expect, type Playground, test } from "./playground.ts";

const PLATE = `units("mm")
r = 6
plate = box(60, 40, 10)
  | cut(cyl(8, 20, z0=3) | move(20, 0, 0))
  | cut(cyl(r, 20, z0=3) | move(-20, 0, 0))
  | cut(cyl(2, 20, z0=3), at=[(x, y, 0) for x in [-26, 26] for y in [-16, 16]])
pin = cyl(r, 20) | move(0, 40, 0)
`;

/** Where a place of the plate is on the screen, seen from the top. The scene goes from -20 to 46 along y. */
async function from(playground: Playground): Promise<(x: number, y: number) => [number, number]> {
  const middle = await playground.middle();
  const { width } = (await playground.page.locator("canvas").boundingBox())!;
  const scale = (width * 0.896) / 60;
  return (x, y) => [middle.x + x * scale, middle.y + (13 - y) * scale];
}
const step = (playground: Playground) => playground.properties.getByRole("heading");
const number = (playground: Playground, name: string) => playground.properties.getByLabel(name, { exact: true });
/** The words of the 3D view while the hand moves something. */
const gesture = (page: Page) => page.getByRole("region", { name: "3D view" }).locator("p[role=status]");

async function open(playground: Playground) {
  await playground.work(PLATE, "plate");
  await playground.fit("7");
  return from(playground);
}

test("a hole gets another radius, and nothing else changes: undo, redo and a reload have it too", async ({ playground, page }) => {
  const at = await open(playground);
  await expect(number(playground, "cyl radius")).toHaveCount(0);
  await page.mouse.click(...at(20, 0));
  await expect(step(playground)).toHaveText("plate cut");
  await expect(number(playground, "cyl radius")).toHaveValue("8");
  await number(playground, "cyl radius").fill("9.5");
  await page.keyboard.press("Enter");

  const changed = PLATE.replace("cyl(8,", "cyl(9.5,");
  const text = async () => (await playground.script.locator(".cm-line").allTextContents()).join("\n");
  const wanted = (script: string) => expect.poll(text).toBe(script);
  await wanted(changed);
  // The face is still the one that the numbers are about.
  await expect(step(playground)).toHaveText("plate cut");
  await expect(playground.properties).toContainText("Closed");
  await page.keyboard.press("ControlOrMeta+Z");
  await wanted(PLATE);
  await expect(number(playground, "cyl radius")).toHaveValue("8");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await wanted(changed);
  await expect(number(playground, "cyl radius")).toHaveValue("9.5");
  await page.reload();
  await playground.parts.first().waitFor();
  await wanted(changed);
});

test("a number that shapes other things too says so before anybody changes it", async ({ playground, page }) => {
  const at = await open(playground);
  await page.mouse.click(...at(-20, 0));
  const radius = number(playground, "cyl r");
  await expect(radius).toHaveValue("6");
  await expect(radius).toHaveAccessibleDescription("with pin");
  // One step made the four small holes.
  await page.mouse.click(...at(26, 16));
  await expect(step(playground)).toHaveText("plate cut in 4 places");
  await page.mouse.click(...at(20, 0));
  await expect(step(playground)).toHaveText("plate cut");
  await expect(number(playground, "cyl radius")).toHaveAccessibleDescription("");
});

test("the camera and the handles work as before on the part with the chosen face", async ({ playground, page }) => {
  const at = await open(playground);
  // A drag that starts on another part turns the camera and chooses nothing.
  await page.mouse.move(...at(0, 40));
  await page.mouse.down();
  await page.mouse.move(at(0, 40)[0] + 60, at(0, 40)[1] + 10, { steps: 4 });
  await page.mouse.up();
  await expect(step(playground)).toHaveText("plate");
  await playground.fit("7");

  await page.mouse.click(...at(20, 0));
  await expect(step(playground)).toHaveText("plate cut");
  await page.keyboard.press("g");
  await page.keyboard.press("y");
  await page.keyboard.press("5");
  await expect(gesture(page)).toContainText("5");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("move(0, 5, 0)");
  await expect(step(playground)).toHaveText("plate cut");
  await expect(number(playground, "move x")).toHaveValue("20");
  // A turn leaves the same hole chosen, wherever it is now.
  await page.keyboard.press("r");
  await page.keyboard.press("z");
  await page.keyboard.press("9");
  await page.keyboard.press("0");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("rot(0, 0, 90)");
  await expect(step(playground)).toHaveText(/^plate( cut)?$/);
});

test("the keyboard alone goes to a hole, changes it and comes back", async ({ playground, page }) => {
  await open(playground);
  // The hole of 8 is one of the faces.
  await expect(async () => {
    await page.keyboard.press("f");
    await expect(number(playground, "cyl radius")).toHaveValue("8", { timeout: 700 });
  }).toPass({ intervals: [0] });
  const radius = number(playground, "cyl radius");
  await expect(async () => {
    await page.keyboard.press("Tab");
    await expect(radius).toBeFocused({ timeout: 50 });
  }).toPass({ intervals: [0] });
  await page.keyboard.press("ArrowUp");
  await expect(playground.script).toContainText("cyl(9, 20, z0=3)");
  await page.keyboard.press("Escape");
  await expect(radius).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(step(playground)).toHaveText("plate");
  await expect(number(playground, "box width")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(playground.properties).toHaveCount(0);
});

test("the target of a hand lies over its part, and a click or a drag on it chooses no face", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm());
  await playground.parts.filter({ hasText: "fore" }).getByRole("button").first().click();
  await expect(step(playground)).toHaveText("fore");
  await front.handleIsAt([3, 6]);
  await front.point([3, 6]);
  await page.mouse.down();
  await page.mouse.up();
  await expect(step(playground)).toHaveText("fore");
  await page.mouse.down();
  await front.point([5, 10]);
  await page.mouse.up();
  await expect(playground.script).toContainText(/reach\("elbow", \((4\.9|5)\d*, 0, (9\.9|10)\d*\)/);
  await front.handleIsAt([5, 10]);
  await expect(step(playground)).toHaveText("fore");
});

test("a face of a part that a reach moved has the numbers of the step that made it", async ({ playground, page }) => {
  const front = await Front.open(playground, page, arm());
  await playground.parts.filter({ hasText: "fore" }).getByRole("button").first().click();
  await expect(step(playground)).toHaveText("fore");
  await front.point(FORE_BEFORE);
  await page.mouse.down();
  await page.mouse.up();
  await expect(step(playground)).toHaveText("fore box");
  await number(playground, "box width").fill("0.8");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("fore = box(0.8, 0.5, 4");
  await expect(step(playground)).toHaveText("fore box");
});

test("when the step that made the face is gone, the numbers are those of the whole part again", async ({ playground, page }) => {
  const without = PLATE.replace("\n  | cut(cyl(8, 20, z0=3) | move(20, 0, 0))", "");
  await playground.work(without, "plate");
  const line = playground.script.locator(".cm-line", { hasText: "box(60, 40, 10)" });
  await line.click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(" | cut(cyl(8, 20, z0=3) | move(20, 0, 0))");
  await expect(playground.properties).toContainText("23,");
  await page.mouse.move(...(await from(playground))(0, 0));
  await page.getByRole("region", { name: "3D view" }).focus();
  await playground.fit("7");
  const at = await from(playground);
  await page.mouse.click(...at(20, 0));
  await expect(step(playground)).toHaveText("plate cut");
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(step(playground)).toHaveText("plate");
  await expect(number(playground, "box width")).toHaveValue("60");
});

test.describe("with a finger", () => {
  test.use({ hasTouch: true });
  test("a tap inside the selected part chooses the face, and a tap on another part chooses that", async ({ playground, page }) => {
    const at = await open(playground);
    await page.touchscreen.tap(...at(20, 0));
    await expect(number(playground, "cyl radius")).toHaveValue("8");
    await page.touchscreen.tap(...at(0, 40));
    await expect(step(playground)).toHaveText("pin");
    await page.touchscreen.tap(...at(20, 0));
    await expect(step(playground)).toHaveText("plate");
  });
});
