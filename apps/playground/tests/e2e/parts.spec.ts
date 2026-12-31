/** Creating, copying, renaming and deleting with the hand, one part or many. */
import type { Page } from "@playwright/test";
import { Picture } from "./picture.ts";
import { expect, type Playground, test } from "./playground.ts";

const TABLE = `units("mm")
# A table
leg = box(4, 4, 40, at=(20, 0, 20))
top = box(60, 40, 3)  # oak
  | on(leg)
vase = cyl(5, 12) | on(top)
`;
const textOf = (page: Page) => page.locator(".cm-line").evaluateAll((lines) => lines.map((line) => line.textContent).join("\n"));
const centerOf = (box: { x: number; y: number; width: number; height: number } | null) => ({ x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 });
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });
const move = (page: Page) => page.getByRole("status").filter({ hasText: "Move" });

test("a new shape comes from the keyboard and is ready to move", async ({ playground, page }) => {
  await playground.work(TABLE, "vase");
  await page.keyboard.press("Shift+A");
  await page.keyboard.type("ball");
  await expect(page.getByRole("combobox", { name: "Search actions" })).toHaveValue("Add ball");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText("sphere_1 = sphere(");
  await expect(playground.partNames).toHaveText(["leg", "sphere_1", "top", "vase"]);
  await expect(playground.properties.getByRole("heading")).toHaveText("sphere_1");
  await expect(playground.properties).toContainText("Closed");
  for (const key of ["g", "z", "5", "Enter"]) await page.keyboard.press(key);
  await expect(playground.script).toContainText(/sphere_1 = sphere\(.*\) \| move\(0, 0, 5\)/);

  await undo(page).click();
  await undo(page).click();
  await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
});

test("a click is enough to start from nothing", async ({ playground, page }) => {
  await playground.replaceScript("# mine\n");
  await expect(playground.parts).toHaveCount(0);
  await page.getByRole("region", { name: "3D view" }).getByRole("button", { name: "Add a shape" }).click();
  await page.getByRole("group", { name: "Add a shape" }).getByRole("button", { name: "Box" }).click();
  await expect(playground.partNames).toHaveText(["box_1"]);
  await expect(playground.properties).toContainText("1 × 1 × 1 m");
  // The camera went to it.
  const { x, y } = await playground.middle();
  await playground.cameraStops();
  await page.keyboard.press("Escape");
  await expect(playground.properties).toHaveCount(0);
  await page.mouse.click(x, y);
  await expect(playground.properties.getByRole("heading")).toHaveText("box_1");
});

test("the text of a new shape is the text of the person", async ({ playground, page }) => {
  await playground.work(TABLE, "leg");
  await page.keyboard.press("Shift+A");
  await page.keyboard.type("text");
  await page.keyboard.press("Enter");
  await expect(playground.script).toContainText('text_1 = text3d("Text"');
  await expect(playground.partNames).toHaveText(["leg", "text_1", "top", "vase"]);
});

test("a copy goes with the hand, and is there in one step to undo", async ({ playground, page }) => {
  await playground.work(TABLE, "leg");
  const before = await textOf(page);
  await page.keyboard.press("Shift+D");
  await expect(move(page)).toBeVisible();
  for (const key of ["x", "-", "4", "0", "Enter"]) await page.keyboard.press(key);
  await expect(playground.script).toContainText("leg_2 = box(4, 4, 40, at=(20, 0, 20)) | move(-40, 0, 0)");
  await expect(playground.partNames).toHaveText(["leg", "leg_2", "top", "vase"]);
  await expect(playground.properties.getByRole("heading")).toHaveText("leg_2");
  await undo(page).click();
  await expect.poll(() => textOf(page)).toBe(before);
});

test("keys that come before the copy is in the hand are about the copy", async ({ playground, page }) => {
  await playground.work(TABLE, "leg");
  const hurry = (...keys: string[]) =>
    page.evaluate((keys) => {
      for (const key of keys) document.body.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey: key === "D", bubbles: true, cancelable: true }));
    }, keys);
  await hurry("D", "x", "-", "4", "0", "Enter");
  await expect(playground.script).toContainText("leg_2 = box(4, 4, 40, at=(20, 0, 20)) | move(-40, 0, 0)");
  await expect(playground.partNames).toHaveText(["leg", "leg_2", "top", "vase"]);
  const before = await textOf(page);
  await hurry("D", "x", "Escape");
  await expect.poll(() => textOf(page)).toBe(before);
  // The keys mean what they always do again.
  await page.keyboard.press("x");
  await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
});

test("a copy that is taken back was never there", async ({ playground, page }) => {
  await playground.work(TABLE, "leg");
  const before = await textOf(page);
  await page.keyboard.press("Shift+D");
  await expect(move(page)).toBeVisible();
  await expect(playground.script).toContainText("leg_2");
  await page.keyboard.press("Escape");
  await expect.poll(() => textOf(page)).toBe(before);
  await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
  await expect(playground.properties.getByRole("heading")).toHaveText("leg");
  // Pasting the script was the last step.
  await undo(page).click();
  await expect(playground.script).toContainText("Desk lamp");
});

for (const key of ["Delete", "Backspace"])
  test(`${key} throws away the copy that is in the hand, and leaves nothing to undo`, async ({ playground, page }) => {
    await playground.work(TABLE, "leg");
    const before = await textOf(page);
    await page.keyboard.press("Shift+D");
    await expect(move(page)).toBeVisible();
    // It takes back a digit before it takes back the copy.
    for (const typed of key === "Backspace" ? ["x", "4", key] : ["x", "4"]) await page.keyboard.press(typed);
    await expect(move(page)).toBeVisible();
    await page.keyboard.press(key);
    await expect(move(page)).toBeHidden();
    await expect.poll(() => textOf(page)).toBe(before);
    await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
    await expect(playground.properties.getByRole("heading")).toHaveText("leg");
    await undo(page).click();
    await expect(playground.script).toContainText("Desk lamp");
  });

test("a part whose name begins like a definition is copied, moved, deleted and brought back like any other", async ({ playground, page }) => {
  const script = "deflector = box(10, 10, 10)\nstool = cyl(5, 20, at=(30, 0, 10))\n";
  await playground.work(script, "deflector");
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(playground.partNames).toHaveText(["deflector", "deflector_2", "stool"]);
  await playground.parts.getByRole("button", { name: "deflector", exact: true }).click();
  await playground.middle().then(({ x, y }) => page.mouse.move(x, y));
  await page.keyboard.press("x");
  await expect(playground.partNames).toHaveText(["deflector_2", "stool"]);
  await undo(page).click();
  await expect(playground.partNames).toHaveText(["deflector", "deflector_2", "stool"]);
  await undo(page).click();
  await expect(playground.partNames).toHaveText(["deflector", "stool"]);
  expect((await textOf(page)).trimEnd()).toBe(script.trimEnd());
});

test("the button makes a copy beside the part, where it can be seen", async ({ playground, page }) => {
  await playground.work(TABLE, "vase");
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(playground.partNames).toHaveText(["leg", "top", "vase", "vase_2"]);
  await expect(playground.script).toContainText(/vase_2 = cyl\(5, 12\) \| on\(top\) \| move\(12, 0, 0\)/);
});

test("a deleted part is gone, and what stood on it stays where it was", async ({ playground, page }) => {
  await playground.work(TABLE, "top");
  await page.keyboard.press("x");
  await expect(playground.partNames).toHaveText(["leg", "vase"]);
  await expect(playground.script).toContainText("vase = cyl(5, 12) | on(_top)");
  await expect(playground.properties).toHaveCount(0);
  await expect(playground.scriptError).toHaveCount(0);
  await undo(page).click();
  await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);

  for (const key of ["Delete", "Backspace"]) {
    await playground.parts.getByRole("button", { name: "vase", exact: true }).click();
    await page.keyboard.press(key);
    await expect(playground.partNames).toHaveText(["leg", "top"]);
    await undo(page).click();
    await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
  }
});

test("a new name is written in the list, and everything that uses the part goes on", async ({ playground, page }) => {
  await playground.work(TABLE, "leg");
  await page.keyboard.press("F2");
  const name = page.getByRole("textbox", { name: "Name of the part" });
  await expect(name).toBeFocused();
  await page.keyboard.type("Pé da mesa");
  await page.keyboard.press("Enter");
  await expect(playground.partNames).toHaveText(["Pe_da_mesa", "top", "vase"]);
  await expect(playground.script).toContainText("| on(Pe_da_mesa)");
  await expect(playground.properties.getByRole("heading")).toHaveText("Pe_da_mesa");

  await playground.parts.getByRole("button", { name: "top", exact: true }).dblclick();
  await expect(name).toHaveValue("top");
  await page.keyboard.type("board");
  await page.keyboard.press("Escape");
  await expect(name).toHaveCount(0);
  await expect(playground.partNames).toHaveText(["Pe_da_mesa", "top", "vase"]);
  await undo(page).click();
  await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
});

test("a hidden part is still hidden under its new name", async ({ playground, page }) => {
  await playground.work(TABLE, "vase");
  await page.keyboard.press("h");
  await page.keyboard.press("F2");
  await page.keyboard.type("pot");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Show pot" })).toBeVisible();
});

test("a new part is on the screen, also when a hidden one that is gone had its name", async ({ playground, page }) => {
  await playground.work(TABLE, "leg");
  const hide = page.getByRole("button", { name: "Hide leg_2" });
  await page.getByRole("button", { name: "Duplicate" }).click();
  await hide.click();
  await page.keyboard.press("x");
  await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
  await playground.parts.getByRole("button", { name: "leg", exact: true }).click();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(playground.partNames).toHaveText(["leg", "leg_2", "top", "vase"]);
  await expect(hide).toBeVisible();
});

test("many parts are chosen in the list, and move, hide and go as one", async ({ playground, page }) => {
  await playground.work(TABLE, "leg");
  const row = (name: string) => playground.parts.getByRole("button", { name, exact: true });
  const chosen = page.getByRole("region", { name: "Parts" }).locator("li[aria-selected=true] .name");
  await row("vase").click({ modifiers: ["Shift"] });
  await expect(chosen).toHaveText(["leg", "top", "vase"]);
  await row("top").click({ modifiers: ["ControlOrMeta"] });
  await expect(chosen).toHaveText(["leg", "top", "vase"]);
  await expect(playground.properties.getByRole("heading")).toHaveText("top+2");
  // The second time it is the one that the panel is about.
  await row("top").click({ modifiers: ["ControlOrMeta"] });
  await expect(chosen).toHaveText(["leg", "vase"]);

  await page.keyboard.press("h");
  await expect(page.getByRole("button", { name: /^Show/ })).toHaveCount(2);
  await page.keyboard.press("h");
  await expect(page.getByRole("button", { name: /^Show/ })).toHaveCount(0);

  await page.keyboard.press("a");
  await expect(chosen).toHaveText(["leg", "top", "vase"]);
  for (const key of ["g", "x", "1", "0", "0", "Enter"]) await page.keyboard.press(key);
  await expect(playground.script).toContainText("vase = cyl(5, 12) | on(_top) | move(100, 0, 0)");
  await undo(page).click();
  await expect(playground.script).not.toContainText("move");

  await page.keyboard.press("a");
  await page.keyboard.press("x");
  await expect(playground.parts).toHaveCount(0);
  await expect(playground.script).toContainText("# A table");
  await undo(page).click();
  await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
});

test("Shift and a click in the view add a part and take it out again", async ({ playground, page }) => {
  await playground.work('units("mm")\na = box(20, 20, 20, at=(-20, 0, 0))\nb = box(20, 20, 20, at=(20, 0, 0))\n', "a");
  await playground.fit("1");
  const { x, y, height } = await playground.middle();
  const heading = playground.properties.getByRole("heading");
  const b = { x: x + height * 0.2, y };
  await page.keyboard.down("Shift");
  await page.mouse.click(b.x, b.y);
  await expect(heading).toHaveText("b+1");
  // A slip of the hand does not lose the selection.
  await page.mouse.click(x, y - height * 0.45);
  await expect(heading).toHaveText("b+1");
  await page.mouse.click(b.x, b.y);
  await expect(heading).toHaveText("a");
  await page.keyboard.up("Shift");
});

/** A small part on a plate that fills the view, so the plate is under all the handles. */
const ON_PLATE = 'units("mm")\na = box(20, 20, 20, z0=0)\nplate = box(200, 200, 4, z0=-4)\n';

for (const [name, place] of [
  ["the ball", async ({ page }: Playground) => centerOf(await page.locator(".pull").boundingBox())],
  ["an arrow", async (playground: Playground) => playground.middle().then(({ x, y, height }) => ({ x: x + height * 0.12, y }))],
  ["the ring", async (playground: Playground) => playground.middle().then(({ x, y, height }) => ({ x: x - height * 0.1755, y }))],
] as const)
  test(`a click on ${name} is a click on the part that lies under it`, async ({ playground, page }) => {
    await playground.work(ON_PLATE, "a");
    await playground.fit("7");
    const heading = playground.properties.getByRole("heading");
    const script = await textOf(page);
    for (const both of ["plate+1", "a"]) {
      const { x, y } = await place(playground);
      await page.keyboard.down("Shift");
      await page.mouse.click(x, y);
      await page.keyboard.up("Shift");
      await expect(heading).toHaveText(both);
    }
    const { x, y } = await place(playground);
    await page.mouse.click(x, y);
    await expect(heading).toHaveText("plate");
    expect(await textOf(page)).toBe(script);
  });

test("a click on a handle with nothing under it leaves the selection as it is", async ({ playground, page }) => {
  await playground.work('units("mm")\na = box(4, 4, 4)\nfar = box(4, 4, 4, at=(200, 0, 0))\n', "a");
  await playground.fit("7");
  const { x, y } = centerOf(await page.locator(".pull").boundingBox());
  await page.mouse.click(x, y);
  await expect(playground.properties.getByRole("heading")).toHaveText("a");
  await expect(page.locator(".pull")).toBeVisible();
  // The ball is still there for a pull.
  const script = await textOf(page);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 60, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => textOf(page)).not.toBe(script);
});

test("many parts turn around the middle of them all, and land where the view showed them", async ({ playground, page }) => {
  await playground.work('units("mm")\na = box(20, 10, 10, at=(-20, 0, 0))\nb = box(20, 10, 10, at=(20, 0, 0))\n', "a");
  await page.keyboard.press("a");
  for (const key of ["r", "z", "9", "0", "Enter"]) await page.keyboard.press(key);
  const row = (name: string) => playground.parts.getByRole("button", { name, exact: true });
  await expect(playground.script).toContainText("| rot(0, 0, 90)");
  await row("b").click();
  await expect(playground.properties).toContainText("10 × 20 × 10 mm");
  // They stood along X, and now they stand along Y: from the front, one is behind the other.
  await page.keyboard.press("Escape");
  await playground.fit("1");
  const { x, y, height } = await playground.middle();
  await page.mouse.click(x, y);
  await expect(playground.properties.getByRole("heading")).toHaveText("a");
  // The view is about as wide as it is high, so the only place beside them is above.
  await page.mouse.click(x, y - height * 0.41);
  await expect(playground.properties).toHaveCount(0);
});

test("a message is about all the parts that are chosen", async ({ playground, page, claude }) => {
  claude.willAnswer({ blocks: [{ text: "They are fine." }] });
  await playground.work(TABLE, "leg");
  await playground.parts.getByRole("button", { name: "vase", exact: true }).click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByRole("button", { name: "Leave out leg, vase" })).toBeVisible();
  await playground.ask("Are they fine?");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("They are fine.");
  expect(JSON.stringify(claude.received.at(-1)!.body.messages)).toContain("<selected_part>leg, vase</selected_part>");
});

test("what a hand cannot change says why", async ({ playground, page }) => {
  await playground.replaceScript('units("mm")\na = box(9, 9, 9)\ndef row(part) = inst(part, at=[(20, 0, 0), (30, 0, 0)], name="bolt")\nrow(cyl(2, 5))\n');
  await playground.parts.getByRole("button", { name: "bolt copies ×2", exact: true }).click();
  const remove = page.getByRole("button", { name: "Delete" });
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  await expect(remove).toHaveAccessibleDescription("No line of the script makes only bolt copies");
  await page.keyboard.press("x");
  await expect(playground.partNames).toHaveText(["a", "bolt copies"]);
});

for (const order of [["a", "c"], ["c", "a"]]) {
  test(`${order.join(" and ")} move once each when another part stands between them, and that one stays`, async ({ playground, page }) => {
    const paint = (name: string, color: string) => ` | mat("${name}", color=(${color}), roughness=0.9)`;
    await playground.work(`units("mm")\na = box(2, 2, 2)${paint("red", "0.8, 0, 0")}\nb = a | move(5, 0, 0)${paint("green", "0, 0.6, 0")}\nc = b | move(5, 0, 0)${paint("blue", "0, 0, 0.8")}\nfar = box(2, 2, 2) | move(30, 0, 0)\n`, order[0]);
    await playground.fit("1");
    await playground.parts.getByRole("button", { name: order[1], exact: true }).click({ modifiers: ["ControlOrMeta"] });
    const before = await textOf(page);
    /** Where the middle of each colour is, in the unit of the script. */
    let scale: ((column: number) => number) | null = null;
    const places = async () => {
      await playground.cameraStops();
      const picture = await Picture.take(page);
      const middles = [0, 1, 2].map((channel) => {
        const columns = Array.from({ length: picture.width }, (_, at) => at).filter((at) => {
          const colour = picture.colour(at / picture.width, 0.52, 1);
          return [0, 1, 2].every((other) => other === channel || colour[channel] > colour[other] * 2 + 20);
        });
        return (columns[0] + columns.at(-1)!) / 2;
      });
      scale ??= ((from, unit) => (column: number) => (column - from) / unit)(middles[0], (middles[2] - middles[0]) / 10);
      return middles.map((column) => Math.round(scale!(column) * 2) / 2);
    };
    expect(await places()).toEqual([0, 5, 10]);
    await playground.middle().then(({ x, y }) => page.mouse.move(x, y + 200));
    for (const key of ["g", "x", "1", "0"]) await page.keyboard.press(key);
    // `a` stands before `c` was: in the hand and after it, the two are 10 further, and nothing else is.
    expect(await places()).toEqual([10, 5, 20]);
    await page.keyboard.press("Enter");
    await expect(playground.script).toContainText("move(10, 0, 0)");
    expect(await places()).toEqual([10, 5, 20]);
    await undo(page).click();
    await expect.poll(() => textOf(page)).toBe(before);
    expect(await places()).toEqual([0, 5, 10]);
  });
}

test.describe("a scene that comes after the script changed again", () => {
  /** What the engine says waits while there is a list for it. */
  const late = async (playground: Playground, page: Page, line: string) => {
    await page.addInitScript(() => {
      const { set } = Object.getOwnPropertyDescriptor(Worker.prototype, "onmessage")!;
      Object.defineProperty(Worker.prototype, "onmessage", {
        set(hears: (event: MessageEvent) => void) {
          set!.call(this, (event: MessageEvent) => (self.late ? self.late.push(() => hears(event)) : hears(event)));
        },
      });
    });
    await page.reload();
    await playground.replaceScript(TABLE);
    await expect(playground.partNames).toHaveText(["leg", "top", "vase"]);
    await playground.parts.getByRole("button", { name: "vase", exact: true }).click();
    await expect(playground.properties.getByRole("heading")).toHaveText("vase");
    await page.evaluate(() => void (self.late = []));
    await playground.script.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(line);
    await expect.poll(() => page.evaluate(() => self.late!.length)).toBe(1);
    return () =>
      page.evaluate(() => {
        const { late } = self;
        self.late = undefined;
        for (const say of late!) say();
      });
  };

  test("leaves a new part selected", async ({ playground, page }) => {
    const arrives = await late(playground, page, "cup = cyl(3, 9) | on(top)\n");
    await page.getByRole("region", { name: "3D view" }).getByRole("button", { name: "Add a shape" }).click();
    await page.getByRole("group", { name: "Add a shape" }).getByRole("button", { name: "Box" }).click();
    await expect(playground.script).toContainText("box_1 = box(");
    await arrives();
    await expect(playground.partNames).toHaveText(["box_1", "cup", "leg", "top", "vase"]);
    await expect(playground.properties.getByRole("heading")).toHaveText("box_1");
  });

  test("selects nothing that is deleted since", async ({ playground, page }) => {
    // The late scene still has the vase, and the script has it no more.
    const arrives = await late(playground, page, "cup = cyl(3, 9) | on(top)\n");
    await playground.replaceScript(TABLE.replace(/vase.*\n/, ""));
    await arrives();
    await expect(playground.partNames).toHaveText(["leg", "top"]);
    await expect(playground.properties).toBeHidden();
    // It is not selected either when a part with its name comes back.
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(playground.partNames).toContainText(["vase"]);
    await expect(playground.properties).toBeHidden();
  });
});

declare global {
  interface Window {
    late?: (() => void)[];
  }
}
