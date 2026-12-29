/** Width, Depth and Height: a length that the part cannot have says so, with the last one that it can, and a hand stops there. */
import type { Page } from "@playwright/test";
import { expect, type Playground, test } from "./playground.ts";
import { isReadable } from "./readable.ts";

const TUBE = 'units("mm")\na = cyl(20, 30) | cut(cyl(15, 40))\n';
const field = (playground: Playground, name: string) => playground.properties.getByLabel(name, { exact: true });
const alert = (playground: Playground) => playground.properties.getByRole("alert");
const text = async (playground: Playground) => (await playground.script.locator(".cm-line").allTextContents()).join("\n");

async function write(playground: Playground, name: string, value: string): Promise<void> {
  await expect(field(playground, name)).toBeEnabled();
  await field(playground, name).fill(value);
  await playground.page.keyboard.press("Enter");
}

/** Takes the number of a field in the hand, and gives back how to move it. */
async function take(page: Page, playground: Playground, name: string): Promise<(by: number) => Promise<void>> {
  await expect(field(playground, name)).toBeEnabled();
  const box = (await field(playground, name).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  return (by) => page.mouse.move(x + by, y, { steps: 10 });
}

const SHAPES: [string, string, string, string, RegExp, RegExp][] = [
  ["a tube", TUBE, "Width", "20", /^20\smm is too small$/, /^Use (30\.\d)$/],
  ["a cone", 'units("mm")\na = cone(10, 5, 20)\n', "Width", "8", /^8\smm is too small$/, /^Use (10(?:\.\d)?)$/],
  ["a ring", 'units("mm")\na = torus(20, 5)\n', "Depth", "15", /^15\smm is too small$/, /^Use (20(?:\.\d)?)$/],
  ["a hollow box", 'units("mm")\na = box(60, 40, 30, z0=0) | shell(2)\n', "Depth", "3", /^3\smm is too small$/, /^Use (4\.0\d)$/],
  ["a low person", "a = person()\n", "Height", "1.2", /^1\.2\sm is too small$/, /^Use (1\.45)$/],
  ["a tall person", "a = person()\n", "Height", "2.5", /^2\.5\sm is too large$/, /^Use (2\.05)$/],
];
for (const [name, script, side, wrong, words, use] of SHAPES)
  test(`${name} says that it cannot be ${wrong}, and takes the length that it offers`, async ({ playground, page }) => {
    await playground.work(script, "a");
    const before = await text(playground);
    const was = await field(playground, side).inputValue();
    await write(playground, side, wrong);
    const said = alert(playground).locator("span");
    await expect(said).toHaveText(words);
    await expect(field(playground, side)).toHaveValue(was);
    await expect(field(playground, side)).toHaveAccessibleDescription(words);
    expect(await text(playground)).toBe(before);
    const last = use.exec((await alert(playground).getByRole("button").textContent())!)![1];
    expect(await said.evaluate((said) => said.getClientRects().length === 1 && said.clientHeight < 2 * Number.parseFloat(getComputedStyle(said).lineHeight)), "the words are on one line").toBe(true);
    await isReadable(alert(playground));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: "Parts" }).click();
    await isReadable(alert(playground));
    await page.setViewportSize({ width: 1280, height: 800 });

    await write(playground, side, last);
    await expect.poll(() => text(playground)).not.toBe(before);
    await expect(field(playground, side)).toHaveValue(last);
    await expect(alert(playground)).toBeHidden();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => text(playground)).toBe(before);
  });

test("one click takes the last length", async ({ playground }) => {
  await playground.work(TUBE, "a");
  await write(playground, "Width", "20");
  const use = playground.properties.getByRole("button", { name: /^Use 30\.\d$/ });
  const last = (await use.textContent())!.slice(4);
  await use.click();
  await expect(field(playground, "Width")).toHaveValue(last);
  await expect.poll(() => text(playground)).toContain(`cyl(${Number(last) / 2}, 30)`);
  await expect(alert(playground)).toBeHidden();
  // It is as narrow as it can be, so there is nothing to offer.
  await write(playground, "Width", "20");
  await expect(alert(playground)).toHaveText(`The width cannot be 20 mm. The least is ${last} mm.`);
});

test("zero and less say what the least is, a word says nothing, and another part does not have the words", async ({ playground }) => {
  await playground.work(`${TUBE}b = box(60, 40, 10, at=(80, 0, 0))\n`, "a");
  const before = await text(playground);
  for (const none of ["0", "-5"]) {
    await write(playground, "Width", none);
    await expect(alert(playground)).toHaveText(new RegExp(`^${none}\\smm is too smallUse 30\\.\\d$`));
    await expect(field(playground, "Width")).toHaveValue("40");
  }
  await playground.parts.getByRole("button", { name: "b", exact: true }).click();
  await expect(field(playground, "Width")).toHaveValue("60");
  await expect(alert(playground)).toBeHidden();
  await write(playground, "Width", "wide");
  await expect(field(playground, "Width")).toHaveValue("60");
  await expect(alert(playground)).toBeHidden();
  // Nothing is too thin for a box.
  await write(playground, "Width", "0");
  await expect(alert(playground)).toHaveText("The width cannot be 0 mm. It has to be more than 0.");
  expect(await text(playground)).toBe(before);
});

for (const [name, script, side, far, back, end] of [["a tube", TUBE, "Width", -110, -9, /^30\.\d$/], ["a person", "a = person()\n", "Height", 140, 6, /^2\.05$/]] as const)
  test(`a hand that goes too far stops ${name} at the last length, the field has the one of the part, and one undo takes it back`, async ({ playground, page }) => {
    await playground.work(script, "a");
    const before = await text(playground);
    const was = await field(playground, side).inputValue();
    const measured = async () => (await playground.properties.locator("dd").filter({ hasText: " × " }).textContent())!.split(" × ")[side === "Width" ? 0 : 2];
    const go = await take(page, playground, side);
    await go(far);
    await expect(field(playground, side)).toHaveValue(end);
    const last = await field(playground, side).inputValue();
    // The number of the size runs to its end.
    await expect.poll(async () => Math.abs(Number.parseFloat(await measured()) / Number(last) - 1)).toBeLessThan(0.01);
    // The hand comes back, and then goes too far again.
    await go(back);
    await expect(field(playground, side)).not.toHaveValue(last);
    await go(far);
    await expect(field(playground, side)).toHaveValue(last);
    const kept = await text(playground);
    await page.mouse.up();
    await page.waitForTimeout(1000);
    await expect(field(playground, side)).toHaveValue(last);
    expect(await text(playground)).toBe(kept);
    await expect(alert(playground)).toBeHidden();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => text(playground)).toBe(before);
    await expect(field(playground, side)).toHaveValue(was);
  });

test("when the engine breaks, the field says that nothing changed and names no limit", async ({ playground, page }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message?.request?.kind !== "resize") return Reflect.apply(post, this, [message, ...rest]);
      setTimeout(() => this.dispatchEvent(new ErrorEvent("error", { message: "unreachable", cancelable: true })));
    };
  });
  await playground.open();
  await playground.work(TUBE, "a");
  const before = await text(playground);
  await write(playground, "Width", "35");
  await expect(alert(playground)).toHaveText("The width could not change.");
  await expect(field(playground, "Width")).toHaveValue("40");
  expect(await text(playground)).toBe(before);
});

const sizes = (playground: Playground) => Promise.all(["Width", "Depth", "Height"].map(async (name) => Number(await field(playground, name).inputValue())));

for (const [name, script, side] of [
  ["a tube", 'units("mm")\na = cyl(20, 30)\n', "Width"],
  ["a tube by its depth", 'units("mm")\na = cyl(20, 30)\n', "Depth"],
  ["a tube that lies on its side", 'units("mm")\na = cyl(20, 30) | rot(0, 90, 0)\n', "Width"],
] as const)
  test(`the other measures go along while a hand has one of ${name}, and come back with it`, async ({ playground, page }) => {
    await playground.work(script, "a");
    await expect(field(playground, side)).toBeEnabled();
    expect(await sizes(playground)).toEqual([40, 40, 30]);
    const go = await take(page, playground, side);
    await go(-40);
    // It is round, so it is as deep as it is wide.
    await expect(async () => {
      const [width, depth, height] = await sizes(playground);
      expect(width).toBeLessThan(39);
      expect([depth, height]).toEqual([width, 30]);
    }).toPass({ timeout: 5000 });
    const held = await sizes(playground);
    await go(0);
    await expect.poll(() => sizes(playground)).toEqual([40, 40, 30]);
    await go(-40);
    await expect.poll(() => sizes(playground)).toEqual(held);
    await page.mouse.up();
    await page.waitForTimeout(1000);
    expect(await sizes(playground)).toEqual(held);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => sizes(playground)).toEqual([40, 40, 30]);
  });

for (const [name, turn] of [["", ""], [" that lies on its side", " | rot(0, 90, 0)"], [" that leans", " | rot(20, 0, 30)"]] as const)
  test(`the measures go along while a hand has the radius of a tube${name}, and come back with it`, async ({ playground, page }) => {
    await playground.work(`units("mm")\na = cyl(20, 30)${turn}\n`, "a");
    await expect(field(playground, "Width")).toBeEnabled();
    await expect.poll(() => sizes(playground)).toEqual([40, 40, 30]);
    const radius = async () => Number(await field(playground, "cyl radius").inputValue());
    const go = await take(page, playground, "cyl radius");
    await go(-24);
    await expect.poll(async () => (await sizes(playground)).join()).toBe([24, 24, 30].join());
    expect(await radius()).toBe(12);
    await go(0);
    await expect.poll(() => sizes(playground)).toEqual([40, 40, 30]);
    await go(-24);
    await expect.poll(() => sizes(playground)).toEqual([24, 24, 30]);
    await page.mouse.up();
    await page.waitForTimeout(1000);
    expect(await sizes(playground)).toEqual([24, 24, 30]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => sizes(playground)).toEqual([40, 40, 30]);
  });

test("the angle of a part that somebody turns by its number leaves its measures as they are", async ({ playground, page }) => {
  await playground.work('units("mm")\na = box(60, 40, 10) | rot(0, 0, 30)\n', "a");
  await expect(field(playground, "Width")).toBeEnabled();
  const before = await text(playground);
  await (await take(page, playground, "rot rz"))(30);
  await expect.poll(() => text(playground)).not.toBe(before);
  await page.waitForTimeout(700);
  expect(await sizes(playground)).toEqual([60, 40, 10]);
  await page.mouse.up();
});

test("the height of a person goes along with its number, and Escape takes both back", async ({ playground, page }) => {
  await playground.work("a = person(height=1.7)\n", "a");
  await expect(field(playground, "Height")).toBeEnabled();
  const before = await text(playground);
  await (await take(page, playground, "person height"))(6);
  await expect.poll(() => text(playground)).not.toBe(before);
  const held = await field(playground, "person height").inputValue();
  expect(Number(held)).toBeGreaterThan(1.7);
  await expect(field(playground, "Height")).toHaveValue(held);
  await page.keyboard.press("Escape");
  await expect(field(playground, "Height")).toHaveValue("1.7");
  await expect(field(playground, "person height")).toHaveValue("1.7");
  await page.mouse.up();
});

for (const name of ["Width", "cyl radius", "Pull"])
  test(`Escape lets go of ${name} alone, with the value of before and no step to undo`, async ({ playground, page }) => {
    await playground.work('units("mm")\na = cyl(20, 30, z0=0)\n', "a");
    const isSide = name === "Pull";
    if (isSide) {
      await playground.fit("7");
      const { x, y } = await playground.middle();
      await page.mouse.click(x + 10, y + 10);
      await expect(field(playground, "Pull")).toBeVisible();
      await playground.fit("1");
      await expect(page.locator(".side-arrow")).toBeVisible();
    }
    const height = field(playground, "cyl height");
    const first = await text(playground);
    await write(playground, "cyl height", "50");
    await expect.poll(() => text(playground)).toBe(first.replace("30", "50"));
    const before = await text(playground);
    const was = await field(playground, name).inputValue();
    await expect(field(playground, name)).toBeEnabled();
    if (!isSide) await expect.poll(() => sizes(playground)).toEqual([40, 40, 50]);
    const go = await take(page, playground, name);
    await go(-30);
    await expect.poll(() => text(playground)).not.toBe(before);
    await page.keyboard.press("Escape");
    await expect.poll(() => text(playground)).toBe(before);
    await expect(field(playground, name)).toHaveValue(was);
    // The hand is still down, and has nothing any more.
    await go(-60);
    await page.mouse.up();
    await page.waitForTimeout(700);
    expect(await text(playground)).toBe(before);
    await expect(field(playground, name)).toHaveValue(was);
    await expect(field(playground, name)).not.toBeFocused();
    if (!isSide) expect(await sizes(playground)).toEqual([40, 40, 50]);
    // The part, its side and the open panel stay as they were.
    await expect(height).toBeVisible();
    await expect(playground.parts.first()).toHaveAttribute("aria-selected", "true");
    if (isSide) await expect(page.locator(".side-arrow")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => text(playground)).toBe(first);
  });
