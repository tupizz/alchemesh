/** The graphics card moves the skin of people. What it cannot do is done as before, and nobody sees which of the two it was. */
import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, Playground, test } from "./playground.ts";

const SCENE = `units("m")
ana = person(top=(0.9, 0, 0), moves=[("walk", (1.5, 0, 0)), ("wave", 2)])
leo = person(at=(0.4, 1.2, 0), turn=20, top=(0, 0.2, 0.9), moves=[("sit", 2)])
floor = box(6, 6, 0.1, z0=-0.1)
`;
const isRed = (r: number, g: number, b: number) => r > 100 && g < r / 2.5 && b < r / 2.5;
const isBlue = (r: number, g: number, b: number) => b > 70 && r < b / 2.5 && g < b / 1.5;

/** Cards that cannot move a skin: one says so, and the other finds out when it gets the program. */
const cards = {
  "has no room for the bones": () => {
    const { getParameter } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.getParameter = function (what) {
      return what === WebGL2RenderingContext.MAX_VERTEX_TEXTURE_IMAGE_UNITS ? 0 : getParameter.call(this, what);
    };
  },
  "refuses the program": () => {
    const { shaderSource } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.shaderSource = function (shader, source) {
      if (source.includes("#define USE_SKINNING")) Object.assign(globalThis, { refused: true });
      shaderSource.call(this, shader, source.includes("#define USE_SKINNING") ? `${source}\nno program` : source);
    };
  },
};

/** Notes the largest list of numbers that goes to the card after this. */
const weigh = (page: Page) =>
  page.evaluate(() => {
    const sent = { most: 0 };
    Object.assign(globalThis, { sent });
    for (const name of ["bufferData", "bufferSubData"] as const) {
      const send = WebGL2RenderingContext.prototype[name] as (...all: unknown[]) => void;
      Object.assign(WebGL2RenderingContext.prototype, {
        [name](...all: unknown[]) {
          for (const one of all) if (ArrayBuffer.isView(one)) sent.most = Math.max(sent.most, one.byteLength);
          send.apply(this, all);
        },
      });
    }
  });
const heaviest = (page: Page) => page.evaluate(() => (globalThis as unknown as { sent: { most: number } }).sent.most);

async function pause(playground: Playground, script: string) {
  await playground.replaceScript(script);
  await playground.page.getByRole("button", { name: "Pause", exact: true }).click();
  return playground.page.getByRole("slider", { name: "Time" });
}

/** The same scene at some moments and in each look, also from so far away that it has fewer triangles. */
async function pictures(playground: Playground): Promise<Record<string, Picture>> {
  const { page } = playground;
  const time = await pause(playground, SCENE);
  const all: Record<string, Picture> = {};
  const take = async (name: string) => {
    await playground.cameraStops();
    all[name] = await Picture.take(page);
  };
  await playground.parts.getByRole("button", { name: "ana", exact: true }).click();
  await playground.fit();
  for (const second of ["0", "0.9", "2.4"]) {
    await time.fill(second);
    await take(`second ${second}, selected`);
  }
  for (const look of ["Wireframe", "Solid", "Material"]) {
    await page.getByRole("radio", { name: look, exact: true }).click();
    await time.fill(look === "Solid" ? "1.2" : "2.2");
    await take(look);
  }
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 100);
  await page.waitForTimeout(1500);
  await time.fill("1.4");
  await take("far away");
  return all;
}

test("a card that cannot move a skin shows the same people", async ({ playground, page, context }) => {
  test.setTimeout(240_000);
  const usual = await pictures(playground);
  for (const name of ["second 0.9, selected", "Material"]) {
    expect(usual[name].find(isRed).length, name).toBeGreaterThan(300);
    expect(usual[name].find(isBlue).length, name).toBeGreaterThan(300);
  }
  for (const [what, card] of Object.entries(cards)) {
    const other = await context.newPage();
    await other.addInitScript(card);
    const there = new Playground(other);
    await there.open();
    const theirs = await pictures(there);
    if (what === "refuses the program") expect(await other.evaluate(() => "refused" in globalThis)).toBe(true);
    for (const [name, picture] of Object.entries(usual)) expect(picture.apart(theirs[name], 6), `${name}, on a card that ${what}`).toBeLessThan(6);
    await other.close();
  }
  await page.close();
});

test("the points of the people stay on the card while they move", async ({ playground, page }) => {
  await playground.replaceScript(SCENE);
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await playground.cameraStops();
  // The first photo of a scene also sends some.
  await page.waitForTimeout(2000);
  await weigh(page);
  const time = page.getByRole("slider", { name: "Time" });
  const before = await time.inputValue();
  await expect.poll(() => time.inputValue()).not.toBe(before);
  await page.waitForTimeout(1500);
  // Each person has more than 40,000 points of 12 bytes.
  expect(await heaviest(page)).toBeLessThan(20_000);
});

test("a click finds the raised hand of someone who waves", async ({ playground, page }) => {
  const time = await pause(playground, 'units("m")\nana = person(top=(0.9, 0, 0), moves=[("wave", 2)])\n');
  await playground.parts.getByRole("button", { name: "ana", exact: true }).click();
  await page.keyboard.press("Escape");
  await playground.fit("1");
  await time.fill("0");
  await playground.cameraStops();
  const before = await Picture.take(page);
  await time.fill("1");
  await playground.cameraStops();
  const now = await Picture.take(page);
  /** The places where the hand is now, and where nothing was at all, also not near. */
  const isEmpty = (column: number, row: number) => {
    const [r, g, b] = before.point(column, row);
    return Math.max(r, g, b) - Math.min(r, g, b) < 14;
  };
  const raised = now.find((r, g, b) => r > 90 && r > g + 20 && g > b).filter(([column, row]) => [-14, 0, 14].every((x) => [-14, 0, 14].every((y) => isEmpty(column + x, row + y))));
  expect(raised.length).toBeGreaterThan(20);
  // One in the middle of them, and not on the outline
  const [column, row] = raised[Math.floor(raised.length / 2)];
  const { x, y, width, height } = (await page.locator("canvas").boundingBox())!;
  const at = [x + ((column + 0.5) / now.width) * width, y + ((row + 0.5) / now.height) * height] as const;
  await time.fill("0");
  await playground.cameraStops();
  await page.mouse.click(...at);
  await expect(playground.properties).toBeHidden();
  await time.fill("1");
  await playground.cameraStops();
  await page.mouse.click(...at);
  await expect(playground.properties).toContainText("ana");
});

test("copies of someone who moves are where two people would be, also after there was only one", async ({ playground, page }) => {
  /** Someone who starts at `x` and walks a metre. */
  const ana = (x: number) => `person(top=(0.9, 0, 0), at=(${x}, 0, 0), moves=[("walk", (${x + 1}, 0, 0)), ("wave", 2)])`;
  // The scenes wait at their start.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const take = async (script: string, names: string[], row = names[0]) => {
    await playground.replaceScript(`units("m")\n${script}\n`);
    await expect(playground.partNames).toHaveText(names);
    // The keys go to the view, and not to the script or the time.
    await playground.parts.getByRole("button", { name: row, exact: true }).click();
    await page.keyboard.press("Escape");
    await playground.fit("1");
    await page.getByRole("slider", { name: "Time" }).fill("1.1");
    await playground.cameraStops();
    return Picture.take(page);
  };
  const two = await take(`ana = ${ana(0)}\nleo = ${ana(1)}`, ["ana", "leo"]);
  await take(`ana = ${ana(0)}`, ["ana"]);
  const copies = await take(`_ana = ${ana(0)}\ninst(_ana, at=[(0, 0, 0), (1, 0, 0)], name="crowd")`, ["crowd copies"], "crowd copies ×2");
  expect(copies.find(isRed).length).toBeGreaterThan(600);
  expect(copies.apart(two, 6)).toBeLessThan(6);
  const one = await take(`ana = ${ana(0)}`, ["ana"]);
  expect(one.find(isRed).length).toBeGreaterThan(300);
});
