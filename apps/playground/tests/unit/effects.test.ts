/** What a change did to the scene besides what it was for: the model reads it after its edit, and hears when a comparison proves nothing. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { FIRST_SCRIPT } from "../../src/demo/scenes.ts";
import { Session } from "../../src/engine/session.ts";

const engine = await loadAlchemesh();
const session = (script: string) => {
  const session = new Session(engine as never);
  const result = session.run(script);
  assert.ok(result.ok, "message" in result ? result.message : "");
  return session;
};
const effects = (before: string, after: string) => session(after).effects([before])[0];

/** A desk with a lamp that stands on it, a drawer under its top, a shelf on the wall and three books on the shelf. */
const ROOM = `units("cm")
floor = box(400, 300, 10, at=(0, 0, -5))
wall = box(400, 10, 260, at=(0, 155, 130))
desk = box(120, 60, 4, at=(0, 0, 72)) | add(box(4, 50, 70, at=(-55, 0, 35))) | add(box(4, 50, 70, at=(55, 0, 35)))
drawer = box(40, 50, 12, at=(20, 0, 64))
lamp = cyl(8, 40, at=(-30, 0, 93.8))
shelf = box(100, 20, 3, at=(0, 140, 150))
book = inst(box(4, 18, 24), at=[(x, 140, 163.4) for x in [-10, 0, 10]], name="book")
`;
const change = (from: string, to: string, script = ROOM) => {
  assert.equal(script.split(from).length, 2, from);
  return script.replace(from, to);
};

test("the parts that changed are named, and nothing else is said when all is well", () => {
  assert.equal(effects(ROOM, change("cyl(8, 40", "cyl(9, 40")), "Since the message: changed lamp. All other parts are as they were.");
  assert.equal(effects(ROOM, `${ROOM}rug = box(100, 80, 1, at=(0, -90, 0.5))\n`), "Since the message: new rug. All other parts are as they were.");
  assert.equal(effects(ROOM, change("lamp = ", "light = ")), "Since the message: new light, gone lamp. All other parts are as they were.");
  assert.equal(effects(ROOM, change("shelf = box(100, 20, 3, at=(0, 140, 150))", 'shelf = box(100, 20, 3, at=(0, 140, 150)) | mat("pine", color=(0.8, 0.6, 0.4))')), "Since the message: changed shelf. All other parts are as they were.");
});

test("the scene before is the newest one that runs", () => {
  const byHand = change("cyl(8, 40", "cyl(9, 40");
  const after = change("box(100, 20, 3", "box(90, 20, 3", byHand);
  assert.match(session(after).effects([byHand, ROOM])[0], /changed shelf\. /);
  assert.match(session(after).effects(["oops = ", ROOM])[0], /changed lamp, shelf\. /);
  assert.equal(session(byHand).effects([byHand, ROOM])[0], "");
  assert.match(session(after).check(undefined, ["size_x(lamp) > 17"], [byHand, ROOM]), /yes, as before/);
  assert.match(session(after).check(undefined, ["size_x(lamp) > 17"], ["oops = ", ROOM]), /: yes$/m);
});

test("there is nothing to say when nothing changed, when nothing stayed, and when there was no scene", () => {
  assert.equal(effects(ROOM, `${ROOM}# a note\n`), "");
  assert.equal(effects(ROOM, "ball = sphere(3)"), "");
  assert.equal(effects("", ROOM), "");
  assert.equal(effects("lamp = cylinder_of_doom(3)", ROOM), "");
});

test("a copy that goes away does not make the others look changed", () => {
  assert.equal(effects(ROOM, change("[-10, 0, 10]", "[0, 10]")), "Since the message: changed book copies (2 as they were, 1 gone). All other parts are as they were.");
  assert.equal(effects(ROOM, change("[-10, 0, 10]", "[-10, 0, 10, 20, 30]")), "Since the message: changed book copies (3 as they were, 2 new). All other parts are as they were.");
  const row = change("book = inst(box(4, 18, 24), at=[(x, 140, 163.4) for x in [-10, 0, 10]], name=\"book\")", "novel = box(4, 18, 24, at=(0, 140, 163.4))");
  assert.equal(effects(ROOM, row), "Since the message: new novel, gone 3 book copies. All other parts are as they were.");
  assert.equal(effects(row, ROOM), "Since the message: new 3 book copies, gone novel. All other parts are as they were.");
});

test("a part that now goes into one that nobody touched is named, whether it moved, grew or is new", () => {
  // The shelf ends where the wall begins, at y=150.
  assert.match(effects(ROOM, change("shelf = box(100, 20, 3", "shelf = box(100, 60, 3")), /\n- shelf now goes into wall\.$/m);
  assert.match(effects(ROOM, change("at=(20, 0, 64)", "at=(40, 0, 64)")), /\n- drawer now goes into desk\.$/m);
  // It hangs from nothing and its middle is in the desk.
  assert.match(effects(ROOM, `${ROOM}pole = box(3, 3, 200, at=(30, 0, 100.5))\n`), /\n- pole now goes into desk\.\n- pole now goes into drawer\.$/m);
});

test("what crosses on purpose is no news", () => {
  // The legs of a new thing stand a little in the floor.
  assert.doesNotMatch(effects(ROOM, `${ROOM}stool = box(30, 30, 46, at=(-120, -80, 22))\n`), /goes into/);
  // One more of a family that already goes into the shelf, and one that takes the place of another.
  const pegs = `${ROOM}peg_1 = cyl(1, 10, at=(-40, 140, 150))\npeg_2 = cyl(1, 10, at=(-30, 140, 150))\n`;
  assert.doesNotMatch(effects(pegs, `${pegs}peg_3 = cyl(1, 10, at=(30, 140, 150))\n`), /goes into/);
  assert.doesNotMatch(effects(pegs, change("peg_2 = cyl(1, 10", "hook = cyl(1.5, 10", pegs)), /goes into/);
  // One board in place of two, on hooks of which it meets another one than they did.
  const board = (parts: string) => `${ROOM}hook = inst(cyl(1, 12, axis=y), at=[(x, 146, 200) for x in [-60, -20, 20]], name="hook")\n${parts}`;
  const boards = board("sign_1 = box(20, 4, 10, at=(-60, 142, 200))\nsign_2 = box(20, 4, 10, at=(20, 142, 200))\n");
  assert.doesNotMatch(effects(boards, board("sign = box(100, 4, 10, at=(-20, 142, 200))\n")), /goes into/);
  assert.doesNotMatch(effects(boards, board("plank = box(100, 4, 10, at=(-20, 142, 200))\n")), /goes into/);
  // It went into the desk before, and still does as far.
  const clamp = `${ROOM}clamp = box(6, 6, 10, at=(55, 0, 72))\n`;
  assert.doesNotMatch(effects(clamp, change("clamp = box(6, 6, 10", "clamp = box(6.5, 6, 10", clamp)), /goes/);
});

test("a part that comes off what it touched is named, and a scene that is taken apart is not", () => {
  assert.match(effects(ROOM, change("cyl(8, 40, at=(-30, 0, 93.8))", "cyl(8, 30, at=(-30, 0, 93.8))")), /\n- lamp no longer touches desk\.$/m);
  // The desk goes down and leaves the lamp in the air.
  assert.match(effects(ROOM, change("box(120, 60, 4, at=(0, 0, 72))", "box(120, 60, 4, at=(0, 0, 62))")), /\n- desk no longer touches lamp\.$/m);
  const apart = ROOM.replace("at=(0, 0, 72)", "at=(0, 0, 172)").replace("at=(20, 0, 64)", "at=(20, 0, 24)").replace("93.8", "293.8").replace("at=(0, 140, 150)", "at=(0, 40, 150)").replace("163.4", "263.4");
  assert.doesNotMatch(effects(ROOM, apart), /no longer/);
});

test("a part that grows from its middle, and so sinks into what holds it, says how far", () => {
  // A knob of radius 5 stands on a post, 1 deep. Twice as large about its middle, it is 6 deep.
  const post = 'units("cm")\nbase = box(30, 30, 4, z0=0)\npost = box(20, 20, 40, z0=4)\nknob = sphere(5, segs=32) | move(0, 0, 48)\n';
  const [, now, then] = /\n- knob goes ([\d.]+) into post, and went ([\d.]+) before\.$/m.exec(effects(post, change("sphere(5", "sphere(10", post)))!.map(Number);
  assert.ok(Math.abs(now - 6) < 0.1 && Math.abs(then - 1) < 0.1, `${now} ${then}`);
  // Lifted by as much as it grew, it sits as before.
  assert.doesNotMatch(effects(post, post.replace("sphere(5", "sphere(10").replace("48", "53")), /goes/);
});

test("many alike share a few lines", () => {
  const rows = (depth: number) => `units("cm")\nfloor = box(400, 100, 10, at=(0, 0, -5))\nwall = box(400, 10, 200, at=(0, 45, 100))\n${Array.from({ length: 12 }, (_, i) => `tile_${i} = box(20, ${depth}, 5, at=(${30 * i - 170}, 20, ${20 + 10 * i}))`).join("\n")}\n`;
  const lines = effects(rows(20), `${rows(60)}rail = box(380, 4, 4, at=(0, -40, 150))\nbeam = box(380, 4, 4, at=(0, -40, 170))\n${Array.from({ length: 16 }, (_, i) => `stone_${i} = box(5, 5, 5, at=(${20 * i - 170}, -20, 100))`).join("\n")}\n`).split("\n");
  assert.ok(lines.length <= 7, lines.join("\n"));
  assert.match(lines.join("\n"), /tile_0 and 11 more like it now go into wall/);
  assert.ok(lines.join("\n").length < 700, lines.join("\n"));
});

test("a scene with more copies than the engine compares says nothing about what touches", () => {
  const field = (n: number) => `field = box(200, 200, 2, at=(0, 0, -1))\nblade = inst(box(0.1, 0.1, 3), at=[(i % 80 - 40, i // 80 - 40, 1) for i in range(${n})], name="blade")\n`;
  assert.equal(effects(field(6000), `${field(6000)}post = box(1, 1, 30, at=(0, 0, 14))\n`), "Since the message: new post. All other parts are as they were.");
});

test("a comparison that already held says that it shows what stayed", () => {
  const wider = session(change("box(120, 60, 4", "box(140, 60, 4"));
  const before = ROOM;
  const [first, second, third, end, ...rest] = wider.check(undefined, ["abs(size_x(desk) - 140) < 0.1", "abs(size_y(desk) - 60) < 0.1", "size_x(desk) < 100"], [before]).split("\n");
  assert.equal(first, "abs(size_x(desk) - 140) < 0.1: yes");
  assert.equal(second, "abs(size_y(desk) - 60) < 0.1: yes, as before the change");
  assert.match(third, /: NO, the left side is 140\.0+ /);
  // One of them does show the change, so there is no more to say.
  assert.equal(end, undefined);
  assert.deepEqual(rest, []);
});

test("when all of them already held, the answer says that the change is not shown", () => {
  const wider = session(change("box(120, 60, 4", "box(140, 60, 4"));
  const lines = wider.check(undefined, ["volume(desk) > 0", "clearance(desk, shelf) > 10"], [ROOM]).split("\n");
  assert.deepEqual(lines, [
    "volume(desk) > 0: yes, as before the change",
    "clearance(desk, shelf) > 10: yes, as before the change",
    "All of this was true before the change too. It shows what stayed, and not that the request came true.",
  ]);
});

test("what cannot be told of the scene before is not said", () => {
  const yes = ["volume(desk) > 0: yes"];
  // Nothing changed yet, there was no scene, and it had an error.
  for (const before of [ROOM, undefined, "", "desk = boxx(1)"]) assert.deepEqual(session(ROOM).check(undefined, ["volume(desk) > 0"], before === undefined ? undefined : [before]).split("\n"), yes);
  // The part is new.
  assert.deepEqual(session(`${ROOM}rug = box(100, 80, 1, at=(0, -90, 0.5))\n`).check(undefined, ["size_x(rug) == 100"], [ROOM]).split("\n"), ["size_x(rug) == 100: yes"]);
  // The time was over.
  assert.deepEqual(session(change("box(120, 60, 4", "box(140, 60, 4")).check(undefined, ["volume(desk) > 0"], [ROOM], 0).split("\n"), yes);
});

test("to look at the scene before leaves the one of the page as it was", () => {
  const page = session(change("cyl(8, 40", "cyl(9, 40"));
  const seen = page.look("iso", "", 64);
  page.effects([ROOM]);
  page.check("lamp", ["volume(lamp) > 0"], [ROOM]);
  assert.deepEqual(page.look("iso", "", 64), seen);
  assert.match(page.check("lamp"), /size=\[18\.00,18\.00,40\.00\]/);
});

test("the report does not call every part new", () => {
  const page = new Session(engine as never);
  const result = page.run(ROOM);
  assert.ok(result.ok);
  assert.doesNotMatch(result.report, /^diff:/m);
  assert.match(result.report, /^- lamp: /m);
});

/** A chair, and a table with a mug beside it. The parts of the table have no place, so it stands in the chair. */
const CHAIR = `units("mm")
floor = box(2000, 1600, 10, z0=-10)
frame = box(800, 820, 180, z0=0)
back = box(800, 180, 470, z0=180, at=(0, 320, 0))
table_top = cyl(260, 25, z0=500)
pedestal = cyl(35, 500, z0=0)
mug = cyl(40, 95, z0=525, at=(660, -40, 0)) | cut(cyl(34, 95, z0=540, at=(660, -40, 0)))
mug_handle = torus(22, 5, at=(702, -40, 572), rot=(90, 0, 0))
`;
const TABLE_BACK = change("z0=500)", "z0=500, at=(660, -40, 0))", change("cyl(35, 500, z0=0)", "cyl(35, 500, z0=0, at=(660, -40, 0))", CHAIR));
/** What a model reads about parts in the air after each of these scripts, in one conversation that began with `before`. */
const inTheAir = (before: string, ...scripts: string[]) => {
  const page = session(before);
  return scripts.map((script) => {
    assert.ok(page.run(script).ok, script);
    return /^in the air: nothing holds (.*?)\. /.exec(page.effects([before])[1])?.[1] ?? "";
  });
};

test("parts that nothing holds are named once, also in the first scene, and again when a repair fails", () => {
  const rug = `${CHAIR}rug = box(300, 300, 2, z0=0, at=(-700, 0, 0))\n`;
  const moved = CHAIR.replaceAll("(660, -40, 0)", "(690, -40, 0)").replace("(702, -40", "(732, -40");
  assert.deepEqual(inTheAir("", CHAIR, rug, moved, TABLE_BACK), ["mug + mug_handle", "", "mug + mug_handle", ""]);
});

test("what the person already had in the air is no news, until the model moves it", () => {
  // The bulb of the lamp that the page starts with is in its shade, and touches nothing.
  const blue = FIRST_SCRIPT.replace("color=(0.76, 0.2, 0.12)", "color=(0.1, 0.2, 0.8)");
  const lower = blue.replace("tall*0.86 - 40)", "tall*0.86 - 50)");
  assert.notEqual(lower, blue);
  assert.deepEqual(inTheAir(FIRST_SCRIPT, blue, lower), ["", "bulb"]);
});

test("who asks what floats hears it each time", () => {
  const page = session(CHAIR);
  assert.match(page.effects([""])[1], /nothing holds mug \+ mug_handle\. /);
  for (const _ of [1, 2]) assert.match(page.check(""), /\nin the air: nothing holds mug \+ mug_handle\. /);
  page.run(TABLE_BACK);
  assert.doesNotMatch(page.check(""), /in the air/);
});

/** What the free trial wrote for a mug and a spoon: the tool that made the inside is a part too, so the mug is full. */
const MUG = `units("mm")
mug_r = 40
mug_h = 95
wall = 4
glaze = "#f2efe8"
body = cyl(mug_r, mug_h, z0=0, segs=96)
  | bevel(top_rim, 2, segs=3)
  | mat("ceramic", color=glaze, roughness=0.35)
cavity = cyl(mug_r - wall, mug_h, z0=wall, segs=96)
_handle_path = bezier([(mug_r - 4, 0, mug_h - 12), (mug_r + 30, 0, mug_h - 8), (mug_r + 34, 0, 30), (mug_r - 4, 0, 24)], segs=24)
handle = tube(_handle_path, r=6)
  | mat("ceramic", color=glaze, roughness=0.35)
mug = body | cut(cavity) | add(handle)
spoon = box(140, 12, 3, z0=0, at=(125, -30, 0)) | mat("steel", roughness=0.3)
`;
const leftovers = (before: string, after: string) => session(after).effects([before])[2];
/** The names that the line has, each with the part that it cuts or is in. */
const pieces = (after: string, before = "") => {
  const [, list] = /^left in the scene: (.*?)\. /.exec(leftovers(before, after)) ?? [];
  return list?.split("; ") ?? [];
};

test("what only cut a part, and what was joined to it, is named with what to write instead", () => {
  assert.equal(
    leftovers(FIRST_SCRIPT, MUG),
    "left in the scene: cavity only cuts mug; body and handle are there twice, alone and in mug. Start each of these names with _ wherever the script has it, as in _cavity, and it leaves the scene. Leave what the person wrote, and what is meant to be seen, as a peg in its hole.",
  );
  const repaired = MUG.replace(/\b(body|cavity|handle)\b/g, "_$1");
  assert.equal(leftovers(FIRST_SCRIPT, repaired), "");
  assert.deepEqual(pieces(MUG.replace(/\b(body|handle)\b/g, "_$1")), ["cavity only cuts mug"]);
});

test("a piece is found however the script puts the part together", () => {
  const start = 'units("mm")\nbody = cyl(40, 95, z0=0) | mat("ceramic")\nhole = cyl(36, 95, z0=4)\nknob = sphere(8, at=(42, 0, 50)) | mat("ceramic")\n';
  const [cuts, joined] = ["hole only cuts mug", "body is there twice, alone and in mug"];
  assert.deepEqual(pieces(`${start}mug = cut(body, hole)`), [cuts, joined]);
  assert.deepEqual(pieces(`${start}mug = body | cut([hole, cyl(3, 200, at=(0, 0, 0))])`), [cuts, joined]);
  assert.deepEqual(pieces(`${start}mug = body | cut(hole | move(0, 0, 1))`), [cuts, joined]);
  assert.deepEqual(pieces(`${start}mug = body | cut(hole) # the inside\nassert size_x(hole) > 70`), [cuts, joined]);
  assert.deepEqual(pieces(`${start}_open = body | cut(hole)\nmug = _open | add(knob)`), [cuts, "body and knob are there twice, alone and in mug"]);
  // A part that goes on under its own name is there once.
  assert.deepEqual(pieces(`${start}body = body | cut(hole)`), ["hole only cuts body"]);
});

test("a part that is there for itself is no leftover", () => {
  const oak = '| mat("oak")';
  const silent = {
    "a lid that made its own seat": `box_ = box(60, 60, 40, z0=0) ${oak}\nlid = box(50, 50, 6, z0=36) ${oak}\nbox_ = box_ | cut(lid)`,
    "a peg with its own colour": `plate = box(60, 60, 10) ${oak} | cut(cyl(3, 20))\npeg = cyl(5, 30, at=(20, 0, 0)) | mat("steel")\nplate = plate | cut(peg)`,
    "a peg of a scene without materials": "peg = cyl(5, 30)\nplate = box(60, 60, 10) | cut(peg)",
    "a cutter that the person wants to see": `tool = cyl(5, 30) | mat("ghost", color="red", alpha=0.3)\nplate = box(60, 60, 10) ${oak} | cut(tool)`,
    "a tool that is a part in another place as well": `bolt = cyl(3, 30)\nplate = box(60, 60, 10) ${oak} | cut(bolt)\nspare = bolt | move(100, 0, 0) | mat("steel")`,
    "a wheel that another wheel is made from": `wheel = cyl(20, 5) ${oak}\nother = wheel | move(0, 0, 30)\nturned = wheel | rot(90, 0, 0) | move(80, 0, 0)`,
    "a leg that is copied": `leg = box(4, 4, 40, z0=0) ${oak}\nlegs = inst(leg, at=[(30, 0, 0), (60, 0, 0)])`,
    "a cup that stands on the table that it was measured from": `table = box(90, 60, 4, z0=40) ${oak}\ncup = cyl(4, 9, z0=42 + size_z(table) / 2) | mat("ceramic")`,
    "a tile under another one of the same shape": `low = box(60, 60, 2, z0=0) ${oak}\nhigh = low | move(0, 0, 2)`,
    "a stripe of another colour on a body": `body = cyl(20, 60, z0=0) ${oak}\nstripe = body | intersect(cyl(30, 8, at=(0, 0, 30))) | mat("red", color="red")`,
    "a door that opens in the place of its copy": `door = box(40, 2, 80, z0=0) ${oak}\nopening = door | rot(0, 0, animate(0, 90, seconds=2))`,
  };
  for (const [what, script] of Object.entries(silent)) assert.deepEqual([what, leftovers("", `units("mm")\n${script}`)], [what, ""]);
});

test("a follow-up names the pieces that it changed, and leaves the others to the person", () => {
  const larger = MUG.replace("tube(_handle_path, r=6)", "tube(_handle_path, r=8)");
  const blue = MUG.replace(/(r=6\)\n {2}\| mat\("ceramic", color=)glaze/, '$1"#2f4f8f"');
  assert.notEqual(blue, MUG);
  const all = ["cavity only cuts mug", "body and handle are there twice, alone and in mug"];
  assert.deepEqual(pieces(larger, MUG), all);
  assert.deepEqual(pieces(blue, MUG), all);
  assert.deepEqual(pieces(MUG.replace("box(140, 12, 3", "box(150, 12, 3"), MUG), []);

  const repaired = MUG.replace(/\b(body|cavity|handle)\b/g, "_$1");
  for (const next of [larger, blue]) assert.deepEqual(pieces(next.replace(/\b(body|cavity|handle)\b/g, "_$1"), repaired), []);
});

test("many pieces share a short line", () => {
  const rows = Array.from({ length: 30 }, (_, i) => `hole_${i} = cyl(1, 20, at=(${4 * i}, 0, 0))`).join("\n");
  const line = leftovers("", `${rows}\nplate = box(200, 20, 4, at=(60, 0, 0)) | mat("oak")${Array.from({ length: 30 }, (_, i) => ` | cut(hole_${i})`).join("")}`);
  assert.match(line, /^left in the scene: hole_0, .*, hole_19 and others only cut plate\. /);
  assert.ok(line.length < 500, line);
});
