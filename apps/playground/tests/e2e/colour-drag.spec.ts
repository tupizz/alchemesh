/** A colour that somebody drags: the card paints every tone, and the engine makes the last one. */
import type { Locator, Page } from "@playwright/test";
import { loseAndWait, LOSSES } from "./card.ts";
import { engineRests, withCount, withWholeShapes, workOf } from "./engine-work.ts";
import { hold, isHeld, letGo, withGate } from "./held-engine.ts";
import { Picture } from "./picture.ts";
import { expect, type Playground, test as base } from "./playground.ts";

const test = base.extend<{ counted: void }>({
  counted: [
    async ({ page }, use) => {
      await withWholeShapes(page);
      await withCount(page);
      await withGate(page);
      await use();
    },
    { auto: true },
  ],
});

const text = (page: Page) => page.locator(".cm-line").evaluateAll((lines) => lines.map(({ textContent }) => textContent).join("\n"));
const field = (playground: Playground, name = "Color") => playground.properties.getByLabel(name, { exact: true });
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });

/** The picker of the system is open, and the pointer goes over these colours, one in each frame. */
const over = (picker: Locator, colors: string[]) =>
  picker.evaluate(async (input: HTMLInputElement, all) => {
    const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
    for (const value of all) {
      set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise(requestAnimationFrame);
    }
  }, colors);
const letGoOf = (picker: Locator) => picker.evaluate((input) => void input.dispatchEvent(new Event("change", { bubbles: true })));

/** From one tone to another in 30 steps. */
const tones = (from: [number, number, number], to: [number, number, number]) =>
  Array.from({ length: 30 }, (_, i) => `#${from.map((value, k) => Math.round(value + ((to[k] - value) * i) / 29).toString(16).padStart(2, "0")).join("")}`);
const TO_BLUE = tones([200, 60, 40], [32, 64, 208]);

type Colour = [red: number, green: number, blue: number];
const isBlue = ([red, , blue]: Colour) => blue > red * 1.6;
const isRed = ([red, , blue]: Colour) => red > blue * 1.6;
/** Where two pictures differ by more than one level of 255. The browser rounds the corners of the view, and not always the same way. */
const RIM = 8;
const apart = (a: Picture, b: Picture) => a.unlike(b, 1).filter(([x, y]) => x >= RIM && x < a.width - RIM && y >= RIM && y < a.height - RIM);
/** The colour at a place of the view, as parts of its width and height. */
const seen = async (page: Page, x = 0.5, y = 0.5) => (await Picture.take(page)).colour(x, y);
const shows = (page: Page, is: (colour: Colour) => boolean, x?: number, y?: number) => expect.poll(async () => is(await seen(page, x, y))).toBe(true);

async function open(playground: Playground, script: string, part: string, view: "7" | "1" = "7"): Promise<void> {
  await playground.open();
  await playground.work(script, part);
  await playground.fit(view);
  await playground.page.mouse.move(5, 5);
  await engineRests(playground.page);
}

const RED = "color(0.8, 0.2, 0.2)";
const HOLES = `units("mm")
plate = box(300, 200, 6, z0=0) | cut(cyl(3, 20, segs=32), at=[(12*i-138, 12*j-90, 0) for i in range(24) for j in range(16)]) | ${RED}
`;
const CASE = `units("mm")
case = box(60, 40, 10) | ${RED}
`;
const ANA = `units("m")
ana = person(skin=(0.8, 0.5, 0.4), top=(0.8, 0.1, 0.1), trousers=(0.1, 0.1, 0.1))
`;

/** Beside the handles, which are over the middle. */
const BESIDE = [0.6, 0.4] as const;

for (const [what, script, part, name, choose] of [
  ["a whole part", HOLES, "plate", "Color", async () => {}],
  ["one side", CASE, "case", "Color", async (playground: Playground) => {
    const { x, y } = await playground.middle();
    await playground.page.mouse.click(x + 60, y + 40);
    await expect(playground.properties.getByRole("radio", { name: "This side", exact: true })).toBeChecked();
    await expect(field(playground)).toBeEnabled();
  }],
  ["all that looks up in two parts", `${CASE}lid = box(60, 40, 10) | ${RED} | move(0, 60, 0)\n`, "case", "Color", async (playground: Playground) => {
    await playground.parts.getByRole("button", { name: "lid", exact: true }).click({ modifiers: ["ControlOrMeta"] });
    await playground.properties.getByText("Facing up").click();
  }],
  ["the top of a person", ANA, "ana", "Top", async () => {}],
] as const) {
  test(`the engine runs once for the colour of ${what}, when the hand lets go`, async ({ playground, page }) => {
    await open(playground, script, part);
    await choose(playground);
    const before = await text(page);
    const passing = await workOf(page, () => over(field(playground, name), TO_BLUE));
    expect(passing.runs).toBe(0);
    expect(passing.tints).toBe(1);
    await expect(field(playground, name)).toHaveValue("#2040d0");
    const painted = await Picture.take(page);

    const end = await workOf(page, () => letGoOf(field(playground, name)));
    expect(end.runs).toBe(1);
    // The whole gesture brings the meshes twice: for the first tone and for the last one.
    expect(passing.bytes).toBeLessThanOrEqual(end.bytes);
    expect(apart(painted, await Picture.take(page))).toEqual([]);
    await expect(field(playground, name)).toHaveValue("#2040d0");

    expect(await text(page)).not.toBe(before);
    await undo(page).click();
    expect(await text(page)).toBe(before);
    await expect(undo(page)).toBeEnabled();
  });
}

for (const [what, script, part, name = "Color"] of [
  ["glass", 'units("mm")\nfloor = box(200, 200, 2, z0=-2) | color(0.9, 0.7, 0.2)\nvase = cyl(30, 60) | mat("glass", color=(0.8, 0.2, 0.2), transmission=0.9, roughness=0.05)\n', "vase"],
  ["brass", 'units("mm")\nbell = sphere(30) | mat("brass", color=(0.86, 0.66, 0.32), metallic=1, roughness=0.25)\n', "bell"],
  ["a part without a colour", 'units("mm")\nblock = box(60, 40, 20) | bevel(sharp, 2, segs=3)\n', "block"],
  ["a part that another one is made from", `units("mm")\nrod = cyl(10, 40) | ${RED}\nrow = rod | move(30, 0, 0)\nplate = box(80, 40, 6, at=(0, 50, 0)) | cut(rod | move(0, 50, 0))\n`, "rod"],
  ["the skin of a person", ANA, "ana", "Skin"],
] as const) {
  test(`the tones of ${what} are the ones of the engine`, async ({ playground, page }) => {
    await open(playground, script, part, "1");
    const before = await Picture.take(page);
    expect((await workOf(page, () => over(field(playground, name), TO_BLUE))).runs).toBe(0);
    const painted = await Picture.take(page);
    expect(painted.unlike(before).length).toBeGreaterThan(500);
    expect((await workOf(page, () => letGoOf(field(playground, name)))).runs).toBe(1);
    expect(apart(painted, await Picture.take(page))).toEqual([]);
  });
}

test("the brows go with the hair and the skin, which only the engine can mix", async ({ playground, page }) => {
  await open(playground, ANA.replace("top=", "hair=(0.8, 0.1, 0.1), top="), "ana", "1");
  const passing = await workOf(page, () => over(field(playground, "Hair"), TO_BLUE));
  expect(passing.runs).toBeGreaterThan(0);
  const shown = await Picture.take(page);
  await workOf(page, () => letGoOf(field(playground, "Hair")));
  expect(apart(shown, await Picture.take(page))).toEqual([]);
});

test("Escape in the picker brings the colour of before back, and the engine hears nothing of it", async ({ playground, page }) => {
  await open(playground, HOLES, "plate");
  const before = await Picture.take(page);
  const work = await workOf(page, async () => {
    await over(field(playground), TO_BLUE);
    await shows(page, isBlue, ...BESIDE);
    // The picker closes with the colour that it opened with, and there is no change to tell.
    await over(field(playground), ["#cc3333"]);
  });
  expect(work.runs).toBe(0);
  expect(apart(before, await Picture.take(page))).toEqual([]);
  expect(await text(page)).toBe(HOLES);
});

test("undo in the middle takes the whole drag back, on the part and in the panel", async ({ playground, page }) => {
  await open(playground, HOLES, "plate");
  const before = await Picture.take(page);
  await over(field(playground), TO_BLUE);
  await shows(page, isBlue, ...BESIDE);
  await undo(page).click();
  await engineRests(page);
  expect(await text(page)).toBe(HOLES);
  await expect(field(playground)).toHaveValue("#cc3333");
  expect(apart(before, await Picture.take(page))).toEqual([]);
});

test("a picker that says only the last colour asks for nothing but the scene", async ({ playground, page }) => {
  await open(playground, CASE, "case");
  const work = await workOf(page, () =>
    field(playground).evaluate((input: HTMLInputElement) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "#2040d0");
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }),
  );
  expect([work.runs, work.tints]).toEqual([1, 0]);
  await shows(page, isBlue, ...BESIDE);
});

test("a second colour before the scene of the first one goes on from there", async ({ playground, page }) => {
  await open(playground, CASE, "case");
  await over(field(playground), TO_BLUE);
  await hold(page, "run");
  await letGoOf(field(playground));
  await isHeld(page);
  await shows(page, isBlue, ...BESIDE);
  await over(field(playground), tones([32, 64, 208], [32, 200, 40]));
  await letGo(page);
  await engineRests(page);
  await shows(page, ([red, green, blue]) => green > 1.6 * red && green > 1.6 * blue, ...BESIDE);
  await letGoOf(field(playground));
  await engineRests(page);
  expect(await text(page)).toBe(CASE.replace("0.8, 0.2, 0.2", "0.125, 0.784, 0.157"));
  await undo(page).click();
  expect(await text(page)).toBe(CASE.replace("0.8, 0.2, 0.2", "0.125, 0.251, 0.816"));
  await engineRests(page);
  await shows(page, isBlue, ...BESIDE);
  await undo(page).click();
  expect(await text(page)).toBe(CASE);
  await engineRests(page);
  await shows(page, isRed, ...BESIDE);
});

const TWINS = `units("mm")
left = box(40, 40, 10, at=(-40, 0, 5)) | ${RED}
right = box(40, 40, 10, at=(40, 0, 5)) | ${RED}
`;
/** In the view from the top, away from the handles of either. */
const [LEFT, RIGHT] = [[0.3, 0.4], [0.7, 0.4]] as const;

test("a part that is chosen in the middle takes over, and the first one has its colour again", async ({ playground, page }) => {
  await open(playground, TWINS, "left");
  await over(field(playground), TO_BLUE);
  await shows(page, isBlue, ...LEFT);
  await playground.parts.getByRole("button", { name: "right", exact: true }).click();
  await over(field(playground), TO_BLUE);
  await shows(page, isBlue, ...RIGHT);
  await shows(page, isRed, ...LEFT);
  await letGoOf(field(playground));
  await engineRests(page);
  expect(await text(page)).toBe(TWINS.replace(/(right.*)0\.8, 0\.2, 0\.2/, "$10.125, 0.251, 0.816"));
});

test("of two parts with one shape only the chosen one gets the tone, in the view and in the list", async ({ playground, page }) => {
  await open(playground, TWINS.replace(/at=\(-?40, 0, 5\)/g, "at=(0, 0, 5)").replace(RED, `${RED} | move(-40, 0, 0)`).replace(/(right.*)/, "$1 | move(40, 0, 0)"), "right");
  const swatch = (name: string) => playground.parts.filter({ hasText: name }).locator(".swatch");
  await over(field(playground), TO_BLUE);
  await shows(page, isBlue, ...RIGHT);
  await shows(page, isRed, ...LEFT);
  await expect(swatch("right")).toHaveCSS("background-color", "rgb(32, 64, 208)");
  await expect(swatch("left")).toHaveCSS("background-color", "rgb(204, 51, 51)");
});

test("a message to Claude in the middle takes the tone back, and the answer stays", async ({ playground, page, claude }) => {
  await open(playground, TWINS, "left");
  claude.willAnswer({ blocks: [{ tool: "edit_script", input: { old_text: "right = box(40, 40, 10", new_text: "right = box(40, 40, 30" } }], holdAfter: "right = box(40, 40, 30" }, { blocks: [{ text: "Taller." }] });
  await over(field(playground), TO_BLUE);
  await shows(page, isBlue, ...LEFT);
  await playground.ask("Make the right one taller");
  await playground.giveKey();
  await claude.held;
  await expect(field(playground)).toBeDisabled();
  await over(field(playground), tones([200, 60, 40], [32, 200, 40]));
  claude.resume();
  await expect(playground.conversation).toContainText("Taller.");
  await expect(playground.send).toBeVisible();
  await engineRests(page);
  expect(await text(page)).toBe(TWINS.replace("right = box(40, 40, 10", "right = box(40, 40, 30"));
  await shows(page, isRed, ...LEFT);
});

test("a scene goes on playing under the tones", async ({ playground, page }) => {
  // Without a graphics card a picture of a scene that plays takes four seconds, and each tone a third of one.
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 900, height: 500 });
  await open(playground, `units("mm")\nt = animate(0, 1, seconds=120)\nplate = box(200, 200, 6) | ${RED}\npin = cyl(5, 30) | move(100 * t, 60, 0)\n`, "plate");
  const second = async () => Number(await page.getByRole("slider", { name: "Time" }).inputValue());
  const before = await second();
  expect((await workOf(page, () => over(field(playground), TO_BLUE.slice(-8)))).runs).toBe(0);
  await shows(page, isBlue, ...BESIDE);
  const during = await second();
  expect(during).toBeGreaterThan(before);
  await letGoOf(field(playground));
  await engineRests(page);
  await expect.poll(second).toBeGreaterThan(during);
  await shows(page, isBlue, ...BESIDE);
});

test("with an error in the script the colour gets into its line, and the view waits for the repair", async ({ playground, page }) => {
  await open(playground, CASE, "case");
  await page.locator(".cm-line").last().click();
  await page.keyboard.type("oops = nothing(1)");
  await expect(playground.scriptError).toBeVisible();
  await playground.parts.getByRole("button", { name: "case", exact: true }).click();
  await over(field(playground), TO_BLUE);
  await letGoOf(field(playground));
  await engineRests(page);
  await expect(playground.scriptError).toBeVisible();
  expect(await text(page)).toBe(`${CASE.replace("0.8, 0.2, 0.2", "0.125, 0.251, 0.816")}oops = nothing(1)`);
  await page.locator(".cm-line").last().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Backspace");
  await expect(playground.scriptError).toBeHidden();
  await shows(page, isBlue, ...BESIDE);
});

test("another shading and a lost graphics card in the middle keep the tone", async ({ playground, page }) => {
  await open(playground, CASE, "case");
  await over(field(playground), TO_BLUE);
  await shows(page, isBlue, ...BESIDE);
  await page.getByRole("radio", { name: "Solid" }).click();
  await shows(page, isBlue, ...BESIDE);
  await loseAndWait(page, LOSSES["loses its memory"]);
  await shows(page, isBlue, ...BESIDE);
});
