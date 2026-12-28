/** What the model gets when it looks: the scene as the page draws it, wherever the person is. */
import type { Page } from "@playwright/test";
import { holdAt, squares } from "./dropping.ts";
import type { FakeClaude } from "./fake-claude.ts";
import { Picture } from "./picture.ts";
import { expect, type Playground, slowDown, test } from "./playground.ts";

const BLOCK = 'units("mm")\nblock = box(40, 40, 120, z0=0) | mat("red", color=(0.8, 0.05, 0.05), roughness=0.9)\n';
const RED = 'mat("red", color=(0.8, 0.05, 0.05), roughness=0.9)';
const BLUE = 'mat("blue", color=(0.05, 0.05, 0.8), roughness=0.9)';
const isRed = ([red, green]: number[]) => red > green * 2 + 40;
/** Something as thin as a point of the picture mixes with what is behind it. */
const isReddish = ([red, green]: number[]) => red > green + 20;
const isBlue = ([red, , blue]: number[]) => blue > red * 2 + 40;

interface Seen {
  picture: Picture | null;
  words: string;
  failed: boolean;
}

type Look = { view: string; part?: string };

// A test with many looks stops the clock of the page. On a busy machine one look can take seconds, and the page then
// asks the engine for the next ones. That has a test of its own.

/** The model looks once for each input, and then says that it did. */
async function look(playground: Playground, claude: FakeClaude, ...inputs: Look[]): Promise<Seen[]> {
  return ask(playground, claude, "I looked.", inputs, () => playground.giveKey());
}

async function lookAgain(playground: Playground, claude: FakeClaude, ...inputs: Look[]): Promise<Seen[]> {
  return ask(playground, claude, "I looked again.", inputs);
}

async function ask(playground: Playground, claude: FakeClaude, answer: string, inputs: Look[], then?: () => Promise<void>): Promise<Seen[]> {
  claude.willAnswer({ blocks: inputs.map((input) => ({ tool: "look", input })) }, { blocks: [{ text: answer }] });
  await playground.ask("What do you see?");
  await then?.();
  // Without a graphics card the browser needs many seconds to come back from a crash, and the page stands still.
  await expect(playground.conversation).toContainText(answer, { timeout: 45_000 });
  const results = claude.received.at(-1)!.body.messages.at(-1)!.content;
  return Promise.all(
    results.map(async ({ content, is_error }) => {
      const blocks = typeof content === "string" ? [{ type: "text", text: content }] : (content as { type: string; text?: string; source?: { data: string } }[]);
      const image = blocks.find(({ type }) => type === "image");
      return {
        picture: image ? await Picture.decode(playground.page, image.source!.data) : null,
        words: blocks.flatMap(({ text }) => text ?? []).join("\n"),
        failed: is_error === true,
      };
    }),
  );
}

const redRows = (picture: Picture, x = 0.5) => picture.rows(x, isRed).length / picture.height;
const setOf = (page: Page, name: "Solid" | "Material") => page.getByRole("radio", { name }).click();

test("the model sees the scene in the light of the page, and the view of the person stays as it is", async ({ playground, page, claude }) => {
  await playground.work(BLOCK, "block");
  await setOf(page, "Solid");
  await playground.fit("7");
  // The ring of the focus is in the picture too.
  await playground.message.focus();
  const before = await Picture.take(page);
  const [front, right] = await look(playground, claude, { view: "front" }, { view: "right" });

  expect(redRows(front.picture!)).toBeGreaterThan(0.75);
  expect(front.picture!.light(0.5, 0.5)).toBeGreaterThan(right.picture!.light(0.5, 0.5) * 1.3);
  // The bright room, where nothing shows what is selected. The person has the dark one.
  for (const x of [0.03, 0.97]) expect(front.picture!.light(x, 0.9)).toBeGreaterThan(150);
  expect(before.light(0.03, 0.9)).toBeLessThan(110);
  const isOutline = ([red, green, blue]: number[]) => red > 200 && green > 90 && green < 190 && blue < 90;
  expect(Array.from({ length: 100 }, (_, i) => front.picture!.rows(i / 100, isOutline).length).reduce((sum, rows) => sum + rows)).toBe(0);

  await playground.message.focus();
  await playground.cameraStops();
  expect((await Picture.take(page)).difference(before)).toBeLessThan(8);
});

test("the model sees a part that the person hid", async ({ playground, page, claude }) => {
  await playground.work(BLOCK, "block");
  await page.getByRole("button", { name: "Hide block" }).click();
  const [front] = await look(playground, claude, { view: "front" });
  expect(redRows(front.picture!)).toBeGreaterThan(0.75);
  await expect(page.getByRole("button", { name: "Show block" })).toBeVisible();
});

test("four views come in one picture", async ({ playground, claude }) => {
  await playground.work('units("mm")\na = box(40, 40, 40) | mat("red", color=(0.8, 0.05, 0.05))\nb = box(40, 40, 40) | move(60, 0, 0) | mat("blue", color=(0.05, 0.05, 0.8))\n', "a");
  const [{ picture }] = await look(playground, claude, { view: "quad" });
  // From the front the red one is at the left. From the right only the blue one can be seen.
  expect(isRed(picture!.colour(0.13, 0.25))).toBe(true);
  expect(isBlue(picture!.colour(0.37, 0.25))).toBe(true);
  expect(isBlue(picture!.colour(0.75, 0.25))).toBe(true);
  expect(isRed(picture!.colour(0.13, 0.75))).toBe(true);
  expect(isRed(picture!.colour(0.68, 0.75))).toBe(true);
  expect(isBlue(picture!.colour(0.84, 0.75))).toBe(true);
});

test("a part in a closed room is shown alone, and the answer says so", async ({ playground, claude }) => {
  // The needle is thinner than a line of a small picture, and the wall is far from the bead.
  await playground.work(
    `units("mm")
room = box(200, 200, 200, z0=0) | sub(box(190, 190, 190, z0=5)) | mat("plaster", color=(0.9, 0.9, 0.9))
ball = sphere(12) | move(0, 0, 60) | ${RED}
needle = cyl(0.5, 100) | move(50, 0, 100) | ${RED}
bead = sphere(2) | move(-50, 0, 60) | ${RED}
`,
    "ball",
  );
  await playground.stopClock();
  const [whole, ball, needle, bead, room] = await look(playground, claude, { view: "front" }, { view: "front", part: "ball" }, { view: "front", part: "needle" }, { view: "front", part: "bead" }, { view: "front", part: "room" });
  expect(redRows(whole.picture!)).toBe(0);
  expect(redRows(ball.picture!)).toBeGreaterThan(0.75);
  expect(isRed(needle.picture!.colour(0.5, 0.5, 3))).toBe(true);
  expect(redRows(bead.picture!)).toBeGreaterThan(0.75);
  for (const [name, { words }] of Object.entries({ ball, needle, bead })) expect(words).toContain(`hide ${name}`);
  expect(room.words).toBe("");
  await expect(playground.conversation).toContainText("Looked at ball");
});

test("a part in a tight tube or behind a curtain is shown alone, and one behind glass is not", async ({ playground, claude }) => {
  await playground.work(
    `units("mm")
sleeve = pipe(11, 10.2, 100) | mat("steel", color=(0.6, 0.6, 0.6))
shaft = cyl(10, 100) | ${RED}
curtain = sheet([[(300,-60,-50),(200,-60,-50)],[(300,-60,50),(200,-60,50)]], open=true) | mat("green", color=(0.2, 0.7, 0.2), double_sided=true)
chest = box(40, 40, 40) | move(250, 0, 0) | ${RED}
pane = box(100, 2, 100) | move(500, -60, 0) | mat("glass", color=(1, 1, 1), transmission=1, roughness=0)
vase = box(40, 40, 40) | move(500, 0, 0) | ${RED}
`,
    "shaft",
  );
  await playground.stopClock();
  const [shaft, chest, vase] = await look(playground, claude, { view: "iso", part: "shaft" }, { view: "front", part: "chest" }, { view: "front", part: "vase" });
  for (const { picture } of [shaft, chest, vase]) expect(isRed(picture!.colour(0.5, 0.5))).toBe(true);
  expect(shaft.words).toContain("hide shaft");
  expect(chest.words).toContain("hide chest");
  expect(vase.words).toBe("");
});

test("copies are in the picture, and every name of the engine finds them", async ({ playground, page, claude }) => {
  await playground.work(
    `units("mm")
_leg = box(20, 20, 60) | ${RED}
_arm = box(20, 20, 60) | ${BLUE}
seat = box(20, 20, 20) | move(0, 200, 0)
inst(_leg, at=[(0, 0, 0), (40, 0, 0), (80, 0, 0)], name="leg")
inst(_arm, at=[(400, 0, 0), (440, 0, 0)], name="leg_1")
`,
    "seat",
  );
  await playground.stopClock();
  const [whole, leg, one, arms, arm, none] = await look(playground, claude, { view: "front" }, { view: "iso", part: "leg" }, { view: "iso", part: "leg_2" }, { view: "iso", part: "leg_1" }, { view: "iso", part: "leg_1_1" }, { view: "iso", part: "leg_7" });
  const seen = ({ picture }: Seen, is: typeof isRed) => Array.from({ length: 100 }, (_, i) => picture!.rows((i + 0.5) / 100, is).length).reduce((sum, rows) => sum + rows) / 100 / picture!.height;
  expect(seen(whole, isRed)).toBeGreaterThan(0.003);
  expect(seen(whole, isBlue)).toBeGreaterThan(0.003);
  for (const red of [leg, one]) {
    expect(seen(red, isRed)).toBeGreaterThan(0.1);
    expect(red.words).toContain("all 3 copies of leg");
  }
  for (const blue of [arms, arm]) {
    expect(seen(blue, isBlue)).toBeGreaterThan(0.1);
    expect(blue.words).toContain("all 2 copies of leg_1");
  }
  expect(none).toMatchObject({ picture: null, failed: true });

  await page.evaluate(() => document.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
  const previews = await lookAgain(playground, claude, { view: "front", part: "leg" }, { view: "front", part: "leg_2" }, { view: "front", part: "leg_1" }, { view: "front", part: "leg_7" });
  expect(previews.map(({ failed }) => failed)).toEqual([false, false, false, true]);
  expect(isRed(previews[1].picture!.colour(0.5, 0.5))).toBe(true);
  expect(isBlue(previews[2].picture!.colour(0.5, 0.5))).toBe(true);
  // The engine can only draw one of them.
  for (const { words } of [previews[0], previews[1]]) expect(words).toContain("one of the 3 copies of leg");
  expect(previews[2].words).toContain("one of the 2 copies of leg_1");
});

const pointsOf = (picture: Picture, is: typeof isRed) => Array.from({ length: picture.width }, (_, i) => picture.rows((i + 0.5) / picture.width, is).length).reduce((sum, rows) => sum + rows);

/** Where a view is in the picture: its left, its top and its side. */
const WHOLE = [0, 0, 1] as const;
const LOWER_LEFT = [0, 0.5, 0.5] as const;

test("small parts that stand apart are in the picture, alone when others hide them", async ({ playground, claude }) => {
  const corners = (x: number, y: number) => `[(${x}, ${y}, 0), (-${x}, ${y}, 0), (${x}, -${y}, 0), (-${x}, -${y}, 0)]`;
  await playground.work(
    `units("mm")
plate = box(200, 200, 10)
_foot = sphere(2) | move(0, 0, -7) | ${RED}
inst(_foot, at=${corners(90, 90)}, name="feet")
_bolt = cyl(1.5, 14) | ${RED}
inst(_bolt, at=${corners(96, 96)}, name="bolts")
desk = box(1200, 600, 25) | move(2000, 0, 740)
_leg = cyl(20, 725) | move(2000, 0, 365) | ${RED}
inst(_leg, at=${corners(560, 260)}, name="legs")
_pad = cyl(18, 5) | move(2000, 0, 0) | ${RED}
inst(_pad, at=${corners(560, 260)}, name="pads")
`,
    "plate",
  );
  await playground.stopClock();
  const [feet, fourFeet, bolts, legs, pads] = await look(playground, claude, { view: "top", part: "feet" }, { view: "quad", part: "feet" }, { view: "top", part: "bolts" }, { view: "quad", part: "legs" }, { view: "front", part: "pads" });
  const edge = 0.5 / 1.12;
  /** Where the picture has something red, of the places of four things from the top. */
  const inCorners = ({ picture }: Seen, x: number, y: number, [left, top, side]: readonly [number, number, number] = WHOLE) =>
    [[x, y], [-x, y], [x, -y], [-x, -y]].map(([x, y]) => isRed(picture!.colour(left + side * (0.5 + x * edge), top + side * (0.5 + y * edge), 1)));
  const all = [true, true, true, true];
  expect(inCorners(feet, 90 / 92, 90 / 92)).toEqual(all);
  expect(inCorners(fourFeet, 90 / 92, 90 / 92, LOWER_LEFT)).toEqual(all);
  expect(inCorners(bolts, 96 / 97.5, 96 / 97.5)).toEqual(all);
  expect(inCorners(legs, 560 / 580, 260 / 580, LOWER_LEFT)).toEqual(all);
  const alone = (name: string) => `This shows all 4 copies of ${name}. Other parts hide ${name} from here, so it is shown alone.`;
  expect([feet, fourFeet, bolts, legs, pads].map(({ words }) => words)).toEqual([alone("feet"), alone("feet"), "This shows all 4 copies of bolts.", alone("legs"), "This shows all 4 copies of pads."]);
});

test("a thin line that a person sees in the picture is not called too thin", async ({ playground, claude }) => {
  // One point of the picture is 0.1 mm here, and 0.2 mm when there are four views.
  await playground.work(`units("mm")\nwire = cyl(0.05, 60) | ${RED}\nneedle = cyl(0.03, 60) | rot(50, 0, 40) | ${RED}\n`, "wire");
  await playground.stopClock();
  const seen = await look(playground, claude, { view: "front", part: "wire" }, { view: "front", part: "needle" }, { view: "quad", part: "needle" });
  expect(seen.map(({ words }) => words)).toEqual(["", "", ""]);
  expect(seen[0].picture!.rows(0.5, isReddish).length / 640).toBeGreaterThan(0.8);
  for (const { picture } of seen) expect(pointsOf(picture!, isReddish)).toBeGreaterThan(100);
});

const WHY = "(too thin or too small, or a sheet with one side)";

test("a part that cannot be seen from one side is shown from another, or in the whole scene", async ({ playground, claude }) => {
  await playground.work(
    `units("mm")
table = box(400, 300, 20) | move(0, 0, -10.025) | mat("wood", color=(0.05, 0.05, 0.8), roughness=0.9)
paper = box(297, 210, 0.05) | ${RED}
mast = box(200, 200, 4000) | move(1000, 0, 0) | mat("green", color=(0.1, 0.6, 0.1))
wire = cyl(0.3, 4000) | move(800, 0, 0) | ${RED}
`,
    "paper",
  );
  await playground.stopClock();
  const [front, quad, top, wire] = await look(playground, claude, { view: "front", part: "paper" }, { view: "quad", part: "paper" }, { view: "top", part: "paper" }, { view: "front", part: "wire" });
  for (const { words } of [front, quad, wire]) expect(words).not.toContain("hide");

  expect(isRed(front.picture!.colour(0.5, 0.5))).toBe(true);
  expect(front.words).toBe(`paper cannot be seen in the front view ${WHY}, so this is the top view.`);
  // The table is still under it, in all four.
  expect(isBlue(quad.picture!.colour(0.25, 0.26))).toBe(true);
  expect(isRed(quad.picture!.colour(0.25, 0.75))).toBe(true);
  expect(quad.words).toBe(`paper cannot be seen in the small front and right views ${WHY}.`);
  expect(top.words).toBe("");
  const isGreen = ([red, green]: number[]) => green > red * 1.5 + 20;
  expect(Array.from({ length: 100 }, (_, i) => wire.picture!.rows((i + 0.5) / 100, isGreen).length).some((rows) => rows > wire.picture!.height / 2)).toBe(true);
  expect(wire.words).toBe(`No view shows wire ${WHY}, so this is the whole scene.`);
});

test("an edge that covers as many points as a wire, but has no colour of its own, cannot be seen", async ({ playground, claude }) => {
  await playground.work('units("mm")\npane = box(100, 0.05, 80) | mat("glass", color=(1, 1, 1), transmission=1, roughness=0)\nfilm = box(100, 100, 0.05) | move(300, 0, 0)\n', "pane");
  await playground.stopClock();
  const [pane, film] = await look(playground, claude, { view: "top", part: "pane" }, { view: "front", part: "film" });
  expect(pane.words).toBe(`pane cannot be seen in the top view ${WHY}, so this is the front view.`);
  expect(film.words).toBe(`film cannot be seen in the front view ${WHY}, so this is the top view.`);
});

test("a sheet with one side is shown from where that side is, and the answer says why", async ({ playground, claude }) => {
  await playground.work(
    `units("mm")
curtain = sheet([[(-60,-60,-50),(60,-60,-50)],[(-60,-60,50),(60,-60,50)]], open=true) | ${RED}
screen = sheet([[(60,60,-50),(-60,60,-50)],[(60,60,50),(-60,60,50)]], open=true) | ${BLUE}
`,
    "curtain",
  );
  await playground.stopClock();
  const [back, front, quad] = await look(playground, claude, { view: "back", part: "curtain" }, { view: "front", part: "screen" }, { view: "quad", part: "curtain" });
  expect(isRed(back.picture!.colour(0.5, 0.5))).toBe(true);
  expect(isBlue(front.picture!.colour(0.5, 0.5))).toBe(true);
  expect(back.words).toBe(`curtain cannot be seen in the back view ${WHY}, so this is the front view.`);
  expect(front.words).toBe(`screen cannot be seen in the front view ${WHY}, so this is the back view.`);
  expect(isRed(quad.picture!.colour(0.25, 0.25))).toBe(true);
  expect(quad.words).toBe(`curtain cannot be seen in the small right and top views ${WHY}.`);
});

test("a part that is too small for four views is shown in a large one", async ({ playground, claude }) => {
  // Three points wide in a large picture, and one and a half in a small one.
  await playground.work(`units("mm")\nbeads = sphere(2.6) | move(500, 500, 500) | add(sphere(2.6), at=[(-500, -500, -500)]) | add(sphere(2.6), at=[(-500, 500, 0)]) | ${RED}\n`, "beads");
  await playground.stopClock();
  const [{ picture, words }] = await look(playground, claude, { view: "quad", part: "beads" });
  // From the back it is as large as from the front.
  expect(words.replace("large back", "large front")).toBe(`beads cannot be seen in the small front, right, top, and iso views ${WHY}, so this is the large front view.`);
  expect(pointsOf(picture!, isReddish)).toBeGreaterThan(20);
});

test("a look right after a change by hand sees the change, or says that the scene is an earlier one", async ({ playground, claude }) => {
  await playground.work(BLOCK, "block");
  const [before] = await look(playground, claude, { view: "iso" });
  expect(redRows(before.picture!)).toBeGreaterThan(0.5);
  expect(before.words).toBe("");

  const holes = Array.from({ length: 6 }, (_, i) => ` | sub(sphere(4) | move(20, 0, ${i * 18 + 15}))`).join("");
  await playground.replaceScript(`units("mm")\nblock = box(40, 40, 120, z0=0)${holes} | ${BLUE}\n`);
  const [after] = await lookAgain(playground, claude, { view: "iso" });
  expect(after.picture!.rows(0.5, isBlue).length / after.picture!.height).toBeGreaterThan(0.5);
  expect(after.words).toBe("");

  await playground.replaceScript(`${BLOCK}leg = nothing(3)\n`);
  claude.willAnswer({ blocks: [{ tool: "look", input: { view: "iso" } }] }, { blocks: [{ text: "It is broken." }] });
  await playground.ask("And now?");
  await expect(playground.conversation).toContainText("It is broken.");
  expect(JSON.stringify(claude.received.at(-1)!.body.messages.at(-1))).toContain("This is an earlier scene");
});

test("many looks at glass leave nothing behind on the graphics card", async ({ playground, page, claude }) => {
  await page.evaluate(() => {
    const card = WebGL2RenderingContext.prototype;
    Object.assign(window, { made: 0 });
    for (const kind of ["Texture", "Renderbuffer", "Framebuffer"] as const) {
      const [create, remove] = [card[`create${kind}`], card[`delete${kind}`]] as [() => object, (it: object | null) => void];
      Object.assign(card, {
        [`create${kind}`](this: WebGL2RenderingContext) {
          (window as unknown as { made: number }).made++;
          return create.call(this);
        },
        [`delete${kind}`](this: WebGL2RenderingContext, it: object | null) {
          if (it) (window as unknown as { made: number }).made--;
          remove.call(this, it);
        },
      });
    }
  });
  await playground.work('units("mm")\nglass = cyl(20, 60) | mat("glass", color=(1, 1, 1), transmission=0.9)\n', "glass");
  const made = () => page.evaluate(() => (window as unknown as { made: number }).made);
  await look(playground, claude, { view: "iso" }, { view: "front" });
  const before = await made();
  expect(before).toBeGreaterThan(0);
  await lookAgain(playground, claude, { view: "iso" }, { view: "front" }, { view: "iso" });
  expect(await made()).toBe(before);
});

test("a graphics card that takes seconds for a picture is left alone for a while", async ({ playground, page, claude }) => {
  await playground.work(BLOCK, "block");
  // The clock of the page jumps, as if the card had needed that long.
  await page.evaluate(() => {
    let late = 0;
    const [now, read] = [performance.now.bind(performance), WebGL2RenderingContext.prototype.readPixels];
    performance.now = () => now() + late;
    WebGL2RenderingContext.prototype.readPixels = function (...pixels: unknown[]) {
      late += 5000;
      return Reflect.apply(read, this, pixels);
    };
  });
  // The list of projects shows a picture as well, and that is not a look of the model.
  for (const key of ["ControlOrMeta+O", "Escape"]) await page.keyboard.press(key);
  await expect(page.getByRole("dialog", { name: "Projects" })).toBeHidden();
  // The first picture also prepares the card, so it does not count.
  const [first, second, third] = await look(playground, claude, { view: "front" }, { view: "front" }, { view: "front" });
  for (const { words } of [first, second]) expect(words).toBe("");
  expect(third.words).toContain("preview");
  expect(redRows(third.picture!)).toBeGreaterThan(0.3);
  await page.evaluate(() => {
    const now = performance.now;
    performance.now = () => now() + 200_000;
  });
  expect((await lookAgain(playground, claude, { view: "front" }))[0].words).toBe("");
});

test("a picture full of small things still leaves room in a conversation", async ({ playground, claude }) => {
  const at = Array.from({ length: 2500 }, (_, i) => `(${(i % 50) * 3}, ${Math.floor(i / 50) * 3}, ${(i * 7) % 11})`);
  const pins = ["1, 1, 1", "0, 0, 0", "0.8, 0, 0"].map((color, i) => `_pin${i} = box(1.5, 3, 4) | rot(${i * 25}, 30, 40) | mat("m${i}", color=(${color}))\ninst(_pin${i}, at=[${at.filter((_, k) => (k * 7919) % 3 === i)}], name="pin${i}")\n`);
  await playground.work(`units("mm")\nfloor = box(150, 150, 2) | move(73, 73, -4) | mat("green", color=(0.2, 0.5, 0.2))\n${pins.join("")}`, "floor");
  await look(playground, claude, { view: "top" });
  const [{ content }] = claude.received.at(-1)!.body.messages.at(-1)!.content;
  expect((content as { source: { data: string } }[])[0].source.data.length).toBeLessThan(60_500);
});

test("a part that does not exist gives words, and no picture", async ({ playground, claude }) => {
  await playground.work(BLOCK, "block");
  const [answer] = await look(playground, claude, { view: "iso", part: "wheel" });
  expect(answer).toMatchObject({ picture: null, failed: true });
  expect(answer.words).toContain("wheel");
});

test("a page that gets no frames, as in the background, still sees", async ({ playground, page, claude }) => {
  await playground.work(BLOCK, "block");
  await page.evaluate(() => (window.requestAnimationFrame = () => 0));
  const [front] = await look(playground, claude, { view: "front" });
  expect(redRows(front.picture!)).toBeGreaterThan(0.75);
  expect(front.words).toBe("");
});

test("when the page cannot draw, the engine does, and the model reads that it did", async ({ playground, page, claude }) => {
  await playground.work(BLOCK, "block");
  await page.evaluate(() => document.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!.loseContext());
  const [front, near] = await look(playground, claude, { view: "front" }, { view: "front", part: "block" });
  for (const { picture, words } of [front, near]) {
    expect(redRows(picture!)).toBeGreaterThan(0.3);
    expect(words).toContain("preview");
  }
});

test("a look at a scene that plays shows its first moment, and says so", async ({ playground, page, claude }) => {
  await playground.open();
  await playground.replaceScript('units("m")\nblock = box(1, 1, 1) | color(0.9, 0, 0) | move(0, 0, animate(0, 5, seconds=8))\npole = box(1, 1, 6, at=(3, 0, 2.5)) | color(0, 0, 0.9)\n');
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("slider", { name: "Time" }).fill("8");
  const [front] = await look(playground, claude, { view: "front" });

  expect(front.words).toContain("first moment");
  const rows = front.picture!.find((...colour) => isRed(colour)).map(([, row]) => row);
  expect(Math.min(...rows)).toBeGreaterThan(front.picture!.height / 2);
});

const LOSSES: Record<string, (page: Page) => Promise<void>> = {
  "loses its memory": (page) =>
    page.evaluate(async () => {
      const card = document.querySelector("canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
      card.loseContext();
      await new Promise((lost) => setTimeout(lost, 300));
      card.restoreContext();
    }),
  crashes: crash,
};

async function crash(page: Page): Promise<void> {
  const session = await page.context().browser()!.newBrowserCDPSession();
  // The process that has to answer is the one that ends.
  void session.send("Browser.crashGpuProcess" as "Browser.close").catch(() => {});
}

/** Loses the card, and waits until the browser gives it back. */
async function loseAndWait(page: Page, lose: (page: Page) => Promise<void>): Promise<void> {
  const isBack = page.evaluate(() => new Promise((back) => document.querySelector("canvas")!.addEventListener("webglcontextrestored", back, { once: true })).then(() => true));
  await lose(page);
  expect(await isBack).toBe(true);
}

const CHROME = `units("mm")
base = box(200, 120, 10) | mat("wood", color=(0.5, 0.3, 0.15), roughness=0.8)
ball = sphere(30) | move(-40, 0, 35) | mat("chrome", color=(0.9, 0.9, 0.9), metallic=1, roughness=0.15)
block = box(40, 40, 50) | move(50, 0, 30) | ${RED}
`;

test.describe("a lost graphics card", () => {
  // Without a graphics card the browser needs half a minute to come back from a crash, and each point costs time.
  test.describe.configure({ timeout: 180_000 });
  test.use({
    viewport: { width: 900, height: 500 },
    // After three crashes a browser gives no page a graphics card, and the tests after these need one.
    context: async ({ playwright }, use) => {
      const browser = await playwright.chromium.launch();
      const context = await browser.newContext();
      await slowDown(context);
      await use(context);
      await browser.close();
    },
  });

  for (const [what, lose] of Object.entries(LOSSES)) {
    test(`after the graphics card ${what} and comes back, the person sees the same as before`, async ({ playground, page }) => {
      await playground.work(CHROME, "ball");
      const shown = async (shading: "Solid" | "Material") => {
        await setOf(page, shading);
        await playground.cameraStops();
        return Picture.take(page);
      };
      const [solid, material] = [await shown("Solid"), await shown("Material")];
      await loseAndWait(page, lose);
      expect((await shown("Material")).difference(material)).toBeLessThan(8);
      expect((await shown("Solid")).difference(solid)).toBeLessThan(8);
    });

    test(`after the graphics card ${what} and comes back, a part keeps its image`, async ({ playground, page }) => {
      await setOf(page, "Material");
      await playground.work('units("m")\nwall = box(2, 0.2, 2, z0=0) | mat("paint", color=(0.1, 0.1, 0.1), roughness=0.9)\n', "wall");
      await page.keyboard.press("Escape");
      await playground.fit("1");
      await (await holdAt(page, await playground.middle(), { name: "squares.png", body: squares() }))();
      await expect(playground.script).toContainText('texture="squares.png"');
      const isYellow = ([red, green, blue]: number[]) => red > blue * 2 + 40 && green > blue * 2 + 40;
      await expect.poll(async () => pointsOf(await Picture.take(page), isYellow)).toBeGreaterThan(0);
      await playground.cameraStops();
      const before = await Picture.take(page);
      await loseAndWait(page, lose);
      await playground.cameraStops();
      expect((await Picture.take(page)).difference(before)).toBeLessThan(8);
    });

    test(`after the graphics card ${what} and comes back, the model sees the same as before`, async ({ playground, page, claude }) => {
      await setOf(page, "Solid");
      await playground.replaceScript(CHROME);
      await expect(playground.partNames).toHaveText(["ball", "base", "block"]);
      const [before] = await look(playground, claude, { view: "iso" });
      await loseAndWait(page, lose);
      const [after] = await lookAgain(playground, claude, { view: "iso" });
      expect(after.words).toBe("");
      // The picture is compressed, and the paint of its background has a little chance in it.
      expect(after.picture!.difference(before.picture!)).toBeLessThan(40);
    });
  }

  for (const what of ["loses its memory", "crashes"]) {
    test(`when the graphics card ${what} in the middle of a picture, the engine makes it`, async ({ playground, page, claude }) => {
      await setOf(page, "Solid");
      await playground.work(BLOCK, "block");
      // A request that blocks the page, so the crash comes while it draws.
      await page.route("**/crash", async (route) => {
        await crash(page);
        await new Promise((ended) => setTimeout(ended, 500));
        await route.fulfill({ body: "" });
      });
      await page.evaluate((isCrash) => {
        const read = WebGL2RenderingContext.prototype.readPixels;
        WebGL2RenderingContext.prototype.readPixels = function (...pixels: unknown[]) {
          WebGL2RenderingContext.prototype.readPixels = read;
          if (isCrash) {
            const request = new XMLHttpRequest();
            request.open("GET", "/crash", false);
            request.send();
          } else this.getExtension("WEBGL_lose_context")!.loseContext();
          return Reflect.apply(read, this, pixels);
        };
      }, what === "crashes");
      const [front] = await look(playground, claude, { view: "front", part: "block" });
      expect(front.words).toMatch(/^The page cannot draw now, so this is a plain preview/);
      expect(redRows(front.picture!)).toBeGreaterThan(0.3);
    });
  }
});
