/** One side of a part goes out or in, by its arrow or by a number, and the rest stays. */
import { type Page } from "@playwright/test";
import { hold, isHeld, letGo, passOne, withGate } from "./held-engine.ts";
import { expect, type Playground, test } from "./playground.ts";
import { isReadable } from "./readable.ts";

const CASE = `units("mm")
case = box(60, 40, 10, z0=0) | cut(cyl(5, 60)) | color(0.86, 0.45, 0.2) | color(1, 1, 1, faces="max_z")
`;
const text = async (playground: Playground) => (await playground.script.locator(".cm-line").allTextContents()).join("\n");
const wanted = (playground: Playground, script: string) => expect.poll(() => text(playground)).toBe(script);
const field = (playground: Playground) => playground.properties.getByLabel("Pull", { exact: true });
const arrow = (page: Page) => page.locator(".side-arrow");

/** The case from its front, a little from above, with its upper side chosen. */
async function open(playground: Playground, script = CASE, part = "case"): Promise<void> {
  await playground.work(script, part);
  await playground.fit("7");
  const { x, y } = await playground.middle();
  await playground.page.mouse.click(x + 70, y + 45);
  await expect(field(playground)).toBeVisible();
  await playground.fit("1");
}

async function take(page: Page): Promise<{ x: number; y: number }> {
  const { x, y, width, height } = (await arrow(page).boundingBox())!;
  const at = { x: x + width / 2, y: y + height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  return at;
}

test("the arrow of a side takes only that side out, with the number beside the hand, and one undo takes all of it back", async ({ playground, page }) => {
  await open(playground);
  const { x, y } = await take(page);
  await page.mouse.move(x + 30, y - 90, { steps: 12 });
  const words = page.locator(".pulled");
  await expect(words).toHaveText(/^\d+(\.\d+)? mm$/);
  const by = Number.parseFloat((await words.textContent())!);
  expect(by).toBeGreaterThan(1);
  await page.mouse.up();
  const pulled = CASE.replace("40, 10", `40, ${Number((10 + by).toPrecision(6))}`);
  await wanted(playground, pulled);
  await expect(playground.properties).toContainText(`60 × 40 × ${Number((10 + by).toPrecision(4))} mm`);
  // The side is still the chosen one, and ready for the next pull.
  await expect(arrow(page)).toBeVisible();
  await expect(field(playground)).toHaveValue("0");

  await page.keyboard.press("ControlOrMeta+z");
  await wanted(playground, CASE);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await wanted(playground, pulled);
  await page.reload();
  await expect(playground.parts.getByRole("button", { name: "case", exact: true })).toBeVisible();
  await expect.poll(() => text(playground)).toBe(pulled);
});

test("while a side goes out the panel has its numbers, and it is still chosen after the shape moved along", async ({ playground, page }) => {
  await playground.work('units("mm")\ncase = box(60, 40, 10)\n', "case");
  await playground.fit("7");
  const { x, y } = await playground.middle();
  await page.mouse.click(x + 70, y + 45);
  await expect(field(playground)).toBeVisible();
  await playground.fit("1");
  const from = await take(page);
  // The hand goes away from the line of the arrow, and the words stay with the arrow.
  await page.mouse.move(from.x + 80, from.y - 60, { steps: 8 });
  const by = Number.parseFloat((await page.locator(".pulled").textContent())!);
  await expect(field(playground)).toHaveValue(String(by));
  await expect(playground.properties.getByLabel("box height")).toHaveValue(String(Number((10 + by).toPrecision(6))));
  await playground.cameraStops();
  const [words, held] = [(await page.locator(".pulled").boundingBox())!, (await arrow(page).boundingBox())!];
  expect(Math.abs(words.x + words.width / 2 - held.x - held.width / 2)).toBeLessThan(3);
  expect(words.y + words.height).toBeLessThanOrEqual(held.y + held.height / 2 - 10);
  await page.mouse.up();
  await expect(playground.script).toContainText("at=(0, 0, ");
  await playground.cameraStops();
  await expect(field(playground)).toHaveValue("0");
  await expect(arrow(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(playground.script).not.toContainText("at=");
  await expect(field(playground)).toHaveValue("0");
  await expect(arrow(page)).toBeVisible();
});

test("Escape puts the side back while the hand still has it", async ({ playground, page }) => {
  await open(playground);
  const { x, y } = await take(page);
  await page.mouse.move(x, y - 60, { steps: 6 });
  await expect.poll(() => text(playground)).not.toBe(CASE);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await wanted(playground, CASE);
  await expect(page.locator(".pulled")).toBeHidden();
});

test("a hand that goes too far leaves the side at the last place, and the number says where that is", async ({ playground, page }) => {
  await open(playground);
  const { x, y } = await take(page);
  await page.mouse.move(x, y + 250, { steps: 10 });
  await expect(page.locator(".pulled")).toHaveText(/^-9(\.\d+)? mm$/);
  const by = Number.parseFloat((await page.locator(".pulled").textContent())!);
  await page.mouse.up();
  await wanted(playground, CASE.replace("40, 10", `40, ${Number((10 + by).toPrecision(6))}`));
});

test("a heavy part goes after the hand, one place at a time, and does not wait until the hand is still", async ({ playground, page }) => {
  await withGate(page);
  await playground.open();
  await open(playground);
  const { x, y } = await take(page);
  await hold(page, "pull");
  await page.mouse.move(x, y - 30);
  await isHeld(page);
  await page.mouse.move(x, y - 90);
  // The engine has the first place only now, and the hand is further.
  await passOne(page);
  await isHeld(page);
  await expect.poll(() => text(playground)).not.toBe(CASE);
  const first = await text(playground);
  await letGo(page);
  await expect.poll(() => text(playground)).not.toBe(first);
  const by = Number.parseFloat((await page.locator(".pulled").textContent())!);
  await expect(field(playground)).toHaveValue(String(by));
  await page.mouse.up();
  await wanted(playground, CASE.replace("40, 10", `40, ${Number((10 + by).toPrecision(6))}`));
});

test("a heavy part follows a hand on its width too", async ({ playground, page }) => {
  await withGate(page);
  await playground.open();
  await playground.work(CASE, "case");
  const width = playground.properties.getByLabel("Width", { exact: true });
  await expect(width).toBeEnabled();
  const box = (await width.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await hold(page, "resize");
  await page.mouse.move(x + 12, y, { steps: 3 });
  await isHeld(page);
  await page.mouse.move(x + 60, y, { steps: 3 });
  await passOne(page);
  await isHeld(page);
  await expect.poll(() => text(playground)).not.toBe(CASE);
  const first = await text(playground);
  await letGo(page);
  await expect.poll(() => text(playground)).not.toBe(first);
  await page.mouse.up();
  await expect(playground.properties).toContainText(`${await width.inputValue()} × 40 × 10 mm`);
});

test("a quick hand that lets go too far leaves the side at the last place too", async ({ playground, page }) => {
  await open(playground);
  const { x, y } = await take(page);
  await page.mouse.move(x, y + 250);
  await page.mouse.up();
  await expect.poll(() => text(playground)).toMatch(/box\(60, 40, 0\.\d+, z0=0\)/);
  await expect(playground.properties.getByRole("alert")).toBeHidden();
});

test("a number pulls the side, and one that is too far says so and changes nothing", async ({ playground, page }) => {
  await open(playground);
  await field(playground).fill("5");
  await page.keyboard.press("Enter");
  const high = CASE.replace("40, 10", "40, 15");
  await wanted(playground, high);
  await expect(field(playground)).toHaveValue("0");
  await field(playground).fill("-40");
  await page.keyboard.press("Enter");
  await expect(playground.properties.getByRole("alert")).toHaveText(/The side cannot go there\. It can go in by up to 14\.\d+ mm\./);
  expect(await text(playground)).toBe(high);
  await isReadable(playground.properties.getByRole("alert"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Parts" }).click();
  await isReadable(playground.properties.getByRole("alert"));
  await page.setViewportSize({ width: 1280, height: 800 });
  await field(playground).fill("-5");
  await page.keyboard.press("Enter");
  await wanted(playground, CASE);
  await expect(playground.properties.getByRole("alert")).toBeHidden();
});

/** A drawing with a hole and round edges: no number of it is the place of its right side. */
const PLATE = `units("mm")
plate = extrude2d([(-30, -20), (30, -20), (30, 20), (-30, 20)], 0, 10)
  | cut(cyl(5, 60))
  | bevel(vertical, 6, segs=8)
  | color(0.86, 0.45, 0.2)
`;

test("a side that no number takes out goes by a step of its own, which the next pull changes, and the hole and the rounds stay", async ({ playground, page }) => {
  await playground.work(PLATE, "plate");
  await playground.fit("3");
  const { x, y, height } = await playground.middle();
  // Beside the handles, which stand in the middle.
  await page.mouse.click(x + height * 0.24, y);
  await expect(field(playground)).toBeVisible();
  await field(playground).fill("12");
  await page.keyboard.press("Enter");
  const step = (by: number) => PLATE.replace("segs=8)", `segs=8)\n  | pull(right, ${by}, from=10)`);
  await wanted(playground, step(12));
  await expect(playground.properties).toContainText("72 × 40 × 10 mm");
  await expect(field(playground)).toHaveValue("0");

  await playground.fit("1");
  // Room for the arrow beside the part.
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 100);
  await playground.cameraStops();
  await take(page).then(({ x, y }) => page.mouse.move(x - 40, y, { steps: 10 }));
  const words = page.locator(".pulled");
  await expect(words).toHaveText(/^-[1-9]\d*(\.\d+)? mm$/);
  const by = Number.parseFloat((await words.textContent())!);
  await page.mouse.up();
  await wanted(playground, step(Number((12 + by).toPrecision(6))));
  await page.keyboard.press("ControlOrMeta+z");
  await wanted(playground, step(12));

  // The straight part between the hole and the rounds is 19 mm long, and 12 more by now.
  await expect(field(playground)).toHaveValue("0");
  await field(playground).fill("-40");
  await page.keyboard.press("Enter");
  await expect(playground.properties.getByRole("alert")).toHaveText(/The side cannot go there\. It can go in by up to 30\.\d+ mm\./);
  expect(await text(playground)).toBe(step(12));
});

for (const [by, name, after] of [[5, "goes on from where it is now", 17], [-40, "says how far it can go", null]] as const)
  test(`a side that is pulled right after an undo, before its scene is there, ${name}`, async ({ playground, page }) => {
    const step = (by: number) => PLATE.replace("segs=8)", `segs=8)\n  | pull(right, ${by}, from=10)`);
    await withGate(page);
    await playground.open();
    await playground.work(step(12), "plate");
    await playground.fit("3");
    const { x, y, height } = await playground.middle();
    await page.mouse.click(x + height * 0.24, y);
    // Further in than the rounds are wide, so the old place of the side is not on the plate of before.
    await field(playground).fill("-7");
    await page.keyboard.press("Enter");
    await wanted(playground, step(5));
    await expect(playground.properties).toContainText("65 × 40 × 10 mm");
    await expect(field(playground)).toBeEnabled();

    await hold(page, "run");
    await page.keyboard.press("ControlOrMeta+z");
    await wanted(playground, step(12));
    await field(playground).fill(String(by));
    await page.keyboard.press("Enter");
    await isHeld(page);
    await letGo(page);
    const alert = playground.properties.getByRole("alert");
    if (after === null) await expect(alert).toHaveText(/^The side cannot go there\. It can go in by up to 30\.\d+ mm\.$/);
    await wanted(playground, step(after ?? 12));
    if (after !== null) await expect(alert).toBeHidden();
  });

test("a side that no number takes out alone has no arrow and no field", async ({ playground, page }) => {
  await playground.work('units("mm")\nball = sphere(20)\n', "ball");
  const { x, y } = await playground.middle();
  await page.mouse.click(x + 60, y + 60);
  await expect(playground.properties.getByLabel("Color", { exact: true })).toBeVisible();
  await expect(playground.properties.getByLabel("sphere radius")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(field(playground)).toHaveCount(0);
  await expect(arrow(page)).toBeHidden();
});

for (const [name, width, height] of [["on a wide screen", 1280, 800], ["on a phone", 390, 844]] as const)
  test(`the arrow of a side stays in the view when the part fills it, and a hand can take it: ${name}`, async ({ playground, page }) => {
    await playground.work('units("mm")\nplate = box(60, 40, 10, z0=0)\n', "plate");
    await playground.fit("3");
    const middle = await playground.middle();
    await page.mouse.click(middle.x + middle.height * 0.24, middle.y);
    await expect(field(playground)).toBeVisible();
    await playground.fit("1");
    await page.setViewportSize({ width, height });
    await playground.cameraStops();
    await page.keyboard.press("Home");
    await playground.cameraStops();
    const [held, view] = [(await arrow(page).boundingBox())!, (await page.locator("canvas").boundingBox())!];
    expect(held.x).toBeGreaterThanOrEqual(view.x);
    expect(held.x + held.width).toBeLessThanOrEqual(view.x + view.width);
    const { x, y } = await take(page);
    await page.mouse.move(x - 30, y, { steps: 6 });
    await expect(page.locator(".pulled")).toHaveText(/^-[1-9]\d*(\.\d+)? mm$/);
    // The arrow goes as far as the hand did.
    const now = (await arrow(page).boundingBox())!;
    expect(Math.abs(now.x + now.width / 2 - (x - 30))).toBeLessThan(3);
    await page.mouse.up();
    // On a phone the numbers are behind a tab.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(playground.properties).toContainText(/[45]\d(\.\d+)? × 40 × 10 mm/);
  });

test("on a phone a finger has room for the arrow", async ({ playground, page }) => {
  await open(playground);
  await page.setViewportSize({ width: 390, height: 844 });
  await playground.cameraStops();
  await expect(arrow(page)).toBeVisible();
  const { width, height } = (await arrow(page).boundingBox())!;
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(43);
});
