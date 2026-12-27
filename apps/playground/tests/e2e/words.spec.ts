/** What the scene says can be changed in the panel: the words of a sign, and a value where the list has it. */
import { drop } from "./dropping.ts";
import { expect, type Playground, test } from "./playground.ts";

const CHART = `units("mm")
rows = [["May", 29], ["Jun", 31], ["Jul", 44]]
k = 10
def spot(i) = (i - 1) * 100
def bar(i) = box(70, 70, rows[i][1] * k, z0=0) | move(spot(i), 0, 0)
def value(i) = text3d("" + rows[i][1], 30, 8) | rot(90, 0, 0) | move(spot(i), -20, rows[i][1] * k + 19)
bar_1 = bar(0)
bar_2 = bar(1)
bar_3 = bar(2)
value_1 = value(0)
value_2 = value(1)
value_3 = value(2)
`;
const VASE = `units("mm")
_name = text3d("Ana", 12, 4) | rot(90, 0, 0) | move(0, -28, 40)
vase = cyl(30, 90, z0=0) | cut(_name)
`;
const field = (playground: Playground, name: string) => playground.properties.getByLabel(name, { exact: true });
const wanted = (playground: Playground, script: string) => expect.poll(async () => (await playground.script.locator(".cm-line").allTextContents()).join("\n")).toBe(script);

test("June gets another value from its number, and its bar goes with it", async ({ playground, page }) => {
  await playground.work(CHART, "value_2");
  const text = field(playground, "text3d text");
  await expect(text).toHaveValue("31");
  await expect(text).toHaveAccessibleDescription("with bar_2");
  await text.fill("48");
  await page.keyboard.press("Enter");
  const after = CHART.replace('"Jun", 31', '"Jun", 48');
  await wanted(playground, after);
  await playground.parts.getByRole("button", { name: "bar_2", exact: true }).click();
  await expect(playground.properties).toContainText("70 × 70 × 480 mm");
  await page.keyboard.press("ControlOrMeta+Z");
  await wanted(playground, CHART);
  await expect(playground.properties).toContainText("70 × 70 × 310 mm");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await wanted(playground, after);
  await page.reload();
  await playground.parts.first().waitFor();
  await wanted(playground, after);
});

test("the name that is cut in a vase changes while somebody writes, and Escape brings the old one back", async ({ playground, page }) => {
  await playground.work(VASE, "vase");
  const text = field(playground, "text3d text");
  await expect(text).toHaveValue("Ana");
  await text.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Avó");
  await wanted(playground, VASE.replace("Ana", "Avó"));
  await page.keyboard.press("Escape");
  await wanted(playground, VASE);
  await expect(text).toHaveValue("Ana");
  await expect(text).not.toBeFocused();

  // Without words there is nothing to cut.
  await text.fill("");
  await page.keyboard.press("Enter");
  await wanted(playground, VASE);
  await text.fill("Avó");
  await page.keyboard.press("Enter");
  await wanted(playground, VASE.replace("Ana", "Avó"));
  await expect(playground.scriptError).toBeHidden();
  // All the letters were one change.
  await playground.middle().then(({ x, y }) => page.mouse.move(x, y));
  await page.keyboard.press("ControlOrMeta+Z");
  await wanted(playground, VASE);
});

test("a value of a file is there with the name of the file, and stays as it is", async ({ playground, page }) => {
  await playground.replaceScript(CHART.replace(/^rows = .*$/m, 'rows = load_csv("months.csv", header=true)'));
  await drop(page, { name: "months.csv", body: "month,value\nMay,29\nJun,31\nJul,44\n" });
  await playground.parts.getByRole("button", { name: "value_2", exact: true }).click();
  const text = field(playground, "text3d text");
  await expect(text).toHaveValue("31");
  await expect(text).toBeDisabled();
  await expect(text).toHaveAccessibleDescription("from months.csv");
});
