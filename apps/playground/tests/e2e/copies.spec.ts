/** A forest of 60 copies in the hand, and one of its trees, with the mouse and with the keys. */
import type { Page } from "@playwright/test";
import { expect, type Playground, test } from "./playground.ts";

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

for (const { what, script, lowest } of [
  { what: "a forest stays on its land", script: FOREST, lowest: 0 },
  // Each tree at a height of its own, from 2 up, on land that nobody can shrink with them.
  { what: "a forest on a hill stays on its lowest foot", script: FOREST.replace("- 3, 0) for", "- 3, 2 + 0.3 * (i // 10)) for"), lowest: 2 },
  // A box has its middle at the place that the script writes, so the books of the lowest shelf stand at 1.
  { what: "books stay on the lowest shelf", script: 'units("m")\nland = box(1, 1, 1)\n_book = box(0.2, 0.5, 1)\nforest = inst(_book, at=[(0.3 * (i % 10), 0, 1.5 + 2 * (i // 10)) for i in range(60)], name="forest")\n', lowest: 1 },
]) {
  test(`${what}, smaller and larger`, async ({ playground, page }) => {
    await playground.work(script, "forest copies ×60");
    for (const [keys, size] of [["0.8", 0.8], ["2", 1.6]] as const) {
      await press(page, "s", ...keys, "Enter");
      await expect(playground.script).toContainText(`| scale(${size}, ${size}, ${size})`);
      // The engine scales from the ground of the world, and the move after it puts the set back.
      const up = Number(/scale\([^)]*\)(?: \| move\([^,]+, [^,]+, ([-\d.]+)\))?\s*$/.exec(await textOf(page))?.[1] ?? 0);
      expect(lowest * size + up, `the lowest foot at size ${size}`).toBeCloseTo(lowest, 5);
    }
    await expect(playground.scriptError).toHaveCount(0);
  });
}

test("two chosen trees grow and stay on the land", async ({ playground, page }) => {
  await playground.work(FOREST, "forest copies ×60");
  await press(page, "n");
  const { x, y } = await playground.middle();
  await page.keyboard.down("Shift");
  await page.mouse.click(x, y);
  await page.keyboard.up("Shift");
  await expect(playground.partNames).toHaveText(["forest copies", "forest_0", /^forest_\d+$/, "land"]);
  await press(page, "s", "1", ".", "5", "Enter");
  // Each one goes away from the other, and neither goes up or down.
  await expect(playground.script).toContainText(/(\| change\(\d+, move=\([-\d.]+, [-\d.]+, 0\), scale=1\.5, was=\([^)]+\)\)\s*){2}$/);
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

const heading = (playground: Playground) => playground.properties.getByRole("heading");

test("one tree of 60 moves and grows, the next one goes, and undo takes back one step at a time", async ({ playground, page }) => {
  await playground.work(FOREST, "forest copies ×60");
  const steps = [await textOf(page)];
  const wait = async (words: string) => {
    await expect(playground.script).toContainText(words);
    await expect(playground.scriptError).toHaveCount(0);
    steps.push(await textOf(page));
  };
  await press(page, ...Array(18).fill("n"));
  await expect(heading(playground)).toHaveText("forest_17");
  await expect(playground.partNames).toHaveText(["forest copies", "forest_17", "land"]);
  await expect(page.locator(".stats")).toContainText("2 parts");
  await press(page, "g", "x", "1", "Enter");
  await wait("| change(17, move=(1, 0, 0), was=(2.7, -1.8, 0))");
  await press(page, "s", "1", ".", "5", "Enter");
  // It grows from where it stands, so its foot stays on the land.
  await wait("| change(17, move=(1, 0, 0), scale=1.5, was=(2.7, -1.8, 0))");
  await press(page, "n");
  await expect(heading(playground)).toHaveText("forest_18");
  await press(page, "x");
  await wait("| without(18, was=(3.8, -1.8, 0))");
  await expect(playground.partNames).toHaveText(["forest copies", "land"]);
  await expect(playground.parts.first()).toHaveText(/59/);

  for (const before of steps.slice(0, -1).toReversed()) {
    await undo(page).click();
    await expect.poll(() => textOf(page)).toBe(before);
  }
  await expect(playground.parts.first()).toHaveText(/60/);
  for (const after of steps.slice(1)) {
    await page.getByRole("button", { name: "Redo" }).click();
    await expect.poll(() => textOf(page)).toBe(after);
  }
  await page.reload();
  await expect(playground.parts.first()).toHaveText(/59/);
  expect(await textOf(page)).toBe(steps.at(-1));
});

test("a second click takes one tree of the forest, the hand moves it, and Escape goes back to the forest", async ({ playground, page }) => {
  await playground.work(FOREST, "forest copies ×60");
  const { x, y } = await playground.middle();
  await page.keyboard.press("Escape");
  await expect(playground.properties).toHaveCount(0);
  await page.mouse.click(x, y);
  await expect(heading(playground)).toHaveText("forest copies");
  await page.mouse.click(x, y);
  await expect(heading(playground)).toHaveText(/^forest_\d+$/);
  const number = (await heading(playground).innerText()).slice("forest_".length);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 90, y, { steps: 6 });
  await page.mouse.up();
  // It stays on the land, also with the slopes of the other trees under the pointer.
  await expect(playground.script).toContainText(new RegExp(`name="forest"\\) \\| change\\(${number}, move=\\([-\\d.]+, [-\\d.]+, 0\\), was=\\([^)]+\\)\\)$`, "m"));
  await expect(playground.scriptError).toHaveCount(0);
  await expect(heading(playground)).toHaveText(`forest_${number}`);
  await page.keyboard.press("Escape");
  await expect(heading(playground)).toHaveText("forest copies");
  await expect(playground.partNames).toHaveText(["forest copies", "land"]);
  await page.keyboard.press("Escape");
  await expect(playground.properties).toHaveCount(0);
});

test("the rows of two chosen trees stand under their forest and further in, also on a phone", async ({ playground, page }) => {
  await playground.work(FOREST, "forest copies ×60");
  await press(page, "n");
  const { x, y } = await playground.middle();
  await page.keyboard.down("Shift");
  await page.mouse.click(x, y);
  await page.keyboard.up("Shift");
  await expect(playground.partNames).toHaveText(["forest copies", "forest_0", /^forest_\d+$/, "land"]);
  const rows = () =>
    page.locator(".outliner li").evaluateAll((all) => all.map((row) => [".swatch", ".name"].map((what) => Math.round(row.querySelector(what)!.getBoundingClientRect().left))));
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    if (width === 390) await page.getByRole("tab", { name: "Parts", exact: true }).click();
    await expect(page.locator(".outliner li").first()).toBeVisible();
    const [forest, one, other, land] = await rows();
    expect(land).toEqual(forest);
    expect(other).toEqual(one);
    // The mark of a tree is where the name of its forest starts.
    expect(one[0]).toBe(forest[1]);
    expect(await page.locator(".outliner ul").evaluate((list) => list.scrollWidth - list.clientWidth)).toBe(0);
  }
});

test("a chosen tree goes back to its forest when somebody hides the forest", async ({ playground, page }) => {
  await playground.work(FOREST, "forest copies ×60");
  await press(page, "n");
  await expect(playground.partNames).toHaveText(["forest copies", "forest_0", "land"]);
  await expect(page.getByRole("button", { name: "Hide forest_0" })).toHaveCount(0);
  await page.getByRole("button", { name: "Hide forest copies" }).click();
  await expect(playground.partNames).toHaveText(["forest copies", "land"]);
  await press(page, "n");
  await expect(heading(playground)).toHaveText("forest copies");
});

test("the script gets more trees or another land, and a tree changed by hand is the same tree or the page says so", async ({ playground, page }) => {
  await playground.work(FOREST.replace('name="forest")', 'name="forest") | without(18, was=(3.8, -1.8, 0))'), "forest copies ×59");
  const text = await textOf(page);
  await playground.replaceScript(text.replaceAll("range(60)", "range(70)"));
  await expect(playground.parts.first()).toHaveText(/69/);
  await expect(page.getByText("without(18)")).toHaveCount(0);
  await playground.replaceScript(text.replaceAll("i % 10 * 1.1 - 5", "i % 10 * 1.1 - 6.1"));
  await expect(page.getByText("that copy is 'forest_19' now")).toBeVisible();
  await playground.replaceScript(text.replaceAll("- 3, 0)", "- 2.5, 0)"));
  await expect(playground.parts.first()).toHaveText(/60/);
  await expect(page.getByText("without(18) changed nothing: its copy is gone")).toBeVisible();
  await page.getByRole("button", { name: "Script", exact: true }).click();
  await expect(page.getByRole("status", { name: "About the scene" })).toHaveText(/^Copy 18 is not in its old place any more/);
});
