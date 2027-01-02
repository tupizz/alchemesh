import { Picture } from "./picture.ts";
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

  await expect(playground.conversation.getByRole("button", { name: "The scene after this answer, open it large" })).toBeVisible();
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

test("Claude hears what its edits did to the parts around, once for each answer, and that a comparison proves nothing", async ({ playground, claude }) => {
  claude.willAnswer(
    {
      blocks: [
        { tool: "edit_script", input: { old_text: "cyl(45, 6, z0=88)", new_text: "cyl(45, 6, z0=120)" } },
        { tool: "edit_script", input: { old_text: "cyl(45, 6, z0=120)", new_text: "cyl(60, 6, z0=92)" } },
      ],
    },
    { blocks: [{ tool: "edit_script", input: { old_text: "cyl(60, 6, z0=92)", new_text: "cyl(60, 6, z0=88)" } }, { tool: "check", input: { expect: ["volume(seat) > 0"] } }] },
    { blocks: [{ tool: "check", input: { expect: ["abs(size_x(seat) - 120) < 1", "volume(seat) > 0"] } }] },
    say("The seat is 120 mm wide, and it sits on the post."),
  );
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  await playground.ask("A seat of 120 mm");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("and it sits on the post.");

  const heard = claude.received.slice(1).map(({ body }) => body.messages.at(-1)!.content.map(({ content }) => String(content)));
  // Between the two edits the seat was in the air as well, and that is over.
  expect(heard[0][0]).not.toContain("Since the message");
  expect(heard[0][1]).toMatch(/Since the message: changed seat\. All other parts are as they were\..*\n- seat no longer touches post\.\nin the air: nothing holds seat\. .*$/);
  expect(heard[1][0]).toMatch(/Since the message: changed seat\. All other parts are as they were\.$/);
  expect(heard[1][1]).toBe("volume(seat) > 0: yes, as before the change\nAll of this was true before the change too. It shows what stayed, and not that the request came true.");
  expect(heard[2][0]).toMatch(/< 1: yes\nvolume\(seat\) > 0: yes, as before the change$/);
});

test("Claude hears that a mug is in the air because its table has no place, once, and nothing when the table is back", async ({ playground, claude }) => {
  const scene = `units("mm")
floor = box(2000, 1600, 10, z0=-10)
chair = box(800, 820, 290, z0=0)
table_top = cyl(260, 25, z0=500)
pedestal = cyl(35, 500, z0=0)
mug = cyl(40, 95, z0=525, at=(660, -40, 0)) | cut(cyl(34, 95, z0=540, at=(660, -40, 0)))
mug_handle = torus(22, 5, at=(702, -40, 572), rot=(90, 0, 0))`;
  const edit = (from: string, to: string) => ({ tool: "edit_script", input: { old_text: from, new_text: to } });
  claude.willAnswer(
    write(scene),
    { blocks: [edit("chair = box(800", "chair = box(780")] },
    { blocks: [edit("z0=500)", "z0=500, at=(660, -40, 0))"), edit("cyl(35, 500, z0=0)", "cyl(35, 500, z0=0, at=(660, -40, 0))")] },
    say("A chair, and a table with a mug."),
  );
  await playground.ask("A chair beside a table with a mug");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A chair, and a table with a mug.");

  const heard = claude.received.slice(1).map(({ body }) => body.messages.at(-1)!.content.map(({ content }) => String(content)).join("\n"));
  expect(heard.map((report) => /in the air: nothing holds (.*?)\. /.exec(report)?.[1])).toEqual(["mug + mug_handle", undefined, undefined]);
});

/** What the free trial wrote on 1 January 2027 when somebody asked for a ceramic mug with a spoon beside it. */
const FULL_MUG = `units("mm")

# Caneca de cerâmica com colher ao lado. Mude os números e observe.
mug_r = 40      # raio externo
mug_h = 95      # altura
wall = 4        # espessura da parede
spoon_x = 125   # posição da colher
spoon_y = -30

glaze = "#f2efe8"

body = cyl(mug_r, mug_h, z0=0, segs=96)
  | bevel(top_rim, 2, segs=3)
  | mat("ceramic", color=glaze, roughness=0.35)

cavity = cyl(mug_r - wall, mug_h, z0=wall, segs=96)

_handle_path = bezier([(mug_r - 4, 0, mug_h - 12), (mug_r + 30, 0, mug_h - 8), (mug_r + 34, 0, 30), (mug_r - 4, 0, 24)], segs=24)
handle = tube(_handle_path, r=6)
  | mat("ceramic", color=glaze, roughness=0.35)

mug = body | cut(cavity) | add(handle)

_bowl = ellipse2d(15, 22, at=(0, 0))
_stem = slot2d(105, 12, at=(72, 0))
spoon_profile = _bowl | union2d(_stem)

spoon = extrude2d(spoon_profile, 0, 3, holes=[])
  | move(spoon_x, spoon_y, 0)
  | mat("steel", roughness=0.3)
`;

test("Claude hears which pieces of a mug stayed in the scene, and the follow-ups work on the one that it repaired", async ({ playground, claude }) => {
  const edit = (from: string, to: string) => ({ tool: "edit_script", input: { old_text: from, new_text: to } });
  claude.willAnswer(
    write(FULL_MUG),
    { blocks: [edit("body = cyl", "_body = cyl"), edit("cavity = cyl", "_cavity = cyl"), edit("handle = tube", "_handle = tube"), edit("mug = body | cut(cavity) | add(handle)", "mug = _body | cut(_cavity) | add(_handle)")] },
    say("A mug with a spoon."),
    { blocks: [edit("tube(_handle_path, r=6)", "tube(_handle_path, r=8)")] },
    say("A larger handle."),
    { blocks: [edit('r=8)\n  | mat("ceramic", color=glaze', 'r=8)\n  | mat("ceramic", color="#2f4f8f"')] },
    say("A blue handle."),
  );
  await playground.ask("Faça uma caneca de cerâmica com uma colher ao lado. Comece a cena do zero.");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A mug with a spoon.");
  await expect(playground.partNames).toHaveText(["mug", "spoon"]);
  await playground.ask("Aumenta só a alça");
  await expect(playground.conversation).toContainText("A larger handle.");
  await playground.ask("Muda só a cor dela");
  await expect(playground.conversation).toContainText("A blue handle.");
  await expect(playground.partNames).toHaveText(["mug", "spoon"]);

  const heard = claude.received.map(({ body }) => body.messages.at(-1)!.content.map(({ content }) => String(content ?? "")).join("\n"));
  expect(heard.map((report) => /left in the scene: (.*?)\. /.exec(report)?.[1])).toEqual([undefined, "cavity only cuts mug; body and handle are there twice, alone and in mug", ...Array(5).fill(undefined)]);
});

test("a follow-up on a mug that was already full says so when it changes the mug, and not when it changes the spoon", async ({ playground, claude }) => {
  const edit = (from: string, to: string) => ({ blocks: [{ tool: "edit_script", input: { old_text: from, new_text: to } }] });
  await playground.replaceScript(FULL_MUG);
  await expect(playground.partNames).toHaveText(["body", "cavity", "handle", "mug", "spoon"]);
  claude.willAnswer(edit("0, 3, holes", "0, 4, holes"), say("A thicker spoon."), edit("tube(_handle_path, r=6)", "tube(_handle_path, r=8)"), say("A larger handle."));
  await playground.ask("Só a colher mais grossa");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A thicker spoon.");
  await playground.ask("Aumenta só a alça");
  await expect(playground.conversation).toContainText("A larger handle.");

  const heard = claude.received.map(({ body }) => body.messages.at(-1)!.content.map(({ content }) => String(content ?? "")).join("\n"));
  expect(heard.map((report) => report.includes("left in the scene: cavity only cuts mug; body and handle"))).toEqual([false, false, false, true]);
  // The page itself changes nothing that the person wrote.
  await expect(playground.partNames).toHaveText(["body", "cavity", "handle", "mug", "spoon"]);
});

test("the scene before is the one that the person sent the message about, also after a change by hand", async ({ playground, claude }) => {
  const check = { blocks: [{ tool: "check", input: { expect: ["abs(size_x(seat) - 120) < 1"] } }] };
  const edit = (from: string, to: string) => ({ blocks: [{ tool: "edit_script", input: { old_text: from, new_text: to } }] });
  claude.willAnswer(edit("cyl(45, 6", "cyl(60, 6"), check, say("First."), edit("cyl(6, 80", "cyl(8, 80"), check, say("Second."));
  await playground.replaceScript(STOOL);
  await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
  await playground.ask("A wider seat");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("First.");
  // Sent at once, before the page draws what the person typed.
  await playground.replaceScript(STOOL.replace("cyl(45, 6", "cyl(60, 6").replace("cyl(40, 8", "cyl(42, 8"));
  await playground.ask("A thicker post");
  await expect(playground.conversation).toContainText("Second.");

  const heard = claude.received.map(({ body }) => String(body.messages.at(-1)!.content.at(-1)!.content));
  expect(heard[2]).toMatch(/< 1: yes$/);
  expect(heard[4]).toContain("Since the message: changed post.");
  expect(heard[5]).toMatch(/< 1: yes, as before the change\n/);
});

for (const [when, waits] of [["while its scene is still being made", 300], ["before its scene had its turn", 0]] as const) {
  test(`a change by hand is not one of Claude's, also when the message goes ${when}`, async ({ playground, page, claude }) => {
    const check = { blocks: [{ tool: "check", input: { expect: ["size_x(base) > 82"] } }] };
    claude.willAnswer(say("Hello."), { blocks: [{ tool: "edit_script", input: { old_text: "cyl(6, 80", new_text: "cyl(8, 80" } }] }, check, say("Done."));
    await playground.replaceScript(STOOL);
    await expect(playground.partNames).toHaveText(["base", "post", "seat"]);
    await playground.ask("Hello");
    await playground.giveKey();
    await expect(playground.conversation).toContainText("Hello.");
    // A slow computer: the engine gets everything a second late.
    await page.evaluate(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, ...message: unknown[]) {
        setTimeout(() => Reflect.apply(post, this, message), 1000);
      };
    });
    if (!waits) {
      await playground.replaceScript(`${STOOL}# still busy with this\n`);
      await page.waitForTimeout(300);
    }
    await playground.replaceScript(STOOL.replace("cyl(40, 8", "cyl(42, 8"));
    await page.waitForTimeout(waits);
    await playground.ask("A thicker post");
    await expect(playground.conversation).toContainText("Done.");

    const heard = claude.received.map(({ body }) => String(body.messages.at(-1)!.content.at(-1)!.content));
    expect(heard[2]).toContain("Since the message: changed post.");
    expect(heard[3]).toMatch(/size_x\(base\) > 82: yes, as before the change/);
  });
}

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

/** The legs are the highest and the deepest, the seat is the widest, and the back is as wide and further up. */
const BENCH = `units("m")
legs = [box(0.04, 0.6, 0.82, at=(x, 0.04, 0.41)) for x in [-0.53, 0.53]] | mat("iron", color=(0.1, 0.1, 0.1))
seat = box(1.3, 0.4, 0.03, at=(0, -0.05, 0.4)) | mat("oak", color=(0.5, 0.5, 0.5))
back = box(1.3, 0.03, 0.35, at=(0, 0.3, 0.62)) | mat("red", color=(0.9, 0.02, 0.02))
`;
const isBack = (red: number, green: number, blue: number) => red > 100 && green < red / 2 && blue < red / 2;

test("the last part of a new scene is whole in the view, also when it fits in the box around the others", async ({ playground, page, claude }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  claude.willAnswer(write(BENCH), say("A bench."));
  await playground.ask("A bench");
  await playground.giveKey();
  await expect(playground.conversation).toContainText("A bench.");
  await expect(playground.send).toBeVisible();
  await playground.cameraStops();
  const picture = await Picture.take(page);
  const columns = picture.find(isBack).map(([column]) => column);
  expect(columns.length).toBeGreaterThan(1000);
  expect(Math.max(...new Set(columns))).toBeLessThan(picture.width * 0.98);
  expect(Math.min(...new Set(columns))).toBeGreaterThan(picture.width * 0.02);
});

for (const width of [360, 390, 768])
  test(`no button lies over the end of a wide scene in a window of ${width}`, async ({ playground, page }) => {
    await playground.replaceScript(BENCH);
    await expect(playground.partNames).toHaveText(["back", "legs", "seat"]);
    await page.setViewportSize({ width, height: 844 });
    await playground.fit();
    const view = (await page.locator(".viewport canvas").boundingBox())!;
    const buttons = await Promise.all(["Frame all", "Perspective"].map((name) => page.getByRole("button", { name }).boundingBox()));
    const picture = await Picture.take(page);
    const columns = picture.find(isBack).map(([column]) => column);
    expect(columns.length).toBeGreaterThan(1000);
    const end = view.x + (Math.max(...new Set(columns)) / picture.width) * view.width;
    for (const button of buttons) expect(end).toBeLessThan(button!.x);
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
