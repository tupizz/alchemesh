/** The choice of a material in the panel, and what each choice leaves in the script. */
import type { Page } from "@playwright/test";
import { expect, type Playground, test } from "./playground.ts";

const TOP = 'units("m")\ntop = box(2, 1, 0.1)';
const textOf = (page: Page) => page.locator(".cm-line").evaluateAll((lines) => lines.map((line) => line.textContent).join("\n"));
const wanted = ({ page }: Playground, step: string, start = TOP) => expect.poll(() => textOf(page)).toBe(`${start}${step}\n`);
const material = ({ properties }: Playground) => properties.getByRole("combobox", { name: "Material" });
const color = ({ properties }: Playground) => properties.getByLabel("Color", { exact: true });

test("oak, marble, another color and none: the script says each, and each is one step to undo", async ({ playground, page }) => {
  await playground.work(`${TOP}\n`, "top");
  await expect(material(playground)).toHaveValue("");
  await expect(material(playground).getByRole("option").first()).toHaveText("None");
  const plain = await color(playground).inputValue();
  const did: [() => Promise<unknown>, string, string, string][] = [
    [() => material(playground).selectOption("Oak"), ' | mat("oak")', "Oak", "#cb975f"],
    [() => material(playground).selectOption("Marble"), ' | mat("marble")', "Marble", "#eae8e4"],
    [() => color(playground).fill("#336699"), ' | mat("marble", color=(0.2, 0.4, 0.6))', "Marble", "#336699"],
    [() => material(playground).selectOption("None"), " | color(0.2, 0.4, 0.6)", "", "#336699"],
  ];
  const is = async ([, step, name, tone]: (typeof did)[number]) => {
    await wanted(playground, step);
    await expect(material(playground)).toHaveValue(name);
    await expect(color(playground)).toHaveValue(tone);
  };
  for (const one of did) {
    await one[0]();
    await is(one);
  }
  for (const one of did.slice(0, -1).toReversed()) {
    await page.getByRole("button", { name: "Undo" }).click();
    await is(one);
  }
  await page.getByRole("button", { name: "Undo" }).click();
  await is([async () => {}, "", "", plain]);
});

test("smooth steel stays metal in another color, also while a person drags it, and one undo takes all of it back", async ({ playground, page }) => {
  const steel = ' | mat("steel", roughness=0.2)';
  await playground.work(`${TOP}${steel}\n`, "top");
  await color(playground).evaluate((field: HTMLInputElement) => {
    for (const value of ["#ff0000", "#00ff00", "#336699"]) {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await wanted(playground, ' | mat("steel", roughness=0.2, color=(0.2, 0.4, 0.6), metallic=1)');
  await expect(material(playground)).toHaveValue("Steel");
  await color(playground).fill("#ff0000");
  await wanted(playground, ' | mat("steel", roughness=0.2, color=(1, 0, 0), metallic=1)');
  for (const step of [' | mat("steel", roughness=0.2, color=(0.2, 0.4, 0.6), metallic=1)', steel]) {
    await page.getByRole("button", { name: "Undo" }).click();
    await wanted(playground, step);
  }
});

test("the keyboard alone chooses a material", async ({ playground, page }) => {
  await playground.work(`${TOP}\n`, "top");
  await color(playground).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(material(playground)).toBeFocused();
  await page.keyboard.type("wal");
  await page.keyboard.press("Enter");
  await wanted(playground, ' | mat("walnut")');
  await expect(material(playground)).toBeFocused();
});

test("several parts get one material, and without it each keeps its own color", async ({ playground, page }) => {
  const start = 'units("m")\na = box(1, 1, 1) | mat("oak")\nb = box(1, 1, 1, at=(2, 0, 0))';
  await playground.work(`${start} | mat("gold", metallic=1)\n`, "a");
  await playground.parts.getByRole("button", { name: "b", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await expect(material(playground)).toHaveValue("Gold");
  await material(playground).selectOption("None");
  await wanted(playground, " | color(0.941, 0.722, 0.243)", start.replace('mat("oak")', "color(0.796, 0.592, 0.373)"));
  await material(playground).selectOption("Brick");
  await wanted(playground, ' | mat("brick")', start.replace("oak", "brick"));
  await page.getByRole("button", { name: "Undo" }).click();
  await wanted(playground, " | color(0.941, 0.722, 0.243)", start.replace('mat("oak")', "color(0.796, 0.592, 0.373)"));
});

test("one side gets a material of its own, and the part keeps the other one", async ({ playground, page }) => {
  await playground.work(`${TOP} | mat("oak")\n`, "top");
  await playground.fit("7");
  const { x, y } = await playground.middle();
  await page.mouse.click(x + 60, y + 30);
  await expect(playground.properties.getByRole("radio", { name: "This side", exact: true })).toBeChecked();
  await expect(material(playground)).toHaveValue("Oak");
  await material(playground).selectOption("Marble");
  await wanted(playground, ' | mat("oak") | mat("marble", faces="max_z")');
  await expect(material(playground)).toHaveValue("Marble");
  await page.keyboard.press("Escape");
  await expect(material(playground)).toHaveValue("Oak");
});

test("on a phone the row fits, and a choice changes the part", async ({ playground, page }) => {
  await playground.work(`${TOP}\n`, "top");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Parts" }).click();
  await material(playground).scrollIntoViewIfNeeded();
  const box = (await material(playground).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await material(playground).selectOption("Brushed steel");
  await expect(material(playground)).toHaveValue("Brushed steel");
  await expect(color(playground)).toHaveValue("#b4b7bb");
});
