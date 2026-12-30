import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { loadPeople, personIn } from "../../../../lib/person.mjs";
import { loadRig } from "../../../../lib/rig.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Part, RunResult, Scene, Vec3 } from "../../src/engine/types.ts";

const engine = await loadAlchemesh();
const run = (script: string, session = new Session(engine as never)): Scene => {
  const result: RunResult = session.run(script);
  assert.ok(result.ok, "message" in result ? result.message : "");
  return result;
};
const part = (scene: Scene, name: string): Part => {
  const found = scene.parts.find((candidate) => candidate.name === name);
  assert.ok(found, `no part ${name} in ${scene.parts.map((p) => p.name)}`);
  return found;
};
/** The corners of the box around one copy, in the scene. */
const bounds = (scene: Scene, { geometry, matrices }: Part, copy = 0): [Vec3, Vec3] => {
  const { positions } = scene.geometries.find((candidate) => candidate.id === geometry)!;
  const m = matrices[copy];
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const value = m[k] * positions[i] + m[4 + k] * positions[i + 1] + m[8 + k] * positions[i + 2] + m[12 + k];
      min[k] = Math.min(min[k], value);
      max[k] = Math.max(max[k], value);
    }
  }
  return [min.map((v) => +v.toFixed(3)) as Vec3, max.map((v) => +v.toFixed(3)) as Vec3];
};

test("a part comes back Z-up, in the unit of the script and where the script put it", () => {
  const scene = run('units("mm")\na = box(40, 20, 10, at=(100, 50, 5))');
  assert.equal(scene.unit, "mm");
  assert.deepEqual(bounds(scene, part(scene, "a")), [[80, 40, 0], [120, 60, 10]]);
  assert.equal(part(scene, "a").measures?.volume, 8000);
});

test("a shallow cut takes away what it cuts, on the page too", () => {
  const scene = run(`units("mm")
mark = cyl(50, 10, z0=0) | rot(0, 0, 5.625) | cut(box(0.12, 4, 30, at=(49.7592, 0, 5)))
eight = regpoly2d(8, 50, rot=22.5) | extrude2d(0, 10) | cut(box(2, 10, 30, at=(46.194, 0, 5)))`);
  assert.equal(part(scene, "mark").measures?.volume.toFixed(2), "78033.73");
  assert.equal(part(scene, "eight").measures?.volume.toFixed(2), "70610.68");
  assert.ok(bounds(scene, part(scene, "mark"))[1][0] < 49.76, "no point outside the flat sides");
});

test("a pivot changes the origin of a part and not its place", () => {
  const scene = run('a = box(2, 2, 2, at=(5, 0, 1)) | pivot("base")');
  assert.deepEqual(bounds(scene, part(scene, "a")), [[4, -1, 0], [6, 1, 2]]);
});

test("copies are one part with many places, and lights are left out", () => {
  const scene = run(
    'bar = cyl(1, 4)\nrow = inst(bar, at=[(10, 0, 0), (20, 0, 0)], group="rack/grille")\nlight("point", at=(0, 0, 50))',
  );
  assert.deepEqual(scene.parts.map(({ name, matrices }) => [name, matrices.length]), [["bar", 1], ["bar copies", 2]]);
  assert.deepEqual(bounds(scene, part(scene, "bar copies"), 1), [[19, -1, -2], [21, 1, 2]]);
});

test("the triangles of a part are the ones on the screen, with each of its copies", () => {
  const session = new Session(engine as never);
  // A box has six sides of two triangles.
  const alone = "a = box(1, 1, 1)\n";
  const row = `${alone}row = inst(box(2, 2, 2), at=[(5, 0, 0), (10, 0, 0), (15, 0, 0)])\n`;
  const count = (script: string) => run(script, session).parts.map(({ name, triangles }) => [name, triangles]);
  assert.deepEqual(count(alone), [["a", 12]]);
  const [, copies] = count(row);
  assert.equal(copies[1], 3 * 12);
  // The shapes are the ones of the last run, and only another place is new.
  assert.deepEqual(count(row.replace("(15, 0, 0)", "(15, 0, 0), (20, 0, 0)")), [["a", 12], [copies[0], 4 * 12]]);
});

test("a part with two materials keeps both, each on its own triangles", () => {
  const scene = run(
    'a = box(1, 1, 1) | mat("red", color=(1, 0, 0)) | add(box(1, 1, 1, at=(3, 0, 0)) | mat("blue", color=(0, 0, 1), alpha=0.5))',
  );
  const [geometry] = scene.geometries;
  assert.deepEqual(geometry.materials.map(({ name, color, opacity }) => [name, color, opacity]), [
    ["red", [1, 0, 0], 1],
    ["blue", [0, 0, 1], 0.5],
  ]);
  assert.deepEqual(geometry.groups.map(({ count }) => count), [36, 36]);
});

test("a second run sends only the geometry that changed", () => {
  const session = new Session(engine as never);
  const before = run("a = box(1, 1, 1)\nb = cyl(1, 2)", session);
  const after = run("a = box(1, 1, 1)\nb = cyl(1, 3)", session);
  assert.equal(before.geometries.length, 2);
  assert.deepEqual(after.geometries.map(({ id }) => id), [part(after, "b").geometry]);
});

test("an error carries its line, and an empty script is an empty scene", () => {
  const session = new Session(engine as never);
  const broken = session.run("a = box(1, 1, 1)\nb = boxx(1)");
  assert.ok(!broken.ok);
  assert.equal(broken.line, 2);
  assert.match(broken.message, /did you mean 'box'/);
  assert.deepEqual(run("", session).parts, []);
  assert.deepEqual(run("# nothing yet\n", session).parts, []);
});

test("copies are drawn when the scene has nothing else", () => {
  const scene = run('_peg = box(1, 1, 1)\ninst(_peg, at=[(2, 0, 0), (4, 0, 0)], name="peg")');
  assert.deepEqual(scene.parts.map(({ name, matrices }) => [name, matrices.length]), [["peg copies", 2]]);
  assert.deepEqual(bounds(scene, scene.parts[0], 1), [[3.5, -0.5, -0.5], [4.5, 0.5, 0.5]]);
});

test("the colours of the vertices are the ones of the script, also without a material", () => {
  const scene = run('a = box(1, 1, 1) | mat("red", color=(1, 0, 0))\nb = box(1, 1, 1, at=(3, 0, 0)) | vcolor(color=(1, 1, 1))');
  const { colors, materials } = scene.geometries.find(({ id }) => id === part(scene, "b").geometry)!;
  assert.deepEqual([...colors!.slice(0, 3)].map((value, i) => value * materials[0].color[i]), [1, 1, 1]);
});

test("after an error the scene before it is still there to look at", () => {
  const session = new Session(engine as never);
  run("a = box(1, 2, 3)", session);
  const seen = session.check("a");
  assert.ok(!session.run("a = box(1, 2, 3)\nb = boxx(1)").ok);
  assert.equal(session.check("a"), seen);
  assert.deepEqual(run("a = box(1, 2, 3)", session).geometries, []);
});

const PLATE = `units("mm")
_spots = [(x, 0, 0) for x in [-20, 0, 20]]
plate = box(60, 40, 8, z0=0) | cut(cyl(4, 20)) | cut(cyl(2.5, 20), at=[(20, 10, 0)])
tray = box(60, 40, 30, at=(0, 100, 15)) | cut(box(56, 36, 30, at=(0, 100, 17)))
peg = inst(cyl(1, 3), at=_spots, name="peg")`;

/** A session with the plate, the tray and three pegs. */
const measured = (script = PLATE) => {
  const session = new Session(engine as never);
  run(script, session);
  return session;
};

test("a check of a part says how wide its holes are and how thin its walls", () => {
  const session = measured();
  const plate = session.check("plate");
  assert.match(plate, /bore .*\bd=8\.000 .*center=\[0\.000,0\.000,/);
  assert.match(plate, /bore .*\bd=5\.000 .*center=\[20\.000,10\.000,/);
  // 60 less 56, and 40 less 36, on two sides. The floor is 2 as well.
  assert.match(session.check("tray"), /walls: thinnest 2 across /);
});

test("a cut that is less deep than it was meant to be shows in the thinnest wall", () => {
  const block = (depth: number) => measured(`units("mm")\nblock = box(60, 60, 10, z0=0) | cut(box(10, 10, 10, z0=${10 - depth}))`).check("block");
  assert.match(block(2), /walls: thinnest 8 across z at /);
  assert.match(block(0.5), /walls: thinnest 9\.5 across z at /);
});

test("the thinnest wall says where it is, and a sharp edge does not pass for one", () => {
  // A pocket under the top leaves 0.5 between z=9.5 and z=10, from x=10 to x=20.
  const lip = measured('units("mm")\nblock = box(60, 40, 10, z0=0) | cut(box(10, 10, 4, at=(15, 0, 7.5)))').check("block");
  const [, x, y, z] = /walls: thinnest 0\.5 across z at \[([^,]+),([^,]+),([^\]]+)\]/.exec(lip)!.map(Number);
  assert.ok(x > 10 && x < 20 && Math.abs(y) < 5 && Math.abs(z - 9.75) < 0.01, lip);
  // The slope goes from 10 to nothing. The plate next to it is 8 everywhere.
  const ramp = measured("ramp = extrude2d([(0, 0), (40, 0), (0, 10)], 0, 30) | add(box(30, 8, 30, at=(-15, 4, 15)))").check("ramp");
  assert.match(ramp, /walls: thinnest 8 across y at \[-/);
  assert.match(ramp, /thinner towards a sharp edge, which is no fault by itself: [\d.]+ across y at \[[\d.]+,/);
});

test("each direction has its thinnest wall, so that a gap between two slots does not hide how deep they are", () => {
  const slots = measured('units("mm")\nblock = box(60, 60, 10, z0=0) | cut(box(8, 30, 10, z0=6), at=[(-4.5, 0, 0), (4.5, 0, 0)])').check("block");
  assert.match(slots, /walls: thinnest 1 across x at .*, 6 across z at /);
});

test("holes that are alike share a line, and a panel full of them says that some are missing", () => {
  const panel = measured(`units("mm")
panel = box(300, 200, 5) | cut(cyl(2, 20), at=[(-140 + i % 20 * 14, -70 + i // 20 * 14, 0) for i in range(200)]) | cut(cyl(3, 20), at=[(145, 95, 0)])`).check("panel");
  assert.match(panel, /cylinders\(201\) \(12 of 201, the others are not listed\)/);
  assert.equal(panel.match(/\bbore /g)?.length, 2);
  assert.match(panel, /^ +bore .*d=6\.000 .*center=\[145\.000,95\.000,/m);
  assert.match(panel, /^ +11 times bore .*d=4\.000 /m);
  assert.ok(panel.length < 2_500, String(panel.length));
});

test("a smoothed plate has many small faces around its holes, and each hole is still measured, also when the plate leans", () => {
  for (const [turn, axis] of [["", "\\+z"], [" | rot(0, 30, 0)", "\\[0\\.50,0\\.00,0\\.87\\]"]]) {
    const answer = measured(`units("mm")
plate = box(12, 8, 1) | cut(cyl(0.2, 2), at=[(2*x - 4.5, 4*y - 2, 0) for x in range(5) for y in range(2)]) | subsurf(2)${turn}`).check("plate");
    assert.match(answer, /cylinders\(10\)/, turn);
    // Smoothing draws the wall of a hole in by less than one part in a hundred.
    assert.match(answer, new RegExp(`^ +10 times bore axis=${axis} r=0\\.(?:199|200) .* arc=\\d+deg center=\\[`, "m"), turn);
  }
});

test("no answer is longer than a page, and it says so when something is left out", () => {
  const script = Array.from({ length: 200 }, (_, i) => `pebble_${i} = box(1, 1, 1, at=(${0.9 * i}, 0, 40))`).join("\n");
  const answer = measured(script).check("", ["1 == 1"]);
  assert.ok(answer.length < 4_100, String(answer.length));
  assert.match(answer, /^1 == 1: yes\n[\s\S]*left out: it is too long/);
});

test("a very fine part gets its walls at once, and hears that its holes are not measured", () => {
  const answer = measured("ring = torus(20, 5, segs=96, rings=48) | subsurf(1)").check("ring");
  assert.match(answer, /walls: thinnest 9\.9\d+ across /);
  assert.match(answer, /holes and flat faces: not measured, because the part has too many faces/);
});

test("what should be true is compared with the scene, and what is not comes back with the value it has", () => {
  const session = measured();
  const [size, count, away, ...rest] = session.check(undefined, ["size_x(plate) == 60", "sum([1 if p[0] < 0 else 0 for p in _spots]) == 0", "clearance(plate, tray) >= 100"]).split("\n");
  assert.match(size, /^size_x\(plate\) == 60: yes$/);
  assert.match(count, /< 0 else 0 for p in _spots\]\) == 0: NO, the left side is 1\.0+ and the right side is 0\.0+$/);
  // The plate ends at y=20 and the tray starts at y=80.
  assert.match(away, /: NO, the left side is 60\.0+ and the right side is 100\.0+$/);
  assert.deepEqual(rest, []);
});

test("one comparison that cannot be read leaves the others with their answer", () => {
  const [right, name, sign, open, wrong, last] = measured()
    .check(undefined, ["size_y(plate) == 40", "size_x(plte) == 60", "size_x(plate) = 60", "size_x(plate == 60", "size_z(plate) == 9", "grounded(plate)"])
    .split("\n");
  assert.match(right, /: yes$/);
  assert.match(name, /^size_x\(plte\) == 60: cannot tell, .*'plte'.*did you mean 'plate'/);
  for (const mistake of [sign, open]) assert.match(mistake, /: cannot tell, /);
  assert.match(wrong, /: NO, the left side is 8\.0+ /);
  assert.match(last, /: yes$/);
});

test("a tolerance tells a round number from one that is only near it", () => {
  // The sides of a circle of 32 corners pass at 20 cos(180/32) from the middle, so half of the box is not quite 20 across the flats.
  const script = "disc = cyl(20, 5, segs=32) | rot(0, 0, 5.625)";
  assert.deepEqual(measured(script).check(undefined, ["abs(size_x(disc) - 40) < 0.3", "abs(size_x(disc) - 40) < 0.1"]).split("\n").map((line) => line.split(": ")[1].slice(0, 3)), ["yes", "NO,"]);
});

test("when the time is over, the first comparison has its answer and the others say that they have none", () => {
  const [first, second, third] = measured().check(undefined, ["size_x(plate) == 1", "size_y(plate) == 40", "size_z(plate) == 8"], undefined, 0).split("\n");
  assert.match(first, /: NO, /);
  for (const other of [second, third]) assert.match(other, /: not measured, /);
});

test("a comparison has the limit of work of a script", () => {
  const answer = measured().check(undefined, ["sum([1 for a in range(9000) for b in range(9000)]) == 0"]);
  assert.match(answer, /^sum.*: cannot tell, .*work budget/);
});

test("a check leaves the scene as it was, also when it asks for a change", () => {
  const session = measured();
  const before = session.look("iso", "", 64);
  session.check("plate", ['size_x(plate) == 1\ndel("plate")', "volume(tray) > 0\ntray = box(1, 1, 1)", "1 == 2"]);
  assert.deepEqual(session.look("iso", "", 64), before);
  const after = run(PLATE, session);
  assert.deepEqual(after.parts.map(({ name }) => name), ["peg copies", "plate", "tray"]);
  assert.deepEqual(after.geometries, []);
});

test("a check is of the last scene that worked, while the script has an error", () => {
  const session = measured();
  assert.ok(!session.run("plate = boxx(1)").ok);
  assert.match(session.check("plate", ["size_z(plate) == 8"]), /^size_z\(plate\) == 8: yes[\s\S]*bore /);
});

const ARM = `units("m")
upper = box(0.5, 0.5, 3, at=(0, 0, 8.5))
fore = box(0.5, 0.5, 4, at=(0, 0, 5))
glove = box(1, 1, 1)
gloves = inst(glove, at=[(0, 0, 3), (0, 0, 2)], name="gloves")
joint("shoulder", "upper", at=(0, 0, 10))
joint("elbow", ["fore", "gloves"], at=(0, 0, 7))
reach("elbow", (3, 0, 6), from="shoulder", tip=(0, 0, 3), bend=(-1, 0, 0))`;

test("what a joint moves is found among the parts and the copies of the scene", async () => {
  const scene = run(ARM);
  const { data, places } = scene.rig!;
  const rig = (await loadRig()).open(data);
  assert.deepEqual(places.map(({ part, copy }) => `${part} ${copy}`).sort(), ["fore 0", "gloves copies 0", "gloves copies 1", "upper 0"]);
  places.forEach(({ part: name, copy }, i) => {
    const drawn = part(scene, name).matrices[copy];
    drawn.forEach((value, k) => assert.ok(Math.abs(value - rig.matrices[16 * i + k]) < 1e-5, `${name} ${copy}`));
  });
  rig.free();
});

test("a scene without joints has no rig", () => {
  assert.equal(run("a = box(1, 1, 1)").rig, null);
});

test("another target changes its own words and nothing else, and one that is too far is refused", () => {
  const session = new Session(engine as never);
  const aimed = session.aim(ARM, "elbow", [5, 0, 10]);
  assert.equal(aimed.script, ARM.replace("(3, 0, 6)", "(5, 0, 10)"));
  assert.ok(aimed.also.includes("fore") && !aimed.also.includes("ball"));
  assert.throws(() => session.aim(ARM, "elbow", [50, 0, 10]), /cannot reach/);
});

for (const name of ["oak.png", "img/oak.png", "./oak.png", "../oak.png", "C:/photos/oak.png", "C:\\photos\\oak.png", "OAK.PNG", "https://example.com/oak.png", "Ana's oak.png", "carvalho são.png"])
  test(`a scene that names ${name} shows grey in its place, the first time and the next ones`, () => {
    const session = new Session(engine);
    const script = `wall = box(2, 0.2, 1) | box_uv() | mat("m", texture="${name}")\n`;
    for (const result of [session.run(script), session.run(script)]) {
      assert.ok(result.ok, result.ok ? "" : result.message);
      assert.deepEqual(result.absent, [name]);
    }
  });

test("an image that the engine asks for again after it got the grey one is an error with its line", () => {
  const deaf = { ...engine, createSession: () => Object.assign(engine.createSession(), { insertAsset() {} }) };
  const session = new Session(deaf as never);
  const script = 'post = box(1, 1, 1)\nwall = box(2, 0.2, 1) | box_uv() | mat("m", texture="oak.png")\n';
  for (const result of [session.run(script), session.run(script)])
    assert.deepEqual(result, { ok: false, line: 2, message: "This page does not have oak.png. Drop it, or choose it here.", file: "oak.png" });
});

test("a scene without one of its images can still be measured and changed", () => {
  const session = new Session(engine);
  const script = 'wall = box(2, 0.2, 1) | box_uv() | mat("brick", texture="brick.png")\n';
  const result = session.run(script);
  assert.ok(result.ok);
  assert.deepEqual(result.absent, ["brick.png"]);
  assert.match(session.check("wall", ["volume(wall) == 0.4"]), /volume\(wall\)/);
  assert.doesNotMatch(session.check("wall", ["volume(wall) == 0.4"]), /brick\.png/);
  assert.ok(session.origin(script, "wall", { at: [0, -0.1, 0], normal: [0, -1, 0] }) !== null);
});

test("a script with a person asks for the body, and then every question about it has an answer", async () => {
  const script = 'bench = box(1.6, 0.4, 0.42, z0=0)\nana = person(pose="sit", at=(0, 0, 0))';
  const session = new Session(engine as never);
  assert.throws(() => session.run(script), (error) => personIn(error) === "person:height=1.7;pose=sit");

  session.people = await loadPeople();
  const scene = run(script, session);
  const [low, high] = bounds(scene, part(scene, "ana"));
  assert.ok(Math.abs(low[2]) < 0.002 && high[2] > 1.2 && high[2] < 1.4);

  // The other scene, where the page tries things, gets its people too.
  assert.match(session.effects([script.replace("1.6", "2")])[0], /bench/);
  const wrong = session.run('ana = person(pose="sitting")');
  assert.ok(!wrong.ok && wrong.line === 1 && /stand, sit/.test(wrong.message));
});
