/** A colour for one side of a part, for all that looks one way, and for several parts at once. */
import { type Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, type Playground, test } from "./playground.ts";

const CASE = `units("mm")
case = box(60, 40, 10) | color(0.86, 0.45, 0.2)
`;
const SIDE = ' | color(0.2, 0.4, 0.6, faces="max_z")';
const text = async (playground: Playground) => (await playground.script.locator(".cm-line").allTextContents()).join("\n");
const wanted = (playground: Playground, script: string) => expect.poll(() => text(playground)).toBe(script);
const color = (playground: Playground) => playground.properties.getByLabel("Color", { exact: true });
const choice = (playground: Playground, name: string) => playground.properties.getByRole("radio", { name, exact: true });
const number = (playground: Playground, name: string) => playground.properties.getByLabel(name, { exact: true });
/** Whether the part is blue beside the handles in the middle of the view. */
const isBlue = async (page: Page) => {
  const picture = await Picture.take(page);
  const [red, , blue] = picture.colour(0.65, 0.42);
  return blue > red * 1.4;
};

/** The case from the top, with its upper side chosen. */
async function open(playground: Playground, script = CASE, part = "case"): Promise<void> {
  await playground.work(script, part);
  await playground.fit("7");
  const { x, y } = await playground.middle();
  await playground.page.mouse.click(x + 60, y + 40);
  await expect(choice(playground, "This side")).toBeChecked();
}
/** The picker of the system sends many colours before the last one. */
const drag = (playground: Playground, colors: string[]) =>
  color(playground).evaluate((field: HTMLInputElement, all) => {
    for (const value of all) {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }, colors);

test("one side gets a colour, keeps it through a new size, a round and a reload, and one undo takes back a whole drag", async ({ playground, page }) => {
  await open(playground);
  await expect(color(playground)).toHaveValue("#db7333");
  await drag(playground, ["#ff0000", "#00ff00", "#aa2211", "#336699"]);
  const painted = CASE.replace("0.2)", `0.2)${SIDE}`);
  await wanted(playground, painted);
  await expect.poll(() => isBlue(page)).toBe(true);
  await expect(color(playground)).toHaveValue("#336699");
  await page.keyboard.press("ControlOrMeta+Z");
  await wanted(playground, CASE);
  await expect(color(playground)).toHaveValue("#db7333");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await wanted(playground, painted);

  await number(playground, "box width").fill("80");
  await page.keyboard.press("Enter");
  const wide = painted.replace("60", "80");
  await wanted(playground, wide);
  await expect(color(playground)).toHaveValue("#336699");
  await expect.poll(() => isBlue(page)).toBe(true);

  await page.getByRole("region", { name: "3D view" }).focus();
  await page.keyboard.press("e");
  await number(playground, "Round").fill("2");
  await page.keyboard.press("Enter");
  await expect.poll(() => text(playground)).toMatch(/box\(80, 40, 10\) \| bevel\(.*, 2, segs=8\) \| color\(0\.86, 0\.45, 0\.2\) \| color\(0\.2, 0\.4, 0\.6, faces="max_z"\)/);
  const rounded = await text(playground);
  await page.reload();
  await playground.parts.first().waitFor();
  await wanted(playground, rounded);
  await playground.fit("7");
  await expect.poll(() => isBlue(page)).toBe(true);
});

test("a side goes back to the colour of its part", async ({ playground, page }) => {
  await open(playground);
  const back = playground.properties.getByRole("button", { name: "Use the color of the part" });
  await expect(back).toHaveCount(0);
  await color(playground).fill("#336699");
  await wanted(playground, CASE.replace("0.2)", `0.2)${SIDE}`));
  await back.click();
  await wanted(playground, CASE);
  await expect(color(playground)).toHaveValue("#db7333");
  await expect(back).toHaveCount(0);
  await expect.poll(() => isBlue(page)).toBe(false);
});

test("the panel shows a swatch for each colour, with the side that it is on, and no names of the engine", async ({ playground, page }) => {
  await open(playground);
  await color(playground).fill("#336699");
  await expect(playground.properties.locator(".materials .material")).toHaveText(["", "Top"]);
  await expect(playground.properties).not.toContainText("rgb_");
  // The field lets go first, and then the side.
  await page.keyboard.press("Escape");
  await expect(color(playground)).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(playground.properties.getByRole("heading")).toHaveText("case");
  await expect(color(playground)).toHaveValue("#db7333");
  // The whole part gets another colour, and the side keeps its own.
  await color(playground).fill("#ff0000");
  await wanted(playground, CASE.replace("0.86, 0.45, 0.2)", `1, 0, 0)${SIDE}`));
});

test("all that looks the same way as the side gets one colour", async ({ playground, page }) => {
  await open(playground, CASE.replace("(60, 40, 10)", "(60, 40, 10) | add(box(10, 10, 10, at=(-20, 0, 8)))"));
  await choice(playground, "All facing up").click();
  await color(playground).fill("#336699");
  await expect(playground.script).toContainText("| color(0.2, 0.4, 0.6, faces=top)");
  await expect(choice(playground, "All facing up")).toBeChecked();
  // From the front, the same words are about the front.
  await page.getByRole("region", { name: "3D view" }).focus();
  await playground.fit("1");
  const { x, y } = await playground.middle();
  await page.mouse.click(x + 60, y + 50);
  await expect(choice(playground, "All facing front")).toBeVisible();
  await expect(choice(playground, "This side")).toBeChecked();
});

test("a side without a name of its own says what a person can do", async ({ playground }) => {
  const twins = `units("mm")\ncase = box(60, 40, 10) | cut(box(10, 50, 10, at=(0, 0, 5)))\n`;
  await playground.work(twins, "case");
  await playground.fit("7");
  const { x, y } = await playground.middle();
  await playground.page.mouse.click(x + 200, y + 40);
  await expect(playground.properties).toContainText("Ask in the chat to color only this side");
  await expect(choice(playground, "This side")).toBeChecked();
  await expect(color(playground)).toBeDisabled();
  await wanted(playground, twins);
});

test("several parts and copies get snow on all that looks up, in one step", async ({ playground, page }) => {
  const scene = `units("mm")
rock = box(20, 20, 10) | color(0.5, 0.5, 0.5)
_tree = cone(5, 0, 20) | color(0, 0.5, 0.1)
tree = inst(_tree, at=[(30, 0, 0), (45, 0, 0)], name="tree")
`;
  await playground.work(scene, "rock");
  await page.getByRole("region", { name: "3D view" }).focus();
  await page.keyboard.press("a");
  await choice(playground, "Facing up").click();
  await color(playground).fill("#ffffff");
  const snow = " | color(1, 1, 1, faces=top)";
  await wanted(playground, scene.replace("0.5, 0.5, 0.5)", `0.5, 0.5, 0.5)${snow}`).replace("0.5, 0.1)", `0.5, 0.1)${snow}`));
  await expect(color(playground)).toHaveValue("#ffffff");
  await page.keyboard.press("ControlOrMeta+Z");
  await wanted(playground, scene);
});

test("a click beside the rim of a hole chooses the rim, and not the part behind it", async ({ playground, page }) => {
  const script = `units("mm")
plate = box(60, 40, 10) | cut(cyl(8, 20))
under = box(50, 30, 2, at=(0, 0, -12))
`;
  await playground.work(script, "plate");
  await playground.fit("7");
  const { x, y } = await playground.middle();
  const { width } = (await page.locator("canvas").boundingBox())!;
  const scale = (width * 0.896) / 60;
  // Three points into the hole, away from the handles.
  const inside = (8 * scale - 3) * Math.SQRT1_2;
  await page.mouse.click(x - inside, y + inside);
  await expect(playground.properties.getByRole("heading")).toHaveText("plate cut edge");
  // The middle of the hole is still the part behind it.
  await page.mouse.click(x - inside / 2, y + inside / 2);
  await expect(playground.properties.getByRole("heading")).toHaveText("under");
});
