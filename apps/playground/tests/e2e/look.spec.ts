/** What the model gets when it looks: the scene as the page draws it, wherever the person is. */
import type { Page } from "@playwright/test";
import type { FakeClaude } from "./fake-claude.ts";
import { Picture } from "./picture.ts";
import { expect, type Playground, test } from "./playground.ts";

const BLOCK = 'units("mm")\nblock = box(40, 40, 120, z0=0) | mat("red", color=(0.8, 0.05, 0.05), roughness=0.9)\n';
/** Something small in a closed room. */
const ROOM = `units("mm")
room = box(200, 200, 200, z0=0) | sub(box(190, 190, 190, z0=5)) | mat("plaster", color=(0.9, 0.9, 0.9))
ball = sphere(12) | move(0, 0, 60) | mat("red", color=(0.8, 0.05, 0.05), roughness=0.9)
`;
const isRed = ([red, green]: number[]) => red > green * 2 + 40;

interface Seen {
  picture: Picture | null;
  words: string;
  failed: boolean;
}

/** The model looks once for each input, and then says that it did. */
async function look(playground: Playground, claude: FakeClaude, ...inputs: { view: string; part?: string }[]): Promise<Seen[]> {
  claude.willAnswer({ blocks: inputs.map((input) => ({ tool: "look", input })) }, { blocks: [{ text: "I looked." }] });
  await playground.ask("What do you see?");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("I looked.");
  const results = claude.received.at(-1)!.body.messages.at(-1)!.content;
  return Promise.all(
    results.map(async ({ content, is_error }) => {
      const blocks = typeof content === "string" ? [{ type: "text", text: content }] : (content as { type: string; text?: string; source?: { data: string } }[]);
      const image = blocks.find(({ type }) => type === "image");
      return {
        picture: image ? await Picture.read(playground.page, image.source!.data) : null,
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
  const isBlue = ([red, , blue]: number[]) => blue > red * 2 + 40;
  // From the front the red one is at the left. From the right only the blue one can be seen.
  expect(isRed(picture!.colour(0.13, 0.25))).toBe(true);
  expect(isBlue(picture!.colour(0.37, 0.25))).toBe(true);
  expect(isBlue(picture!.colour(0.75, 0.25))).toBe(true);
  expect(isRed(picture!.colour(0.13, 0.75))).toBe(true);
});

test("a part is seen from near, and what hides it is cut away", async ({ playground, claude }) => {
  await playground.work(ROOM, "ball");
  const [whole, near, free] = await look(playground, claude, { view: "front" }, { view: "front", part: "ball" }, { view: "front", part: "room" });
  expect(redRows(whole.picture!)).toBe(0);
  expect(redRows(near.picture!)).toBeGreaterThan(0.75);
  expect(near.words).toContain("in front of ball");
  expect(free.words).toBe("");
  await expect(playground.conversation).toContainText("Looked at ball");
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
