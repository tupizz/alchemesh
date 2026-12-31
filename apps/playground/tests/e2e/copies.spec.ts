/** A forest of 60 copies in the hand, with the mouse and with the keys. */
import type { Page } from "@playwright/test";
import { expect, test } from "./playground.ts";

const FOREST = `units("m")
land = box(12, 8, 0.6, z0=-0.6) | color(0.36, 0.42, 0.2)
_fir = cone(0.45, 0, 1.6, 10, z0=0.4) | color(0.12, 0.32, 0.14) | add(cyl(0.08, 0.5, 10, z0=0) | color(0.35, 0.22, 0.12))
forest = inst(_fir, at=[(i % 10 * 1.1 - 5, i // 10 * 1.2 - 3, 0) for i in range(60)], scale=[0.7 + 0.6*rand(i, 3) for i in range(60)], name="forest")
`;
const textOf = (page: Page) => page.locator(".cm-line").evaluateAll((lines) => lines.map((line) => line.textContent).join("\n"));
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });
const press = async (page: Page, ...keys: string[]) => {
  for (const key of keys) await page.keyboard.press(key);
};

test("a whole forest moves, turns, grows and goes with the keys, one step to undo at a time", async ({ playground, page }) => {
  await playground.work(FOREST, "forest copies ×60");
  const steps = [await textOf(page)];
  const wait = async (words: string) => {
    await expect(playground.script).toContainText(words);
    await expect(playground.scriptError).toHaveCount(0);
    steps.push(await textOf(page));
  };
  await press(page, "g", "x", "2", "Enter");
  await wait(`name="forest") | move(2, 0, 0)`);
  await press(page, "g", "z", "1", "Enter");
  await wait(`name="forest") | move(2, 0, 1)`);
  await press(page, "r", "z", "9", "0", "Enter");
  await wait("| rot(0, 0, 90) | move(");
  // Some of the trees are turned now, by a quarter, so each side can still have a size of its own.
  await press(page, "s", "z", "2", "Enter");
  await wait("| scale(1, 1, 2)");
  await press(page, "x");
  await expect(playground.partNames).toHaveText(["land"]);
  for (const before of steps.toReversed()) {
    await undo(page).click();
    await expect.poll(() => textOf(page)).toBe(before);
    if (before === steps[0]) break;
  }
  await expect(playground.partNames).toHaveText(["forest copies", "land"]);
});

test("a forest goes with the mouse, and a reload has it there", async ({ playground, page }) => {
  await playground.work(FOREST, "forest copies ×60");
  const { x, y } = await playground.middle();
  await page.keyboard.press("Escape");
  await expect(playground.properties).toHaveCount(0);
  await page.mouse.click(x, y);
  await expect(playground.properties.getByRole("heading")).toHaveText("forest copies");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 90, y, { steps: 6 });
  await page.mouse.up();
  await expect(playground.script).toContainText(/name="forest"\) \| move\([-\d.]+, [-\d.]+, [-\d.]+\)/);
  const moved = await textOf(page);
  await page.reload();
  await playground.parts.first().waitFor();
  expect(await textOf(page)).toBe(moved);
  await expect(playground.scriptError).toHaveCount(0);
});

test("a forest is copied and renamed like any part", async ({ playground, page }) => {
  await playground.work(FOREST, "forest copies ×60");
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(playground.partNames).toHaveText(["forest copies", "forest_b copies", "land"]);
  await expect(playground.properties.getByRole("heading")).toHaveText("forest_b copies");
  await page.keyboard.press("F2");
  await page.getByRole("textbox", { name: "Name of the part" }).fill("wood");
  await page.keyboard.press("Enter");
  await expect(playground.partNames).toHaveText(["forest copies", "land", "wood copies"]);
  await expect(playground.scriptError).toHaveCount(0);
});
