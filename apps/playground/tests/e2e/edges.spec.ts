/** A click near an edge of the selected part chooses it, and Round and Chamfer change that edge and no other. */
import { expect, type Playground, test } from "./playground.ts";

const PLATE = `units("mm")
plate = box(60, 40, 10)
  | cut(cyl(8, 20) | move(15, 0, 0))
  | cut(cyl(3, 20), at=[(-20, -10, 0), (-20, 10, 0)])
`;
const heading = (playground: Playground) => playground.properties.getByRole("heading");
const number = (playground: Playground, name: string) => playground.properties.getByLabel(name, { exact: true });
const text = async (playground: Playground) => (await playground.script.locator(".cm-line").allTextContents()).join("\n");

/** Where a place of the top of the plate is on the screen, seen from the top. */
async function open(playground: Playground): Promise<(x: number, y: number) => [number, number]> {
  await playground.work(PLATE, "plate");
  await playground.fit("7");
  const middle = await playground.middle();
  const { width } = (await playground.page.locator("canvas").boundingBox())!;
  const scale = (width * 0.896) / 60;
  return (x, y) => [middle.x + x * scale, middle.y - y * scale];
}

test("one rim gets a chamfer, and then another width: undo, redo and a reload have it too", async ({ playground, page }) => {
  const at = await open(playground);
  await page.mouse.click(...at(15, 8.3));
  await expect(heading(playground)).toHaveText("plate cut edge");
  // The hole gets another radius first, and the rim is still the one that is chosen.
  await number(playground, "cyl radius").fill("9");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(playground)).toBe(PLATE.replace("cyl(8", "cyl(9"));
  await expect(number(playground, "cyl radius")).toHaveValue("9");
  await expect(heading(playground)).toHaveText("plate cut edge");
  await number(playground, "Chamfer").fill("1");
  await page.keyboard.press("Enter");
  const chamfer = PLATE.replace("cyl(8", "cyl(9").replace("move(15, 0, 0))", "move(15, 0, 0))\n  | bevel(seam(top), 1)");
  await expect.poll(() => text(playground)).toBe(chamfer);
  await expect(playground.properties).toContainText("Closed");
  // Its numbers are now those of the new step.
  await expect(heading(playground)).toHaveText("plate bevel");
  await number(playground, "bevel width").fill("1.5");
  await page.keyboard.press("Enter");
  const wider = chamfer.replace("top), 1)", "top), 1.5)");
  await expect.poll(() => text(playground)).toBe(wider);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(() => text(playground)).toBe(chamfer);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(() => text(playground)).toBe(PLATE.replace("cyl(8", "cyl(9"));
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect.poll(() => text(playground)).toBe(chamfer);
  await page.reload();
  await playground.parts.first().waitFor();
  await expect.poll(() => text(playground)).toBe(chamfer);
});

test("the front edge of the top is rounded alone, right after the step that made it", async ({ playground, page }) => {
  const at = await open(playground);
  await page.mouse.click(...at(0, -19.8));
  await expect(heading(playground)).toHaveText("plate box edge");
  await number(playground, "Round").fill("2");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(playground)).toBe(PLATE.replace("10)\n", "10)\n  | bevel(between(front, top), 2, segs=8)\n"));
  await expect(heading(playground)).toHaveText("plate bevel");
});

test("an edge that the script cannot name alone says why", async ({ playground, page }) => {
  const at = await open(playground);
  await page.mouse.click(...at(-20, 13.2));
  await expect(heading(playground)).toHaveText("plate cut edge");
  await expect(number(playground, "Round")).toBeDisabled();
  await expect(number(playground, "Chamfer")).toBeDisabled();
  await expect(playground.properties).toContainText("seam(top) takes other edges too");
  await expect(number(playground, "Chamfer")).toHaveAccessibleDescription(/takes other edges too/);
});

test("the keyboard alone goes to an edge and rounds it", async ({ playground, page }) => {
  await open(playground);
  await page.keyboard.press("e");
  await expect(heading(playground)).toHaveText("plate box edge");
  await number(playground, "Round").focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(playground)).toContain("segs=8)");
  await page.keyboard.press("Escape");
});

test("a round edge is an edge too: the keyboard finds it, and it gets another width alone", async ({ playground, page }) => {
  const script = `units("mm")
slab = box(60, 40, 10) | bevel(all, 2, segs=3)
`;
  await playground.work(script, "slab");
  // It has twelve edges. Each one has a name, and the one after the last is the first again.
  const seen = new Set<string>();
  for (let i = 0; i < 13; i++) {
    await page.keyboard.press("e");
    await expect(number(playground, "Round")).toHaveValue("2");
    await expect(number(playground, "Round")).toBeEnabled();
    await number(playground, "Round").fill("1.5");
    await page.keyboard.press("Enter");
    await expect.poll(() => text(playground)).toContain(", 1.5, segs=8)");
    seen.add((await text(playground)).match(/between\(.*?\)/)![0]);
    await expect(playground.properties).toContainText("Closed");
    // The step of this edge alone has its width.
    await expect(number(playground, "bevel width")).toHaveValue("1.5");
    await expect(number(playground, "Round")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Z");
    await expect.poll(() => text(playground)).toBe(script);
    await expect(page.getByRole("region", { name: "3D view" })).toContainText("156 triangles");
    await expect(number(playground, "Round")).toHaveValue("2");
  }
  expect(seen.size).toBe(12);
});

test("a width that does not fit changes nothing, and one click takes the one that does", async ({ playground, page }) => {
  const at = await open(playground);
  await page.mouse.click(...at(0, -19.8));
  await number(playground, "Round").fill("30");
  await page.keyboard.press("Enter");
  await expect(playground.properties.getByRole("alert")).toContainText("30 does not fit here");
  await expect(number(playground, "Round")).toHaveValue("0");
  await expect(number(playground, "Round")).toHaveAccessibleDescription(/30 does not fit here/);
  expect(await text(playground)).toBe(PLATE);
  await playground.properties.getByRole("button", { name: /^Use / }).click();
  await expect.poll(() => text(playground)).toMatch(/bevel\(between\(front, top\), [\d.]+, segs=8\)/);
  const first = await text(playground);
  await expect(playground.properties.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Script" })).not.toContainText("clamped");
  await expect(playground.properties).toContainText("Closed");
  // The step has its own width now, and a wrong one is answered the same way.
  await number(playground, "bevel width").fill("40");
  await page.keyboard.press("Enter");
  await expect(playground.properties.getByRole("alert")).toContainText("40 does not fit here");
  // It has the width that fits already, so there is none to offer, and the round is still the one that is chosen.
  await expect(playground.properties.getByRole("button", { name: /^Use / })).toHaveCount(0);
  await expect(heading(playground)).toHaveText("plate bevel");
  await expect(number(playground, "bevel width")).toHaveValue("8.5");
  expect(await text(playground)).toBe(first);
  await number(playground, "bevel width").fill("2");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(playground)).toContain("bevel(between(front, top), 2, segs=8)");
  await expect(playground.properties.getByRole("alert")).toHaveCount(0);
  // The refused widths are not in the history.
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(() => text(playground)).toBe(first);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect.poll(() => text(playground)).toBe(PLATE);
});

test("a round edge keeps its width when the next one does not fit", async ({ playground, page }) => {
  const script = `units("mm")
slab = box(60, 40, 10) | bevel(all, 2, segs=3)
`;
  await playground.work(script, "slab");
  await page.keyboard.press("e");
  await number(playground, "Round").fill("30");
  await page.keyboard.press("Enter");
  await expect(playground.properties.getByRole("alert")).toContainText("30 does not fit here");
  await expect(number(playground, "Round")).toHaveValue("2");
  expect(await text(playground)).toBe(script);
  await playground.properties.getByRole("button", { name: /^Use / }).click();
  await expect.poll(() => text(playground)).toMatch(/bevel\(between\(.*\), [\d.]+, segs=8\)/);
  await expect(playground.properties).toContainText("Closed");
});

test("a width that the engine cannot close offers one near it", async ({ playground, page }) => {
  const script = `units("mm")
block = extrude2d([(-40,-30), (29.97,-30), (40,30), (-40,30)], 0, 50.22) | bevel(all, 2.864, segs=6)
`;
  await playground.work(script, "block");
  await playground.fit("7");
  const middle = await playground.middle();
  const { width } = (await page.locator("canvas").boundingBox())!;
  await page.mouse.click(middle.x, middle.y - 29 * ((width * 0.896) / 80));
  await number(playground, "Chamfer").fill("2.858");
  await page.keyboard.press("Enter");
  await expect(playground.properties.getByRole("alert")).toContainText("2.858 leaves a gap here");
  expect(await text(playground)).toBe(script);
  await playground.properties.getByRole("button", { name: /^Use / }).click();
  await expect.poll(() => text(playground)).toMatch(/bevel\(between\(back, top\), [\d.]+\)/);
  await expect(playground.properties).toContainText("Closed");
});
