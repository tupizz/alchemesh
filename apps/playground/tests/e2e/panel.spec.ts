/** The panel of a part for somebody who writes no code: its colour and its real measures come first. */
import type { Page } from "@playwright/test";
import { boxesOf } from "./measure.ts";
import { expect, type Playground, test } from "./playground.ts";

test.use({ startsWithScript: false });

const SLAB = 'units("m")\ntable = box(1, 1, 1, at=(0, 0, 0.5)) | scale(1, 1, 0.1) | move(0, 0, 0.45)\n';
const textOf = (page: Page) => page.locator(".cm-line").evaluateAll((lines) => lines.map((line) => line.textContent).join("\n"));
const field = (playground: Playground, name: string) => playground.properties.getByRole("textbox", { name, exact: true });
const numbers = (playground: Playground) => playground.properties.getByRole("button", { name: "All numbers" });

async function write(playground: Playground, name: string, value: string): Promise<void> {
  await expect(field(playground, name)).toBeEnabled();
  await field(playground, name).fill(value);
  await playground.page.keyboard.press("Enter");
}

test("0.2 in the height makes the part 0.2 high, on the base that it had, and one undo takes it back", async ({ playground, page }) => {
  await playground.open();
  await playground.work(SLAB, "table");
  const before = await textOf(page);
  await expect(field(playground, "Height")).toHaveValue("0.1");
  await write(playground, "Height", "0.2");
  await expect.poll(async () => (await boxesOf(await textOf(page))).get("table")!.max[2]).toBeCloseTo(0.65, 6);
  expect((await boxesOf(await textOf(page))).get("table")!.min[2]).toBeCloseTo(0.45, 6);
  await expect(field(playground, "Height")).toHaveValue("0.2");
  await expect(field(playground, "Width")).toHaveValue("1");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => textOf(page)).toBe(before);
  await expect(field(playground, "Height")).toHaveValue("0.1");
});

test("zero, less than zero and a word change nothing, and the field goes back", async ({ playground, page }) => {
  await playground.open();
  await playground.work(SLAB, "table");
  const before = await textOf(page);
  for (const wrong of ["0", "-3", "tall"]) {
    await write(playground, "Width", wrong);
    await expect(field(playground, "Width")).toHaveValue("1");
  }
  expect(await textOf(page)).toBe(before);
});

test("a round part stays round, and a drag of the number is one step to undo", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\ncup = cyl(0.5, 1, at=(0, 0, 0.5))\n', "cup");
  const before = await textOf(page);
  await expect(field(playground, "Width")).toBeEnabled();
  const box = (await field(playground, "Width").boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 8, { steps: 8 });
  await page.mouse.up();
  await expect(field(playground, "Depth")).toHaveValue(await field(playground, "Width").inputValue());
  await expect(field(playground, "Depth")).not.toHaveValue("1");
  await expect(playground.script).not.toContainText("scale");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => textOf(page)).toBe(before);
});

test("what would make an oval of a hole is shown and not offered, and a person has only a height", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\nplate = box(2, 2, 1, at=(-1, 0, 0.5)) | add(box(2, 2, 1, at=(1, 0, 0.5))) | cut(cyl(0.4, 3))\nana = person(at=(4, 0, 0))\n', "plate");
  await expect(playground.properties.locator(".look")).toContainText("Width4 m");
  await expect(field(playground, "Width")).toHaveCount(0);
  await playground.parts.getByRole("button", { name: "ana", exact: true }).click();
  await expect(field(playground, "Height")).toHaveValue("1.7");
  await expect(playground.properties.locator(".look")).not.toContainText("Width");
  await write(playground, "Height", "1.5");
  await expect(playground.script).toContainText("person(height=1.5, at=(4, 0, 0))");
  await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
});

test("all the numbers are one click away, and stay open for the next part and the next visit", async ({ playground, page }) => {
  await playground.open();
  await playground.work(`${SLAB}cup = cyl(0.1, 0.2)\n`, "table");
  await expect(field(playground, "scale sz")).toBeHidden();
  await numbers(playground).click();
  await expect(numbers(playground)).toHaveAttribute("aria-expanded", "true");
  await expect(field(playground, "scale sz")).toHaveValue("0.1");
  await playground.parts.getByRole("button", { name: "cup", exact: true }).click();
  await expect(field(playground, "cyl radius")).toBeVisible();
  await page.reload();
  await playground.parts.getByRole("button", { name: "cup", exact: true }).click();
  await expect(field(playground, "cyl radius")).toBeVisible();
  await numbers(playground).click();
  await expect(field(playground, "cyl radius")).toBeHidden();
});

test("the image of a part is in sight too, takes no zero, and keeps its size when the part grows", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\nwall = box(2, 0.2, 2, at=(0, 0, 1)) | mat("brick", texture="brick.png") | box_uv(size=0.5)\n', "wall");
  const before = await textOf(page);
  await expect(field(playground, "Image width")).toHaveValue("0.5");
  await expect(numbers(playground)).toHaveAttribute("aria-expanded", "false");
  await write(playground, "Image width", "0");
  await expect(field(playground, "Image width")).toHaveValue("0.5");
  expect(await textOf(page)).toBe(before);
  await write(playground, "Width", "3");
  await expect(playground.script).toContainText('wall = box(3, 0.2, 2, at=(0, 0, 1)) | mat("brick", texture="brick.png") | box_uv(size=0.5)');
  await write(playground, "Image width", "0.25");
  await expect(playground.script).toContainText("box_uv(size=0.25)");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(playground.script).toContainText("box_uv(size=0.5)");
  await expect(playground.script).toContainText("box(3, 0.2, 2");
});

test("the numbers of a chosen face are there without another click", async ({ playground, page }) => {
  await playground.open();
  await playground.work('units("m")\ncup = cyl(0.5, 1)\n', "cup");
  const { x, y } = await playground.middle();
  await page.mouse.click(x, y);
  await expect(field(playground, "cyl radius")).toHaveValue("0.5");
  await expect(numbers(playground)).toHaveCount(0);
});

test("on a phone the colour and every measure are large enough for a finger, and in sight without a scroll", async ({ playground, page }) => {
  await playground.open();
  await playground.work(SLAB, "table");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText("Parts", { exact: true }).click();
  for (const target of [playground.properties.getByLabel("Color"), ...["Width", "Depth", "Height"].map((name) => field(playground, name))]) {
    await expect(target).toBeInViewport({ ratio: 1 });
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  expect((await numbers(playground).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // What opens under the edge of the screen would look like nothing happened.
  await numbers(playground).click();
  await expect(field(playground, "box width")).toBeInViewport({ ratio: 1 });
  await expect(numbers(playground)).toBeInViewport({ ratio: 1 });
});
