/** The numbers of the whole scene, below the list of parts: for a person who writes no code. */
import type { Page } from "@playwright/test";
import { expect, type Playground, test } from "./playground.ts";

test.use({ startsWithScript: false });

const LID = `units("mm")
gap = 0.2 # between the box and its lid
wide = 40
lost = 7
box_1 = box(wide, 30, 20)
lid = box(wide + 2 * gap, 30, 3) | move(0, 0, 20 + gap)
`;
const panel = (playground: Playground) => playground.page.getByRole("region", { name: "Numbers", exact: true });
const line = (playground: Playground) => panel(playground).getByRole("button", { name: "Numbers" });
const field = (playground: Playground, name: string) => panel(playground).getByRole("textbox", { name, exact: true });
const textOf = (page: Page) => page.locator(".cm-line").evaluateAll((lines) => lines.map((line) => line.textContent).join("\n"));

async function begin(playground: Playground, script = LID): Promise<void> {
  await playground.open();
  await playground.replaceScript(script);
}

test("one line opens the numbers that the scene uses, with a click or with the keyboard, for this visit", async ({ playground, page }) => {
  await begin(playground);
  await expect(playground.partNames).toHaveText(["box_1", "lid"]);
  await expect(line(playground)).toHaveAttribute("aria-expanded", "false");
  await expect(field(playground, "gap")).toBeHidden();

  await line(playground).focus();
  await page.keyboard.press("Enter");
  await expect(panel(playground).locator("dt")).toHaveText(["gap", "wide"]);
  await expect(field(playground, "gap")).toHaveValue("0.2");
  await expect(field(playground, "gap")).toHaveAccessibleDescription("between the box and its lid");
  await field(playground, "gap").hover();
  await expect(page.getByRole("tooltip")).toContainText("between the box and its lid");

  // A part has its own numbers, and the ones of the scene are open again after it.
  await playground.parts.getByRole("button", { name: "lid", exact: true }).click();
  await expect(playground.properties).toBeVisible();
  await expect(panel(playground)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(field(playground, "gap")).toBeVisible();

  await line(playground).click();
  await expect(field(playground, "gap")).toBeHidden();
});

test("a number that is typed changes every part that uses it, and one undo takes it back", async ({ playground, page }) => {
  await begin(playground);
  await line(playground).click();
  const before = await textOf(page);

  await field(playground, "wide").fill("50");
  await page.keyboard.press("Enter");

  await expect.poll(() => textOf(page)).toBe(before.replace("wide = 40", "wide = 50"));
  for (const [part, size] of [["box_1", "50 \u00d7 30 \u00d7 20 mm"], ["lid", "50.4 \u00d7 30 \u00d7 3 mm"]]) {
    await playground.parts.getByRole("button", { name: part, exact: true }).click();
    await expect(playground.properties).toContainText(size);
  }
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => textOf(page)).toBe(before);
  await expect(field(playground, "wide")).toHaveValue("40");
});

test("a drag is one step to undo, and Escape gives the number back", async ({ playground, page }) => {
  await begin(playground);
  await line(playground).click();
  const before = await textOf(page);
  const { x, y, width, height } = (await field(playground, "wide").boundingBox())!;
  const hold = async (by: number) => {
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + by, y + height / 2, { steps: 8 });
  };

  await hold(30);
  await expect.poll(() => textOf(page)).toBe(before.replace("wide = 40", "wide = 50"));
  await page.mouse.up();
  await expect(field(playground, "wide")).toHaveValue("50");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => textOf(page)).toBe(before);

  await hold(-30);
  await expect.poll(() => textOf(page)).toBe(before.replace("wide = 40", "wide = 30"));
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => textOf(page)).toBe(before);
});

test("a scene without such numbers has no line for them", async ({ playground }) => {
  await begin(playground, "lost = 7\na = box(1, 2, 3)\n");
  await expect(playground.partNames).toHaveText(["a"]);
  await expect(panel(playground)).toBeHidden();
});

test("a long name starts inside the panel, and says the rest when the pointer is on it", async ({ playground }) => {
  const long = "distance_between_the_two_rows";
  await begin(playground, `${long} = 34\na = box(${long}, 2, 3)\n`);
  await line(playground).click();
  const name = panel(playground).locator("dt");
  await expect(name).toHaveText([long]);
  const start = await name.evaluate((label) => {
    const text = document.createRange();
    text.selectNodeContents(label);
    return text.getBoundingClientRect().left;
  });
  expect(start).toBeGreaterThanOrEqual((await panel(playground).boundingBox())!.x);
  await expect(name).toHaveAttribute("title", long);
});

test("on a phone the line and the fields are large enough for a finger", async ({ playground, page }) => {
  await begin(playground);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Parts" }).click();
  expect((await line(playground).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await line(playground).click();

  await expect(field(playground, "gap")).toBeInViewport();
  expect((await field(playground, "gap").boundingBox())!.height).toBeGreaterThanOrEqual(32);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
