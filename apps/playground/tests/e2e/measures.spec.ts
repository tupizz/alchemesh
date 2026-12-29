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

const SHAPES: [string, string, string, string, RegExp][] = [
  ["a tube", TUBE, "Width", "20", /^The width cannot be 20\smm\. The least is (30\.\d)\smm\./],
  ["a cone", 'units("mm")\na = cone(10, 5, 20)\n', "Width", "8", /^The width cannot be 8\smm\. The least is (10(?:\.\d)?)\smm\./],
  ["a ring", 'units("mm")\na = torus(20, 5)\n', "Depth", "15", /^The depth cannot be 15\smm\. The least is (20(?:\.\d)?)\smm\./],
  ["a hollow box", 'units("mm")\na = box(60, 40, 30, z0=0) | shell(2)\n', "Depth", "3", /^The depth cannot be 3\smm\. The least is (4\.0\d)\smm\./],
  ["a low person", "a = person()\n", "Height", "1.2", /^The height cannot be 1\.2\sm\. The least is (1\.45)\sm\./],
  ["a tall person", "a = person()\n", "Height", "2.5", /^The height cannot be 2\.5\sm\. The most is (2\.05)\sm\./],
];
for (const [name, script, side, wrong, words] of SHAPES)
  test(`${name} says that it cannot be ${wrong}, and takes the length that it says`, async ({ playground, page }) => {
    await playground.work(script, "a");
    const before = await text(playground);
    const was = await field(playground, side).inputValue();
    await write(playground, side, wrong);
    await expect(alert(playground)).toHaveText(words);
    await expect(field(playground, side)).toHaveValue(was);
    await expect(field(playground, side)).toHaveAccessibleDescription(words);
    expect(await text(playground)).toBe(before);
    const last = words.exec((await alert(playground).textContent())!)![1];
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
});

test("zero and less say what the least is, a word says nothing, and another part does not have the words", async ({ playground }) => {
  await playground.work(`${TUBE}b = box(60, 40, 10, at=(80, 0, 0))\n`, "a");
  const before = await text(playground);
  for (const none of ["0", "-5"]) {
    await write(playground, "Width", none);
    await expect(alert(playground)).toHaveText(new RegExp(`^The width cannot be ${none}\\smm\\. The least is 30\\.\\d\\smm\\.`));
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
