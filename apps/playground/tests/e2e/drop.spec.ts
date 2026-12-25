import { readFile } from "node:fs/promises";
import { drop, hold, LOGO } from "./dropping.ts";
import { ENDLESS, expect, Playground, test } from "./playground.ts";

const LAUNCH = new URL("../../../../assets/launch/", import.meta.url);
const SALES = "Month;Sales\nJan;1.200,50\nFeb;800,00\nMar;2.000,00\n";
const STOOL = "stool = cyl(150, 20)\n";

test("a model lands beside the scene, in a place of its own", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  const letGo = await hold(page, { name: "steel flange.glb", body: await readFile(new URL("01_steel_flange.glb", LAUNCH)) });
  await expect(page.getByText("Drop to add")).toBeVisible();
  await letGo();
  await expect(page.getByText("Drop to add")).toBeHidden();
  await expect(playground.partNames).toHaveText(["steel_flange", "stool"]);
  await expect(playground.script).toContainText('steel_flange = load("steel flange.glb")');
  await expect(playground.properties).toContainText("steel_flange");
});

test("the engine that takes the place of a stopped one has the files too", async ({ playground, page }) => {
  await playground.replaceScript("");
  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(playground.partNames).toHaveText(["logo"]);
  const script = await playground.script.innerText();
  await playground.replaceScript(`${script}\n${ENDLESS}`);
  await playground.stopCalculating.click();
  await playground.replaceScript('sign = load("logo.svg")\n');
  await expect(playground.partNames).toHaveText(["sign"]);
  await expect(playground.scriptError).toBeHidden();
});

test("a logo and a table become parts, one after the other, and each is one step to undo", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "logo.svg", body: LOGO }, { name: "sales.csv", body: SALES });
  await expect(playground.partNames).toHaveText(["logo", "sales", "stool"]);
  await expect(playground.scriptError).toBeHidden();
  await playground.middle().then(({ x, y }) => page.mouse.move(x, y));
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.partNames).toHaveText(["stool"]);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(playground.partNames).toHaveText(["logo", "stool"]);
});

test("two different files with one name, right after each other, both stay", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "logo.svg", body: LOGO });
  await drop(page, { name: "logo.svg", body: LOGO.replace("M30 20V40H70V20Z", "") });
  await expect(playground.partNames).toHaveCount(3);
  await expect(playground.scriptError).toBeHidden();
  await expect(playground.script).toContainText('load("logo.svg")');
  await expect(playground.script).toContainText('load("logo-2.svg")');
});

test("a file over the script goes in the scene, and not in the middle of a line", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await playground.script.click();
  await drop(page, { name: "sales.csv", body: SALES });
  await expect(playground.partNames).toHaveText(["sales", "stool"]);
  await expect(playground.script).not.toContainText("Month");
});

test("what no script can use says why, and changes nothing", async ({ playground, page }) => {
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["stool"]);
  await drop(page, { name: "notes.txt", body: "hello" }, { name: "broken.glb", body: "hello" }, { name: "people.csv", body: "Name\nAna\nBo\n" });
  const alerts = playground.conversation.getByRole("alert");
  await expect(alerts).toHaveCount(3);
  await expect(alerts.nth(0)).toContainText("notes.txt: drop a model");
  await expect(alerts.nth(1)).toContainText("broken.glb: ");
  await expect(alerts.nth(2)).toContainText("people.csv: no column of this table has only numbers.");
  await expect(playground.script).toHaveText(STOOL.trim());
});

test("a link has only the script: whoever sends it reads so, and whoever opens it is asked for the file", async ({ playground, page, browser }) => {
  await playground.replaceScript("");
  await drop(page, { name: "logo.svg", body: LOGO });
  await expect(playground.partNames).toHaveText(["logo"]);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(playground.conversation.getByRole("alert")).toContainText("Who opens the link does not get logo.svg.");
  await expect(page).toHaveURL(/#s=/);

  const context = await browser.newContext();
  const theirs = await context.newPage();
  const friend = new Playground(theirs);
  await friend.appear(page.url());
  await expect(friend.scriptError).toContainText("This page does not have logo.svg. Drop it here.");
  const before = await friend.script.textContent();
  await drop(theirs, { name: "logo.svg", body: LOGO });
  await expect(friend.partNames).toHaveText(["logo"]);
  await expect(friend.scriptError).toBeHidden();
  expect(await friend.script.textContent()).toBe(before);
  await context.close();
});
