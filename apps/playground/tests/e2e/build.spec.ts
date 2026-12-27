import { expect, test } from "./playground.ts";

const STOOL = `units("mm")
base = cyl(40, 8, z0=0)
  | mat("oak", color=(0.6, 0.4, 0.2))
post = cyl(6, 80, z0=8)
seat = cyl(45, 6, z0=88)
`;
const write = (script: string) => ({ blocks: [{ tool: "write_script", input: { script } }] });
const say = (text: string) => ({ blocks: [{ text }] });

test("a scene is on the screen without a key, and a click selects a part of it", async ({ playground, page }) => {
  await expect(playground.partNames).toHaveText(["bulb", "foot", "shade", "stem", "switch"]);

  const view = (await page.locator("canvas").boundingBox())!;
  await expect(async () => {
    // The foot of the lamp is below the middle of the view.
    for (let y = 0.95; y > 0.5; y -= 0.05) {
      await page.mouse.click(view.x + view.width * 0.38, view.y + view.height * y);
      if (await playground.properties.isVisible()) break;
    }
    await expect(playground.properties.getByRole("heading")).toHaveText("foot", { timeout: 1000 });
  }).toPass();
  await expect(page.locator(".code-part").first()).toContainText("foot = cyl");
});

test("each part appears when its line ends, while Claude is still writing", async ({ playground, claude }) => {
  claude.willAnswer({ ...write(STOOL), holdAfter: "seat = cyl(45" }, say("A stool."));
  await playground.ask("A stool");
  await playground.giveKey();
  await claude.held;

  await expect(playground.partNames).toHaveText(["base", "post"]);
  await expect(playground.script).toContainText("seat = cyl(4");
  await expect(playground.scriptError).toBeHidden();

  claude.resume();
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  await expect(playground.conversation).toContainText("A stool.");
  await expect(playground.send).toBeVisible();
});

test("one undo takes back everything Claude did in one turn", async ({ playground, page, claude }) => {
  claude.willAnswer(write(STOOL), { blocks: [{ tool: "edit_script", input: { old_text: "cyl(45, 6", new_text: "cyl(60, 6" } }] }, say("Done."));
  await playground.ask("A stool");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Done.");
  await expect(playground.script).toContainText("cyl(60, 6");

  await playground.script.click();
  await page.keyboard.press("ControlOrMeta+Z");

  await expect(playground.script).toContainText("Desk lamp");
  await expect(playground.partNames).toHaveText(["bulb", "foot", "shade", "stem", "switch"]);
});

test("a follow-up carries the script as the person left it", async ({ playground, claude }) => {
  claude.willAnswer(write(STOOL), say("A stool."), say("I kept your cushion."));
  await playground.ask("A stool");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A stool.");

  await playground.replaceScript(`${STOOL}cushion = cyl(44, 10, z0=94)\n`);
  await expect(playground.partNames).toHaveText(["base", "cushion", "post", "seat"]);
  await playground.ask("Is it comfortable?");
  await expect(playground.conversation).toContainText("I kept your cushion.");

  const last = claude.received.at(-1)!.body.messages.at(-1)!;
  expect(last.content.map(({ text }) => text).join("\n")).toContain("cushion = cyl(44, 10, z0=94)");
});

test("Claude looks at the scene and measures it", async ({ playground, claude }) => {
  claude.willAnswer(
    write(STOOL),
    { blocks: [{ tool: "look", input: { view: "iso" } }, { tool: "check", input: { part: "seat" } }] },
    say("It stands."),
  );
  await playground.ask("A stool");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("It stands.");

  await expect(playground.conversation.getByRole("button", { name: "Open the picture" })).toBeVisible();
  const results = claude.received.at(-1)!.body.messages.at(-1)!.content;
  expect(results.map(({ is_error }) => is_error)).toEqual([false, false]);
  expect(JSON.stringify(results[0].content)).toContain('"media_type":"image/webp"');
  expect(JSON.stringify(results[1].content)).toContain("seat");
});

test("a number that did not come true goes back to Claude, and measuring changes nothing", async ({ playground, page, claude }) => {
  claude.willAnswer(
    write(STOOL),
    { blocks: [{ tool: "check", input: { part: "seat", expect: ["abs(size_x(seat) - 120) < 1", "abs(size_x(seat) - 90) < 1", "size_x(chair) == 90"] } }] },
    { blocks: [{ tool: "edit_script", input: { old_text: "cyl(45, 6", new_text: "cyl(60, 6" } }] },
    { blocks: [{ tool: "check", input: { expect: ["abs(size_x(seat) - 120) < 1"] } }] },
    say("The seat is 120 mm wide."),
  );
  await playground.ask("A stool with a seat of 120 mm");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("The seat is 120 mm wide.");

  const heard = claude.received.slice(1).map(({ body }) => JSON.stringify(body.messages.at(-1)!.content));
  expect(heard[1]).toMatch(/< 1: NO, the left side is 30\.0+ and the right side is 1\.0+/);
  expect(heard[1]).toMatch(/abs\(size_x\(seat\) - 90\) < 1: yes/);
  expect(heard[1]).toMatch(/size_x\(chair\) == 90: cannot tell/);
  expect(heard[1]).toMatch(/walls: thinnest 6 across z at/);
  expect(heard[3]).toMatch(/< 1: yes/);
  await expect(playground.script).not.toContainText("assert");
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);

  // The two checks are no steps of the history: one undo still takes back the whole turn.
  await playground.script.click();
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(playground.script).toContainText("Desk lamp");
});

test("while the script has an error, the measures say that they are of the scene before it", async ({ playground, claude }) => {
  claude.willAnswer(
    write(STOOL),
    { blocks: [{ tool: "edit_script", input: { old_text: "cyl(45, 6", new_text: "cylinder_of_doom(60, 6" } }] },
    { blocks: [{ tool: "check", input: { part: "seat", expect: ["abs(size_x(seat) - 90) < 1"] } }] },
    say("The seat is still the old one."),
  );
  await playground.ask("A wider seat");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("The seat is still the old one.");

  const heard = JSON.stringify(claude.received.at(-1)!.body.messages.at(-1)!.content);
  expect(heard).toMatch(/This is an earlier scene: the script as it is now has an error.*< 1: yes/);
});

test("the demo builds a scene and asks Anthropic for nothing", async ({ playground, page, claude }) => {
  await page.getByRole("button", { name: "Watch a scripted demo" }).click();

  await expect(playground.conversation).toContainText("263 mm tall", { timeout: 50_000 });
  await expect(playground.partNames).toHaveText(["base", "collar", "pad", "plate", "post", "saddle"]);
  expect(claude.received).toHaveLength(0);
});

test("the demo needs no network once the first scene is there", async ({ playground, page }) => {
  // The client of the API is the last thing that the page gets, and it gets it when it has nothing else to do.
  const hasClient = () =>
    page.evaluate(async () => {
      const files = performance.getEntriesByType("resource").filter(({ name }) => name.endsWith(".js"));
      const texts = await Promise.all(files.map(async ({ name }) => (await fetch(name, { cache: "force-cache" })).text()));
      return texts.some((text) => text.includes("X-Stainless-Retry-Count"));
    });
  await expect.poll(hasClient).toBe(true);
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Watch a scripted demo" }).click();
  await expect(playground.script).toContainText("base_r", { timeout: 10_000 });
  await expect(playground.conversation).toContainText("263 mm tall", { timeout: 40_000 });
});

test("the demo never passes for Claude, and is gone from the conversation when Claude answers", async ({ playground, page, claude }) => {
  const label = page.getByText("Scripted demo, not written by Claude");
  await page.getByRole("button", { name: "Watch a scripted demo" }).click();
  await expect(playground.stop).toBeVisible();
  await expect(label).toBeInViewport();
  await expect(page.getByLabel("Model")).toBeHidden();
  await expect(playground.conversation).toContainText("263 mm tall", { timeout: 50_000 });
  await expect(playground.send).toBeVisible();
  await expect(label).toBeInViewport();

  claude.willAnswer(say("It holds one pair."));
  await playground.ask("How many pairs does it hold?");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("It holds one pair.");
  await expect(label).toBeHidden();
  await expect(playground.conversation).not.toContainText("263 mm tall");
});

test("the camera goes with Claude only when a part leaves the view", async ({ playground, page, claude }) => {
  const edit = (from: string, to: string) => ({ blocks: [{ tool: "edit_script", input: { old_text: from, new_text: to } }] });
  await playground.work('units("mm")\nplate = box(30, 30, 4)\n', "plate");
  await playground.fit("7");
  const { x, y, height } = await playground.middle();

  claude.willAnswer(edit("box(30, 30, 4)", "box(6, 6, 4)"), say("Smaller."), edit("box(6, 6, 4)", "box(6, 6, 4) | move(500, 0, 0)"), say("Moved."));
  await playground.ask("Smaller");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("Smaller.");
  await expect(playground.send).toBeVisible();
  await playground.cameraStops();
  await page.mouse.click(x + height * 0.2, y);
  await expect(playground.properties).toBeHidden();

  await playground.ask("Move it away");
  await expect(playground.conversation).toContainText("Moved.");
  await expect(playground.send).toBeVisible();
  await playground.cameraStops();
  await page.mouse.click(x, y);
  await expect(playground.properties).toContainText("6 × 6 × 4 mm");
});

test("the start of the lines stays in sight after Claude writes a long one", async ({ playground, page, claude }) => {
  const points = Array.from({ length: 40 }, (_, i) => `(${i}, ${i % 2 ? 9 : 5})`).join(", ");
  const script = `units("mm")\nplate = box(80, 80, 2, z0=0)\nwave = extrude2d([(0, 0), ${points}, (39, 0)], 0, 4)\n  | move(0, 0, 10)\n`;
  claude.willAnswer(write(script), say("A wave."));
  await playground.ask("A wave");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A wave.");
  await expect(playground.partNames).toHaveText(["plate", "wave"]);
  expect(await page.locator(".cm-scroller").evaluate((element) => element.scrollLeft)).toBe(0);
});
