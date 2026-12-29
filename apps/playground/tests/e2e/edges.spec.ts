/** A click near an edge of the selected part chooses it, and Round and Chamfer change that edge and no other. */
import { expect, Playground, test } from "./playground.ts";
import { isReadable } from "./readable.ts";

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
  await expect(playground.properties).toContainText("Other edges would change too. Ask in the chat to change only this edge");
  await expect(number(playground, "Chamfer")).toHaveAccessibleDescription(/Other edges would change too/);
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
  // It has twelve edges, so the 13th is the first again. A shorter way around would come back at the fifth or the seventh.
  const names = new Map<number, string>();
  for (let edge = 1; edge <= 13; edge++) {
    await page.keyboard.press("e");
    await expect(number(playground, "Round")).toHaveValue("2");
    await expect(number(playground, "Round")).toBeEnabled();
    // Without a graphics card a new width takes seconds, so these four stand for all.
    if (![1, 5, 7, 13].includes(edge)) continue;
    await number(playground, "Round").fill("1.5");
    await page.keyboard.press("Enter");
    await expect.poll(() => text(playground)).toContain(", 1.5, segs=8)");
    names.set(edge, (await text(playground)).match(/between\(.*?\)/)![0]);
    await expect(playground.properties).toContainText("Closed");
    // The step of this edge alone has its width.
    await expect(number(playground, "bevel width")).toHaveValue("1.5");
    await expect(number(playground, "Round")).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Z");
    await expect.poll(() => text(playground)).toBe(script);
    await expect(page.getByRole("region", { name: "3D view" })).toContainText("156 triangles");
    await expect(number(playground, "Round")).toHaveValue("2");
  }
  expect(names.get(13)).toBe(names.get(1));
  expect(names.get(5)).not.toBe(names.get(1));
  expect(names.get(7)).not.toBe(names.get(1));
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
  await isReadable(playground.properties.getByRole("alert"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Parts" }).click();
  await isReadable(playground.properties.getByRole("alert"));
  await page.setViewportSize({ width: 1280, height: 800 });
  await playground.properties.getByRole("button", { name: /^Use / }).click();
  await expect.poll(() => text(playground)).toMatch(/bevel\(between\(front, top\), [\d.]+, segs=8\)/);
  const first = await text(playground);
  await expect(playground.properties.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Script", exact: true })).not.toContainText("clamped");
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

test("a round that leaves little of the side beside it is still the one that is chosen", async ({ playground, page }) => {
  await playground.work(`units("mm")\nblock = box(60, 40, 10)\n`, "block");
  await playground.fit("7");
  const { x, y } = await playground.middle();
  const { width } = (await page.locator("canvas").boundingBox())!;
  await page.mouse.click(x, y + 19.8 * ((width * 0.896) / 60));
  await number(playground, "Round").fill("8");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(playground)).toContain("bevel(between(front, top), 8, segs=8)");
  await expect(heading(playground)).toHaveText("block bevel");
  await number(playground, "bevel width").fill("7");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(playground)).toContain("bevel(between(front, top), 7, segs=8)");
  await expect(heading(playground)).toHaveText("block bevel");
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

test("another part that has no room for the same width does not refuse it here", async ({ playground, page }) => {
  // The sheet comes after the plate, so the new step also moves the line that its warning names.
  const sheet = "sheet = box(60, 40, 2) | bevel(between(front, top), 3) | move(0, 0, -20)\n";
  await playground.work(PLATE + sheet, "plate");
  await expect(page.locator(".code .message")).toContainText("width=3 clamped");
  await playground.fit("7");
  const { x, y } = await playground.middle();
  const { width } = (await page.locator("canvas").boundingBox())!;
  await page.mouse.click(x, y + 19.8 * ((width * 0.896) / 60));
  await expect(heading(playground)).toHaveText("plate box edge");
  await number(playground, "Round").fill("3");
  await page.keyboard.press("Enter");
  await expect(heading(playground)).toHaveText("plate bevel");
  await page.waitForTimeout(500);
  expect(await text(playground)).toBe(PLATE.replace("10)\n", "10)\n  | bevel(between(front, top), 3, segs=8)\n") + sheet);
  await expect(playground.properties.getByRole("alert")).toHaveCount(0);
  // A width that this edge has no room for gets the advice of this edge, and not of the sheet.
  await number(playground, "bevel width").fill("30");
  await page.keyboard.press("Enter");
  await expect(playground.properties.getByRole("alert")).toContainText("30 does not fit here");
  await expect(playground.properties.getByRole("button", { name: "Use 8.5" })).toBeVisible();
});

test("another step of the part that has no room for the same width does not refuse it here", async ({ playground, page }) => {
  const script = `units("mm")
block = box(60, 40, 10) | bevel(between(front, right), 5) | bevel(between(left, top), 9)
`;
  await playground.work(script, "block");
  await expect(page.locator(".code .message")).toContainText("width=9 clamped");
  const first = number(playground, "bevel width").first();
  await first.fill("9");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  expect(await text(playground)).toBe(script.replace("right), 5)", "right), 9)"));
  await expect(playground.properties.getByRole("alert")).toHaveCount(0);
  await expect(first).toHaveValue("9");
});

test("what a friend writes while a width is refused stays, and then the width stays too", async ({ playground, page, browser }) => {
  // The answer about the width waits until the friend has written. The engine and the shared scene are the real ones.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    const held: (() => void)[] = [];
    let isHeld = true;
    Worker.prototype.postMessage = function (this: Worker, message: { request?: { kind: string } }, ...rest: unknown[]) {
      const go = () => (send as (...all: unknown[]) => void).call(this, message, ...rest);
      if (isHeld && message?.request?.kind === "width") held.push(go);
      else go();
    } as typeof send;
    Object.assign(window, {
      held,
      letGo: () => {
        isHeld = false;
        for (const go of held.splice(0)) go();
      },
    });
  });
  await page.reload();
  await playground.parts.first().waitFor();
  const at = await open(playground);
  await page.getByRole("button", { name: "Invite" }).click();
  await expect.poll(() => page.url()).toContain("#");
  const context = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": crypto.randomUUID() } });
  const friend = new Playground(await context.newPage());
  await friend.page.goto(page.url());
  await expect(friend.partNames).toHaveText(["plate"]);
  await page.keyboard.press("Escape");
  await page.mouse.click(...at(0, -19.8));
  await number(playground, "Round").fill("30");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => (window as unknown as { held: unknown[] }).held.length > 0);
  await expect(friend.script).toContainText("top), 30, segs=8)");
  await friend.script.press("ControlOrMeta+End");
  await friend.page.keyboard.insertText("ball = sphere(4)\n");
  await expect(playground.script).toContainText("ball = sphere(4)");
  await page.evaluate(() => (window as unknown as { letGo: () => void }).letGo());
  await expect(playground.partNames).toHaveText(["ball", "plate"]);
  // Nothing of the friend is lost. The width is in the script of both, and the engine says that it does not fit.
  const now = PLATE.replace("10)\n", "10)\n  | bevel(between(front, top), 30, segs=8)\n") + "ball = sphere(4)\n";
  await expect.poll(() => text(playground)).toBe(now);
  await expect.poll(() => text(friend)).toBe(now);
  await expect(page.locator(".code .message")).toContainText("width=30 clamped");
  await context.close();
});
