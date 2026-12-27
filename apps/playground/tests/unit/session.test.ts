import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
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
