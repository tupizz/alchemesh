import type { Page } from "@playwright/test";
import type { FakeClaude } from "./fake-claude.ts";
import { expect, type Playground, test } from "./playground.ts";

const SCENE = `units("mm")
wide = 20
plate = box(wide, 20, 4)
  | move(wide + 7, 0, 2)
  | mat("oak", color=(0.2, 0.4, 0.6), roughness=0.4)
pin = cyl(3, 10) | move(0, 40, 0)
`;
// The editor only draws the lines near the ones in sight, and these tests read all of them.
// They read text and not colours, so the view is drawn with a quarter of the pixels.
test.use({ viewport: { width: 1280, height: 2000 }, deviceScaleFactor: 0.5 });

/** Longer than the pause that ends a step of typing. */
const PAUSE = 600;

/** The whole script, byte by byte. */
const textOf = (page: Page) => page.locator(".cm-line").evaluateAll((lines) => lines.map((line) => line.textContent).join("\n"));
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });
const redo = (page: Page) => page.getByRole("button", { name: "Redo" });

test("two gestures on the same number are undone one by one", async ({ playground, page }) => {
  await playground.parts.getByRole("button", { name: "shade", exact: true }).click();
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
  const start = await textOf(page);
  for (const key of ["g", "x", "5", "0", "Enter"]) await page.keyboard.press(key);
  await expect(playground.script).toContainText("move(reach + 70, 0,");
  for (const key of ["g", "x", "1", "0", "Enter"]) await page.keyboard.press(key);
  await expect(playground.script).toContainText("move(reach + 80, 0,");

  await undo(page).click();
  await expect(playground.script).toContainText("move(reach + 70, 0,");
  await undo(page).click();
  expect(await textOf(page)).toBe(start);
  await expect(undo(page)).toBeDisabled();
});

/** The same numbers for the same seed (mulberry32). */
function dice(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const whole = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  return { whole, one: <T>(of: readonly T[]) => of[whole(0, of.length - 1)] };
}

interface Hands {
  playground: Playground;
  page: Page;
  claude: FakeClaude;
  whole: (from: number, to: number) => number;
  one: <T>(of: readonly T[]) => T;
}

const select = async ({ playground, page }: Hands, part: string) => {
  await playground.parts.getByRole("button", { name: part, exact: true }).click();
  const { x, y } = await playground.middle();
  await page.mouse.move(x, y);
};

/** The parts in the script, which the list has only after the engine ran it. */
const partsIn = async (page: Page) => (await textOf(page)).match(/^\w+ = \w+\(/gm)!.length;

/** What a person can do. Each one is one step to undo, except the one that is taken back. */
const DEEDS: Record<string, (hands: Hands) => Promise<void>> = {
  keys: async (hands) => {
    await select(hands, hands.one(["plate", "pin"]));
    const [tool, amount] = hands.one([["g", hands.whole(1, 60)], ["r", hands.whole(1, 80)], ["s", hands.whole(2, 4)]] as const);
    for (const key of [tool, hands.one(["x", "y", "z"]), ...String(amount), "Enter"]) await hands.page.keyboard.press(key);
  },
  handle: async (hands) => {
    const { playground, page } = hands;
    await select(hands, hands.one(["plate", "pin"]));
    for (const key of ["1", "."]) await page.keyboard.press(key);
    await playground.cameraStops();
    const { x, y, height } = await playground.middle();
    await page.mouse.move(x + height * 0.12, y);
    await page.mouse.down();
    await page.mouse.move(x + height * 0.12 + hands.whole(30, 160), y, { steps: 6 });
    await page.mouse.up();
  },
  "taken back": async (hands) => {
    await select(hands, "plate");
    const { x, y } = await hands.playground.middle();
    await hands.page.keyboard.press("g");
    await hands.page.mouse.move(x + hands.whole(20, 120), y + 30, { steps: 5 });
    await hands.page.keyboard.press("Escape");
  },
  "new shape": async ({ playground, page, one }) => {
    const before = await partsIn(page);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+A");
    await page.keyboard.type(one(["box", "cone", "text"]));
    await page.keyboard.press("Enter");
    await expect(playground.parts).toHaveCount(before + 1);
  },
  copy: async (hands) => {
    const { playground, page, whole } = hands;
    const before = await partsIn(page);
    await select(hands, hands.one(["plate", "pin"]));
    await page.keyboard.press("Shift+D");
    await expect(page.getByRole("status").filter({ hasText: "Move" })).toBeVisible();
    for (const key of ["x", ...String(whole(30, 90)), "Enter"]) await page.keyboard.press(key);
    await expect(playground.parts).toHaveCount(before + 1);
  },
  "all together": async (hands) => {
    await select(hands, "plate");
    await hands.page.keyboard.press("a");
    for (const key of ["g", "y", ...String(hands.whole(1, 60)), "Enter"]) await hands.page.keyboard.press(key);
  },
  "panel, dragged": async (hands) => {
    await select(hands, "pin");
    const field = (await hands.page.getByRole("textbox", { name: hands.one(["cyl radius", "cyl height"]) }).boundingBox())!;
    await hands.page.mouse.move(field.x + 10, field.y + 8);
    await hands.page.mouse.down();
    await hands.page.mouse.move(field.x + 10 + hands.whole(20, 60), field.y + 8, { steps: 6 });
    await hands.page.mouse.up();
  },
  "panel, typed": async (hands) => {
    await select(hands, "plate");
    await hands.page.getByRole("textbox", { name: "box wide" }).click();
    await hands.page.keyboard.type(String(hands.whole(10, 99)));
    await hands.page.keyboard.press("Enter");
  },
  colour: async (hands) => {
    await select(hands, "plate");
    const hex = () => `#${[0, 1, 2].map(() => hands.whole(16, 255).toString(16)).join("")}`;
    // The picker of the system sends many colours before the last one.
    await hands.page.getByLabel("Color").evaluate((field: HTMLInputElement, colors) => {
      for (const color of colors) {
        field.value = color;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }, [hex(), hex(), hex()]);
  },
  typing: async (hands) => {
    await hands.page.locator(".cm-line").nth(hands.one([1, 2, 5])).click();
    await hands.page.keyboard.press("End");
    await hands.page.waitForTimeout(PAUSE);
    await hands.page.keyboard.type(` # ${hands.whole(100, 999)}`);
    await hands.page.waitForTimeout(PAUSE);
  },
  Claude: async ({ playground, page, claude, whole }) => {
    const text = await textOf(page);
    const line = text.split("\n").find((each) => each.startsWith("pin = "))!;
    const input = { old_text: line, new_text: line.replace(/cyl\([^,]+/, `cyl(${whole(4, 40)}.${whole(100, 999)}`) };
    claude.willAnswer({ blocks: [{ tool: "edit_script", input }] }, { blocks: [{ text: `Done ${whole(1000, 9999)}.` }] });
    await playground.ask("Another pin");
    if (!(await page.getByLabel("Model").isVisible())) await playground.giveKey();
    await expect.poll(() => claude.received.length).toBe(2);
    await expect(playground.send).toBeVisible();
  },
};

for (const seed of [1, 2, 3, 4, 5, 6]) {
  test(`anything a person does can be undone and redone, byte by byte (seed ${seed})`, async ({ playground, page, claude }) => {
    const { whole, one } = dice(seed);
    const hands = { playground, page, claude, whole, one };
    const texts = [await textOf(page)];
    /** What was undone and can still be redone. */
    let undone: string[] = [];
    const done: string[] = [];
    await playground.replaceScript(SCENE);
    await expect(playground.partNames).toHaveText(["pin", "plate"]);
    await page.waitForTimeout(PAUSE);
    texts.push(await textOf(page));

    for (let i = 0; i < 12; i++) {
      const name = i > 2 && whole(1, 6) === 1 ? "undo" : one(Object.keys(DEEDS));
      done.push(name);
      if (name === "undo") {
        await undo(page).click();
        undone.push(texts.pop()!);
        expect(await textOf(page), done.join(", ")).toBe(texts.at(-1));
      } else {
        await DEEDS[name](hands);
        await page.waitForTimeout(150);
        const text = await textOf(page);
        if (name === "taken back") expect(text, done.join(", ")).toBe(texts.at(-1));
        else expect(text, done.join(", ")).not.toBe(texts.at(-1));
        if (name !== "taken back") {
          texts.push(text);
          undone = [];
        }
      }
      await expect(playground.scriptError).toBeHidden();
    }

    for (let at = texts.length - 2; at >= 0; at--) {
      await undo(page).click();
      expect(await textOf(page), `${done.join(", ")}; undo to ${at}`).toBe(texts[at]);
    }
    await expect(undo(page)).toBeDisabled();
    texts.push(...undone.reverse());
    for (let at = 1; at < texts.length; at++) {
      await redo(page).click();
      expect(await textOf(page), `${done.join(", ")}; redo to ${at}`).toBe(texts[at]);
    }
    await expect(redo(page)).toBeDisabled();
  });
}
