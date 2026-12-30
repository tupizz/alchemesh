/** The letters of font="round" and font="plain": the page gets each file with the first script that names it. */
import { expect, test } from "./playground.ts";

/** The names that the build gives to the two files. */
const FILES = /\/(round|plain)[^/]*\.ttf/;
const sign = (font: string, text = "Ana & Zo\u00eb") => `units("mm")\nsign = text3d("${text}", 20, 3, font="${font}")\n`;

test("the page gets a font only when a script names it, and once", async ({ playground, page }) => {
  const files: string[] = [];
  page.on("request", (request) => FILES.test(request.url()) && files.push(FILES.exec(request.url())![1]));
  await playground.replaceScript('units("mm")\nold = text3d("ANA", 20, 3)\n');
  await expect(playground.partNames).toHaveText(["old"]);
  expect(files).toEqual([]);

  await playground.replaceScript(sign("round"));
  await expect(playground.partNames).toHaveText(["sign"]);
  expect(files).toEqual(["round"]);
  await playground.parts.getByRole("button", { name: "sign", exact: true }).click();
  await expect(playground.properties).toContainText("Closed");

  await playground.replaceScript(`${sign("round")}b = text3d("Bo", 20, 3, font="plain") | move(0, 40, 0)\n`);
  await expect(playground.partNames).toHaveText(["b", "sign"]);
  expect(files).toEqual(["round", "plain"]);
});

test("letters and a person come to the same script", async ({ playground }) => {
  await playground.replaceScript('ana = person()\nname = text3d("Ana", 0.2, 0.05, font="round") | move(0, 0, 2)\n');
  await expect(playground.partNames).toHaveText(["ana", "name"]);
  await expect(playground.scriptError).toBeHidden();
});

test("a letter that the font does not have is named at the line of the text", async ({ playground }) => {
  await playground.replaceScript(sign("round", "\u015ei\u015fli"));
  await expect(playground.scriptError).toContainText("\u015e");
  await playground.replaceScript(sign("plain", "\u015ei\u015fli"));
  await expect(playground.partNames).toHaveText(["sign"]);
});

test("a page that cannot get the letters says so, keeps the scene, and tries again with the next script", async ({ playground, page }) => {
  await page.route(FILES, (route) => route.abort());
  await playground.replaceScript("floor = box(4, 4, 0.1)\n");
  await expect(playground.partNames).toHaveText(["floor"]);
  await playground.replaceScript(sign("round"));
  await expect(playground.scriptError).toContainText("letters of this font did not arrive");
  await expect(playground.partNames).toHaveText(["floor"]);

  await page.unroute(FILES);
  await playground.replaceScript(sign("round", "Bo"));
  await expect(playground.partNames).toHaveText(["sign"]);
});
