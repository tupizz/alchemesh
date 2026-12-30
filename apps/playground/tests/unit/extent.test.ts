/** The width, the depth and the height of a part, and what a person may do with them. Each script here runs on the engine. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { AlchemeshEngine } from "../../../../lib/index";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Extent } from "../../src/engine/types.ts";
import { fields } from "../../src/language/change.ts";
import { describe, readRows } from "../../src/language/operations.ts";

const read = (path: string) => readFile(new URL(`../../../../${path}`, import.meta.url));
const engine = (await loadAlchemesh(await read("wasm/alchemesh.wasm"))) as unknown as AlchemeshEngine;
const session = new Session(engine);
session.people = await loadPeople();
const page = async (name: string) => (await read(`docs/reference/${name}.md`)).toString();
const OPERATIONS = describe(readRows(await page("operations"), await page("language-and-formats")), session.reference());

const [WIDTH, DEPTH, HEIGHT] = [0, 1, 2] as const;
const extent = (script: string, part = "a") => session.extent(script, part, fields(script, part, OPERATIONS)) as Extent;
const resize = (script: string, side: 0 | 1 | 2, value: number, part = "a") => session.resize(script, part, fields(script, part, OPERATIONS), side, value, false)?.script ?? null;
const onWay = (script: string, side: 0 | 1 | 2, value: number, part = "a") => session.resize(script, part, fields(script, part, OPERATIONS), side, value, true);
const near = (a: number[], b: number[], within = 1e-5) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < within, `${a} is not ${b}`));

test("a measure that a number of the script gives changes that number, and the base stays", () => {
  assert.equal(resize("a = box(1, 1, 1, at=(0, 0, 0.5))\n", HEIGHT, 0.2), "a = box(1, 1, 0.2, at=(0, 0, 0.1))\n");
  assert.equal(resize("a = box(1, 1, 1, at=(3, 0, 0.5))\n", WIDTH, 2), "a = box(2, 1, 1, at=(3, 0, 0.5))\n");
  assert.equal(resize("a = box(1, 1, 1)\n", HEIGHT, 3), "a = box(1, 1, 3) | move(0, 0, 1)\n");
  assert.equal(resize("tall = 2\na = box(1, 1, tall, z0=0)\n", HEIGHT, 3), "tall = 3\na = box(1, 1, tall, z0=0)\n");
  const words = 'a = text3d("Text", 0.4, 0.1) | move(0, 0, 1)\n';
  assert.match(resize(words, HEIGHT, 0.3)!, /^a = text3d\("Text", 0\.4, 0\.3\) \| move\(0, 0, [\d.]+\)\n$/);
  near([extent(resize(words, HEIGHT, 0.3)!).min[2]], [extent(words).min[2]]);
  assert.doesNotMatch(resize(words, WIDTH, 2)!, /scale/);
});

test("a box that was scaled by hand gets the real height, not a tenth of it", () => {
  const slab = "a = box(1, 1, 1, at=(0, 0, 0.5)) | scale(1, 1, 0.1) | move(0, 0, 0.45)\n";
  near(extent(slab).size, [1, 1, 0.1]);
  const now = resize(slab, HEIGHT, 0.2)!;
  near(extent(now).size, [1, 1, 0.2]);
  near([extent(now).min[2]], [0.45]);
  assert.equal(now.match(/scale/g)!.length, 1);
});

test("what is round stays round, and stands where it stood", () => {
  for (const shape of ["cyl(0.5, 1, at=(0, 0, 0.5))", "sphere(0.5, at=(0, 0, 0.5))", "cone(0.5, 0, 1, at=(0, 0, 0.5))"]) {
    for (const side of [WIDTH, DEPTH] as const) {
      const now = resize(`a = ${shape}\n`, side, 0.4)!;
      assert.doesNotMatch(now, /scale/);
      const { size, min } = extent(now);
      assert.ok(Math.abs(size[0] - 0.4) < 1e-5 && Math.abs(size[1] - 0.4) < 1e-5, `${now} ${size}`);
      near([min[2]], [0]);
    }
  }
  const ring = "a = torus(0.4, 0.1, at=(0, 0, 0.1))\n";
  assert.deepEqual(extent(ring).can, [true, true, false]);
  near(extent(resize(ring, WIDTH, 2)!).size, [2, 2, 0.2]);
  near(extent(resize("a = cyl(0.5, 1, at=(0, 0, 0.5))\n", HEIGHT, 3)!).size, [1, 1, 3]);
});

test("a part with a hole or round corners grows by its own numbers, and the hole and the corners stay as they are", () => {
  const plate = "a = box(4, 2, 1) | cut(cyl(0.5, 3))\n";
  assert.equal(resize(plate, WIDTH, 6), "a = box(6, 2, 1) | cut(cyl(0.5, 3))\n");
  const soft = "a = box(2, 2, 2) | bevel(all, 0.2, segs=4)\n";
  assert.equal(resize(soft, WIDTH, 3), "a = box(3, 2, 2) | bevel(all, 0.2, segs=4)\n");
});

test("the scale tool makes an oval of a round hole, so a measure without a number of its own is only shown there", () => {
  // Two boxes side by side: no single number is the width.
  const pair = "a = box(2, 2, 1, at=(-1, 0, 0)) | add(box(2, 2, 1, at=(1, 0, 0)))\n";
  assert.deepEqual(extent(pair).can, [true, true, true]);
  const wide = resize(pair, WIDTH, 8)!;
  near(extent(wide).size, [8, 2, 1]);
  assert.match(wide, /scale\(2, 1, 1\)/);
  const holed = pair.replace("\n", " | cut(cyl(0.4, 3))\n");
  assert.equal(extent(holed).can[WIDTH], false);
  near(extent(holed).size, [4, 2, 1]);
  assert.equal(resize(holed, WIDTH, 8), null);
  // A bent bar has no hole and no corner, and its round section would not stay round.
  const bent = "a = cyl(0.1, 2) | add(cyl(0.1, 2) | rot(0, 90, 0) | move(1, 0, 1))\n";
  assert.deepEqual(extent(bent).can, [false, false, false]);
  const elsewhere = `_whole = ${holed.slice(4)}a = _whole | move(1, 0, 0)\n`;
  assert.equal(extent(elsewhere).can[WIDTH], false);
});

test("a part that is turned has its own measures, and a change turns nothing else", () => {
  const leaning = "a = box(1, 2, 3) | rot(0, 30, 0) | move(5, 0, 2)\n";
  near(extent(leaning).size, [1, 2, 3]);
  const now = resize(leaning, HEIGHT, 4)!;
  assert.match(now, /^a = box\(1, 2, 4\) \| rot\(0, 30, 0\) \| move\(/);
  near([extent(now).min[2]], [extent(leaning).min[2]]);
  near(extent("a = box(1, 2, 3, rot=(0, 0, 45))\n").size, [1, 2, 3]);
});

test("a person has only a height, which is the number that the script gives", () => {
  const { can, size } = extent("a = person(at=(1, 0, 0))\n");
  assert.deepEqual(can, [null, null, true]);
  assert.equal(size[2], 1.7);
  assert.equal(extent('units("mm")\na = person()\n').size[2], 1700);
  assert.equal(resize("a = person(at=(1, 0, 0))\n", HEIGHT, 1.5), "a = person(height=1.5, at=(1, 0, 0))\n");
  assert.equal(resize("a = person(height=1.8)\n", HEIGHT, 1.5), "a = person(height=1.5)\n");
  assert.equal(resize("a = person()\n", HEIGHT, 1.5), "a = person(height=1.5)\n");
  assert.equal(resize("a = person()\n", WIDTH, 1), null);
  const walks = 'a = person(moves=[("walk", (2, 0, 0)), ("stop", 1)])\n';
  assert.deepEqual(extent(walks).can, [null, null, true]);
  assert.equal(resize(walks, HEIGHT, 1.5), 'a = person(height=1.5, moves=[("walk", (2, 0, 0)), ("stop", 1)])\n');
});

test("the height of a person is in the unit of the scene, and the script has it in metres", () => {
  for (const [unit, metre] of [["mm", 1000], ["cm", 100], ["m", 1]] as const) {
    for (const [text, height, after] of [["person()", 1.7, "person(height=1.6)"], ["person(height=1.8)", 1.8, "person(height=1.6)"], ['person(pose="sit", height=1.8)', 1.8, 'person(pose="sit", height=1.6)']] as const) {
      const script = (person: string) => `units("${unit}")\na = ${person}\n`;
      near([extent(script(text)).size[2]], [height * metre]);
      const shorter = resize(script(text), HEIGHT, 1.6 * metre)!;
      assert.equal(shorter, script(after));
      const scene = session.run(shorter);
      assert.ok(scene.ok, "message" in scene ? scene.message : "");
      const { size } = scene.parts[0].measures!;
      if (!text.includes("sit")) assert.ok(Math.abs(size[2] / metre - 1.6) < 0.03, `${size[2]} ${unit}`);
      for (const wrong of [1.2, 2.5]) assert.equal(resize(script(text), HEIGHT, wrong * metre), null);
    }
  }
});

test("a person that somebody scaled has another height than the script says, and it cannot be edited here", () => {
  const giant = "a = person(height=1.8) | scale(2)\n";
  const { size, can } = extent(giant);
  assert.ok(Math.abs(size[2] - 3.6) < 0.1, `${size[2]}`);
  assert.deepEqual(can, [null, null, false]);
  assert.equal(resize(giant, HEIGHT, 1.7), null);
});

test("the question comes in turns, so something else can go between two tries, and it ends with the same answer", () => {
  const script = "a = sphere(10, segs=64) | smooth_add(box(14, 14, 14), 2) | smooth_add(cyl(4, 40), 2)\n";
  const numbers = fields(script, "a", OPERATIONS);
  let turns = 0;
  const one = () => session.extent(script, "a", numbers, 0);
  let answer = one();
  for (; answer === "later" && turns < 100; turns++) {
    // Another script and another part in between do no harm.
    if (turns === 1) assert.equal(session.run("b = box(1, 2, 3)\n").ok, true);
    answer = one();
  }
  assert.ok(turns >= 5 && turns < 100, `${turns} turns`);
  assert.deepEqual(answer, session.extent(script, "a", numbers));
  near((answer as Extent).size, [20, 20, 40], 0.5);
});

test("the question is about one part, so the engine never makes the rest of a large scene for it", () => {
  const made: string[] = [];
  const counted = new Session(
    Object.assign(Object.create(engine), {
      createSession() {
        const scene = engine.createSession();
        const { run } = scene;
        scene.run = (...given) => {
          const result = run.apply(scene, given);
          made.push(...result.nodes.map(({ name }) => name));
          return result;
        };
        return scene;
      },
    }),
  );
  const rest = Array.from({ length: 60 }, (_, i) => `p${i} = sphere(1) | move(${i * 3}, 0, 0)`).join("\n");
  const script = `units("mm")\nw = 2\n${rest}\n_base = box(w, 1, 1)\ngroup("all", ["p1", "p2"])\na = _base | move(0, 9, 0)\n`;
  const numbers = fields(script, "a", OPERATIONS);
  assert.equal(counted.run(script).ok, true);
  assert.ok(made.length > 60);
  made.length = 0;
  near((counted.extent(script, "a", numbers) as Extent).size, [2, 1, 1]);
  assert.match(counted.resize(script, "a", numbers, HEIGHT, 3, false)!.script, /a = _base \| (?:scale|move)/);
  assert.deepEqual([...new Set(made)], ["a"]);
});

test("a part with an image has its measures, also while the page does not have the image", () => {
  const wall = 'a = box(2, 1, 1) | mat("brick", texture="brick.png") | box_uv(size=0.5)\n';
  // The page always shows a scene before it asks, and grey takes the place of the image from there on.
  assert.equal(session.run(wall).ok, true);
  near(extent(wall).size, [2, 1, 1]);
  assert.equal(resize(wall, WIDTH, 3), wall.replace("box(2", "box(3"));
});

test("nothing has no width, and nobody makes a part of it", () => {
  for (const value of [0, -1, Number.NaN]) assert.equal(resize("a = box(1, 1, 1)\n", WIDTH, value), null);
});

test("a number that other parts use changes them too, and the panel can say which", () => {
  assert.deepEqual(extent("w = 2\na = box(w, 1, 1)\nb = box(w, 3, 3)\n").also[WIDTH], ["b"]);
  assert.deepEqual(extent("a = box(2, 1, 1)\nb = box(2, 3, 3)\n").also[WIDTH], []);
});

/** What each shape can have: a tube is wider than its hole, and a ring than the tube of it. The numbers come from the shapes, not from the page. */
const LIMITS: [string, string, 0 | 1 | 2, number, number][] = [
  ["a tube", 'units("mm")\na = cyl(20, 30) | cut(cyl(15, 40))\n', WIDTH, 20, 30],
  ["a cone", 'units("mm")\na = cone(10, 5, 20)\n', WIDTH, 8, 10],
  ["a ring", 'units("mm")\na = torus(20, 5)\n', DEPTH, 15, 20],
  ["a hollow box", 'units("mm")\na = box(60, 40, 30, z0=0) | shell(2)\n', DEPTH, 3, 4],
  ["a low person", "a = person()\n", HEIGHT, 1.2, 1.45],
  ["a tall person", "a = person()\n", HEIGHT, 250, 2.05],
  ["a person in millimetres", 'units("mm")\na = person(height=1.9)\n', HEIGHT, 2500, 2050],
];
for (const [name, script, side, wrong, limit] of LIMITS)
  test(`${name} that cannot be ${wrong} gets the last length on the way there, and a person can type that one`, () => {
    assert.equal(resize(script, side, wrong), null);
    const last = onWay(script, side, wrong)!;
    assert.ok(Math.abs(last.length / limit - 1) < 0.02 && (wrong < limit ? last.length >= limit : last.length <= limit), `${last.length} is not near ${limit}`);
    assert.equal(last.length, Number(last.length.toPrecision(3)));
    assert.equal(resize(script, side, last.length), last.script);
    near([extent(last.script).size[side] / last.length], [1], 1e-4);
    // From there it goes nowhere, and stays as it is.
    assert.deepEqual(onWay(last.script, side, wrong), last);
    // Zero has the same end as every length that is too short.
    if (wrong < limit) near([onWay(script, side, 0)!.length / limit], [1], 0.02);
  });

test("a length that the part can have is not another one, and a part that can be as thin as anybody wants has no least length", () => {
  const box = 'units("mm")\na = box(60, 40, 10, z0=0)\n';
  assert.deepEqual(onWay(box, WIDTH, 0.5), { script: box.replace("60", "0.5"), length: 0.5, size: [0.5, 40, 10] });
  for (const none of [0, -5]) assert.equal(onWay(box, WIDTH, none), null);
});

test("a thin part high up gets the length that a person asks for, and not one beside it", () => {
  const coffee = 'units("mm")\na = cyl(31.5, 2, segs=64, at=(330, -60, 76))\n';
  for (const height of [190, 196, 200, 1000]) {
    const now = resize(coffee, HEIGHT, height);
    assert.match(now ?? "", new RegExp(`cyl\\(31\\.5, ${height},`));
    near([extent(now!).min[2]], [75], 1e-3);
  }
});

/** Drawings, whose parts have no number that shapes them. */
const DRAWINGS = [
  ["star.svg", '<path d="M0 0L40 0L10 10L0 40Z"/>'],
  ["disc.svg", '<circle cx="20" cy="20" r="18"/>'],
].map(([name, shape]) => [name, new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">${shape}</svg>`)] as const);
for (const [name, bytes] of DRAWINGS) session.give(name, bytes);

/** A page of its own, which counts how many scenes it calculates and how many meshes it reads. */
async function counting() {
  const work = { scenes: 0, meshes: 0, edits: 0, faces: 0 };
  const createSession = () => {
    const made = engine.createSession();
    const { run, mesh, edit } = made;
    made.edit = (...given) => (work.edits++, edit.apply(made, given));
    made.run = (...given) => {
      work.scenes++;
      const result = run.apply(made, given);
      for (const { faces } of Object.values(result.parts)) work.faces += faces;
      return result;
    };
    made.mesh = (...given) => (work.meshes++, mesh.apply(made, given));
    return made;
  };
  const own = new Session({ ...engine, createSession } as AlchemeshEngine);
  own.people = await loadPeople();
  for (const [name, bytes] of DRAWINGS) own.give(name, bytes);
  /** Shows the script and measures the part, as the panel does: it asks again while the answer is "later". */
  const panel = (script: string, part = "a") => {
    work.faces = 0;
    own.run(script);
    const before = { ...work };
    let asked = 0;
    let found: ReturnType<Session["extent"]>;
    do {
      found = own.extent(script, part, fields(script, part, OPERATIONS), 0);
      asked++;
    } while (found === "later");
    assert.ok(found, script);
    return { found, asked, scenes: work.scenes - before.scenes, meshes: work.meshes - before.meshes, edits: work.edits - before.edits, faces: work.faces - before.faces, whole: before.faces };
  };
  return { own, panel };
}

const STAR = 'a = load("star.svg")';
const DISC = 'a = load("disc.svg")';

test("the panel measures the part on the screen without another scene, and reads its mesh once", async () => {
  for (const shape of [STAR, DISC]) {
    const { panel } = await counting();
    for (const x of [1, 2.5, 300, 7]) {
      const { found, asked, scenes, meshes } = panel(`${shape} | move(${x}, 2, 5) | mat("ink", color=(0.1, 0.2, 0.6))\n`);
      assert.deepEqual({ scenes, meshes }, { scenes: 0, meshes: 1 }, `${shape} at ${x}`);
      assert.deepEqual((found as Extent).can, Array(3).fill(shape === STAR));
      // The first time it also looks for a surface that bends. A part that only went elsewhere bends as before.
      assert.equal(asked, x === 1 ? 2 : 1, `${shape} at ${x}`);
    }
  }
});

test("the panel says the same about the scene on the screen as about a script that nobody shows", async () => {
  const { panel } = await counting();
  const shapes = [
    STAR,
    DISC,
    "a = box(1, 2, 3)",
    "a = cyl(1, 2, segs=4)",
    "a = cyl(1, 2, segs=48)",
    "a = box(1, 2, 3) | bevel(all, 0.1)",
    'a = load("star.svg") | scale(1, 2, 1)',
    // The same triangles, with one corner elsewhere.
    "a = extrude2d([(0, 0), (4, 0), (1, 1), (0, 4)], 0, 1)",
    "a = extrude2d([(0, 0), (4, 0), (1, 1.5), (0, 4)], 0, 1)",
    "b = box(1, 1, 1)\na = b | cut(cyl(0.2, 3))",
  ];
  const places = ["", " | move(3, 2, 1)", " | move(40000, 2, 1)", " | rot(0, 0, 30)", " | rot(10, 20, 30) | move(1, 2, 3)", " | scale(2)", ' | mat("ink", color=(1, 0, 0))'];
  for (const place of places)
    for (const shape of shapes) {
      const script = `${shape}${place}\n`;
      const shown = panel(script).found;
      // With another shape in between, nothing that was kept about the first one can answer.
      extent(`${STAR} | scale(3)\n`);
      assert.deepEqual(shown, extent(script), script);
    }
});

test("a part that something else in the scene moves has the measures of its own lines", async () => {
  const { own, panel } = await counting();
  for (const rest of [
    'group("shelf", ["a"], pivot=(1, 1, 1))',
    "camera(eye=(5, 5, 5))",
    'light("sun", at=(3, 3, 3))',
    "b = a | move(5, 0, 0)",
    "c = inst(a, at=[(1, 0, 0), (3, 0, 0)])",
  ]) {
    const script = `a = box(1, 2, 3) | move(1, 0, 0)\n${rest}\n`;
    assert.deepEqual(panel(script).found, extent(script), rest);
  }
  const moving = "a = box(1, 2, 3) | move(animate(2, 5, seconds=2), 0, 0)\n";
  assert.deepEqual(panel(moving).found, extent(moving));
  // The page shows the last scene that worked, and the question is about another one.
  own.run("a = box(1, 2, 3)\n");
  for (const other of ["a = box(4, 2, 3)\n", "a = box(1, 2, 3) \n"]) assert.deepEqual(own.extent(other, "a", fields(other, "a", OPERATIONS)), extent(other));
  assert.equal(own.extent("b = box(1, 2, 3)\n", "a", []), null);
});

const PLACES = Array.from({ length: 25 }, (_, i) => [2 * (i % 5) - 4, 2 * Math.floor(i / 5) - 4, 0]);
const chained = (tool: (at: string) => string) => PLACES.map((at) => ` | cut(${tool(`(${at.join(", ")})`)})`).join("");
const LISTED = "at=[(2*x - 4, 2*y - 4, 0) for x in range(5) for y in range(5)]";
/** Plates with 25 holes, as people and models write them, and how large each one is. */
const PLATES: [string, string, number[]][] = [
  ["one hole after the other", `a = box(16, 14, 1)${chained((at) => `cyl(0.3, 2, at=${at})`)} | subsurf(1)\n`, [16, 14, 1]],
  ["one list of places", `a = box(16, 14, 1) | cut(cyl(0.3, 2), ${LISTED}) | subsurf(1)\n`, [16, 14, 1]],
  ["a list with a name", `_spots = [(2*x - 4, 2*y - 4, 0) for x in range(5) for y in range(5)]\na = box(16, 14, 1) | cut(cyl(0.3, 2), at=_spots) | subsurf(1)\n`, [16, 14, 1]],
  ["a wide hole over each narrow one", `a = box(16, 14, 1) | cut(cyl(0.3, 2), ${LISTED}) | cut(cyl(0.6, 1, z0=0.2), ${LISTED}) | subsurf(1)\n`, [16, 14, 1]],
  ["holes that lean", `a = box(16, 14, 1)${chained((at) => `cyl(0.3, 4) | rot(0, 20, 0) | move(${at.slice(1, -1)})`)}\n`, [16, 14, 1]],
  ["a plate that somebody moved and turned", `a = box(16, 14, 1) | cut(cyl(0.3, 2), ${LISTED}) | subsurf(1) | rot(90, 0, 30) | move(5, 2, 9)\n`, [16, 14, 1]],
  ["a part of it that has a name of its own", `_a = box(16, 14, 1) | cut(cyl(0.3, 2), ${LISTED}) | subsurf(1)\na = _a | move(1, 2, 3)\n`, [16, 14, 1]],
  ["the width from a number with a name, and places from the width", `w = 16\na = box(w, 14, 1) | cut(cyl(0.3, 2), at=[(w/2 - 4 - 2*x, 2*y - 4, 0) for x in range(5) for y in range(5)]) | subsurf(1)\n`, [16, 14, 1]],
];
for (const [name, script, size] of PLATES)
  test(`the measures of a plate with many holes take less work than the plate itself: ${name}`, async () => {
    const { panel } = await counting();
    const { found, faces, whole } = panel(script);
    const { size: now, can } = found as Extent;
    near(now, size);
    assert.deepEqual(can, [true, true, true]);
    assert.ok(faces < whole, `${faces} faces to measure a part of ${whole}`);
    // What the panel promises is what the whole part does.
    for (const side of [WIDTH, DEPTH, HEIGHT]) {
      const wanted = size.map((was, k) => (k === side ? was * 1.5 : was));
      near((extent(resize(script, side, wanted[side])!) as Extent).size, wanted, 1e-3);
    }
  });

test("a hole that takes a part of the outline away counts, now or once the part is larger", () => {
  /** A list of one is the same tool, and nothing in the page looks into such a list. */
  const [plain, listed] = [(tool: string) => tool, (tool: string) => `[${tool}]`];
  const three = (t: typeof plain) => `cut(${t("cyl(0.2, 3)")}, at=[(-1, 0, 0), (0, 0, 0), (1, 0, 0)])`;
  const shapes: [(t: typeof plain) => string, boolean[] | null][] = [
    // From 4.02 on the second cut takes the right side away.
    [(t) => `box(4, 2, 1) | ${three(t)} | cut(${t("box(1, 4, 4, at=(2.51, 0, 0))")})`, [false, true, true]],
    // The right side is not the one of the box.
    [(t) => `box(4, 2, 1) | ${three(t)} | cut(${t("box(1, 4, 4, at=(2.3, 0, 0))")})`, [false, true, true]],
    // The corners go, and the sides between them stay.
    [(t) => `box(4, 2, 1) | ${three(t)} | cut(${t("box(0.4, 0.4, 3)")}, at=[(2, 1, 0), (-2, 1, 0), (2, -1, 0), (-2, -1, 0)])`, [true, true, true]],
    // A turn brings the corners outside, and one of them is gone.
    [(t) => `box(4, 2, 1) | ${three(t)} | cut(${t("box(0.8, 0.8, 3, at=(2, 1, 0))")}) | rot(0, 0, 30) | add(${t("box(0.1, 0.1, 0.1)")})`, null],
    // Smooth, the square holes pull the sides in.
    [(t) => `box(4, 2, 1) | cut(${t("box(0.4, 0.4, 3)")}, at=[(-1, 0, 0), (0, 0, 0), (1, 0, 0)]) | subsurf(1)`, null],
    [(t) => `cyl(3, 1) | ${three(t)} | subsurf(1)`, null],
    // Each half has holes of its own.
    [(t) => `box(4, 2, 1) | ${three(t)} | mirror(z) | add(${t("box(1, 1, 3)")}) | ${three(t)}`, null],
  ];
  for (const [shape, can] of shapes) {
    const script = `a = ${shape(plain)}\n`;
    const now = extent(script);
    assert.ok(now, script);
    assert.deepEqual(now, extent(`a = ${shape(listed)}\n`), script);
    if (can) assert.deepEqual(now.can, can, script);
  }
});

test("a number that only this part reads needs no other scene to know that nothing goes with it", async () => {
  const { panel } = await counting();
  const plate = (rest: string) => `w = 16\na = box(w, 14, 1) | cut(cyl(0.3, 2), ${LISTED})\n${rest}`;
  const width = (rest: string) => {
    const { found, edits } = panel(plate(rest));
    return { also: (found as Extent).also[WIDTH], edits };
  };
  for (const rest of ["", "b = box(3, 3, 3, at=(40, 0, 0))\n"]) assert.deepEqual(width(rest), { also: [], edits: 0 }, rest);
  // The other part reads it from another line, from a definition, or from this part.
  for (const rest of ["_wide = w * 2\nb = box(_wide, 3, 3, at=(40, 0, 0))\n", "def wall(x) = box(w, 3, 3, at=(x, 0, 0))\nb = wall(40)\n", "b = a | move(40, 0, 0)\n"]) assert.deepEqual(width(rest).also, ["b"], rest);
});
