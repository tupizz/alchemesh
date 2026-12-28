/**
 * The motion of a script with `animate(...)`, played by a page.
 *
 * At each second it has to look as the same script with the number of that second in place of
 * `animate(...)`. Every corner is compared, so the matrices and the meshes are both checked.
 */
import assert from "node:assert/strict";
import { loadAlchemesh } from "../lib/index.mjs";
import { openMotion } from "../lib/motion.mjs";

const engine = await loadAlchemesh();

const script = (time) => `
units("mm")
t = ${time}
wheel = cyl(20, 5, segs=24) | cut(box(4, 40, 9)) | rot(0, 90, 0) | rot(360 * t, 0, 0) | move(0, 0, 30)
_leaf = box(30, 5, 1, at=(20, 0, 0))
inst(_leaf, at=[(0, 0, 60), (0, 0, 70)], name="leaf") | rot(0, 0, 90 * t)
ball = box(10, 20, 30) | scale(1 + t) | move(-60, 0, 0) | pivot("base")
arm = box(4, 4, 40, at=(80, 0, 20))
joint("shoulder", "arm", at=(80, 0, 0))
aim("shoulder", (80 + 50 * t, 0, 100), along=(0, 0, 1))
floor = box(300, 300, 1, at=(0, 0, -20))
`;

/** Every corner of every node, in the scene. `matrixOf` says where a node is. */
function corners(session, run, matrixOf) {
  return run.nodes.map((node) => {
    const { positions } = session.mesh(node.mesh);
    const m = matrixOf(node);
    const all = [];
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k++) all.push(m[k] * positions[i] + m[k + 4] * positions[i + 1] + m[k + 8] * positions[i + 2] + m[k + 12]);
    }
    return { name: node.name, all };
  });
}

/** Both matrices, the second one first. */
const product = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[(i % 4) + 4 * k] * b[4 * (i >> 2) + k], 0));

const session = engine.createSession();
const run = session.run(script("animate(0, 1, seconds=2)"));
assert.equal(run.motion.seconds, 2);
assert.deepEqual([...run.motion.nodes].sort(), ["arm", "ball", "leaf_0", "leaf_1", "wheel"]);

const motion = openMotion(run.motion, run.nodes);
// The last three are between two moments, before the start and after the end.
for (const [second, time] of [[0, 0], [0.5, 0.25], [1, 0.5], [2, 1], [1.21, 0.605], [-1, 0], [9, 1]]) {
  motion.at(second);
  const moving = corners(session, run, ({ name, matrix }) => {
    const at = motion.nodes.indexOf(name);
    return at < 0 ? matrix : motion.matrices.subarray(16 * at, 16 * at + 16);
  });
  const still = engine.createSession();
  const expected = corners(still, still.run(script(time)), ({ matrix }) => matrix);
  expected.forEach(({ name, all }, i) => {
    assert.equal(moving[i].name, name);
    const far = Math.max(...all.map((value, k) => Math.abs(value - moving[i].all[k])));
    // Between two moments the arm goes straight, and the aim does not.
    assert.ok(far < 2e-3, `${name} is ${far} mm away at ${second} s`);
  });
  still.free();
}

assert.equal("motion" in session.run("a = box(1, 1, 1)"), false);
assert.equal(session.run("a = box(1, 1, 1) | move(animate(0, 1, seconds=1), 0, 0)").motion.nodes[0], "a");
// Two keys that are close together are a cut: a frame shows the place before or the one after, and never one between them.
const FRAMES = [24, 30, 60, 144].flatMap((rate) => Array.from({ length: 3 * rate }, (_, frame) => frame / rate));
/** Where a run has its only part that moves, at a second. */
function player(script) {
  const run = session.run(script);
  const motion = openMotion(run.motion, run.nodes);
  return (second) => {
    motion.at(second);
    return Array.from(motion.matrices);
  };
}
const apart = (a, b) => Math.max(...a.map((value, i) => Math.abs(value - b[i])));

for (const [first, second] of [[1.37, 1.38], [1.395, 1.405], [1.4, 1.41], [1.3995, 1.4005], [1.3995, 1.41], [1.39, 1.4005], [1.401, 1.434]])
  for (const [what, before, after, steps] of [
    ["place", "0", "6", "move(t, 0, 1)"],
    ["turn", "0", "90", "rot(0, 0, t)"],
    ["size", "0.001", "1", "scale(t)"],
    ["place and turn", "0", "90", "rot(0, 0, t) | move(t, 0, 1)"],
  ]) {
    const at = player(`t = animate(keys=[(0, ${before}), (${first}, ${before}), (${second}, ${after}), (3, ${after})])\na = box(1, 2, 3) | ${steps}`);
    const [start, end] = [at(0), at(3)];
    assert.ok(apart(start, end) > 0.5);
    for (const time of FRAMES) {
      const now = at(time);
      const [here, there] = [apart(now, start), apart(now, end)];
      assert.ok(Math.min(here, there) < 1e-5, `a cut of the ${what} from ${first} to ${second} s shows ${now} at ${time} s`);
      if (time <= first - 1 / 30) assert.ok(here < 1e-5, `the ${what} is too early at ${time} s`);
      if (time >= second + 1 / 30) assert.ok(there < 1e-5, `the ${what} is too late at ${time} s`);
    }
  }

// A cut on the last key: until the end it is the place before, and the motion starts again there.
for (const first of [2.967, 2.98, 2.9999]) {
  const at = player(`a = box(1, 2, 3) | move(animate(keys=[(0, 0), (${first}, 0), (3, 6)]), 0, 1)`);
  for (const time of FRAMES) assert.equal(at(time)[12], 0, `a cut from ${first} s to the end shows ${at(time)[12]} at ${time} s`);
  assert.equal(at(3)[12], 6);
}

// The engine says when each cut is, so it comes at its key and not at the next moment.
for (const first of [1.3669, 1.37, 1.395, 1.3999]) {
  const second = first + 0.01;
  for (const [ease, keys] of [["linear", `(0, 0), (${first}, 0), (${second}, 6), (3, 6)`], ["hold", `(0, 0), (${second}, 6), (3, 6)`]]) {
    const at = player(`a = box(1, 2, 3) | move(animate(keys=[${keys}], ease="${ease}"), 0, 1)`);
    for (const [time, x] of [[first, 0], [second - 1e-4, 0], [second + 1e-4, 6]]) assert.ok(Math.abs(at(time)[12] - x) < 1e-5, `${ease}: a cut at ${second} s shows ${at(time)[12]} at ${time} s`);
  }
}
// A move of a twentieth of a second is a move, wherever it starts.
for (let step = 0; step < 20; step++) {
  const start = 1 + step / 600;
  const at = player(`a = box(1, 1, 1) | move(animate(keys=[(0, 0), (${start}, 0), (${start + 0.05}, 6), (3, 6)]), 0, 0)`);
  const seen = Array.from({ length: 144 }, (_, frame) => at(1 + frame / 1440)[12]);
  assert.ok(seen.filter((x) => x > 0.5 && x < 5.5).length > 30, `a move from ${start} s jumps`);
}
{
  // What moves through a cut goes on.
  const at = player("slow = animate(0, 3, seconds=3)\na = box(1, 1, 1) | move(slow + animate(keys=[(0, 0), (1.415, 9)], ease=\"hold\"), 0, 0)");
  for (const time of FRAMES) assert.ok(Math.abs(at(time)[12] - time - (time < 1.415 ? 0 : 9)) < 1e-4, `${at(time)[12]} at ${time} s`);
}
// Only a script with a cut has them.
for (const script of ["a = box(1, 1, 1) | rot(0, 0, animate(0, 360, seconds=2))", "a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 2), (1.2, 9), (2, 9)]), 0, 0)"]) assert.equal("cuts" in session.run(script).motion, false);
assert.deepEqual(session.run("a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1.37, 9)], ease=\"hold\"), 0, 0)").motion.cuts.seconds, [1.37]);

// What is only fast goes straight from each moment to the next.
for (const [what, script] of [
  ["a gear with 14 turns in a second", "a = cyl(1, 0.2) | cut(box(1, 0.2, 1, at=(1, 0, 0))) | rot(0, 0, animate(0, 360 * 14 * 3, seconds=3))"],
  ["a gear that starts and stops", "a = box(3, 1, 1) | rot(0, 0, animate(keys=[(0, 0), (1.01, 0), (2.02, 3600), (3, 3600)]))"],
  ["a turn that comes to 360 and starts from 0", "a = box(3, 1, 1) | rot(0, 0, animate(keys=[(0, 0), (1.5, 360), (1.501, 0), (3, 360)]))"],
  ["a turn from -180 to 180", "a = box(3, 1, 1) | rot(0, 0, animate(keys=[(0, 0), (1.5, 180), (1.501, -180), (3, 0)]))"],
  ["a ball that bounces", "t = animate(0, 3, seconds=3)\na = sphere(0.1) | move(t, 0, 5 * abs(sin(7 * t)))"],
  ["a ball that falls and bounces lower", "t = animate(0, 3, seconds=3)\nh = max(3 - 4.9 * t * t, 0) + max(1.5 - 4.9 * (t - 1.335) * (t - 1.335), 0)\na = sphere(0.1) | move(0, 0, h)"],
  ["a hammer that hits in a tenth of a second", "a = box(0.1, 0.1, 2) | rot(animate(keys=[(0, 0), (1.013, 0), (1.113, 80), (3, 0)]), 0, 0)"],
  ["a part far from the origin", "a = box(1, 1, 1) | rot(0, 0, animate(0, 40, seconds=3)) | move(90000, 40000, 0)"],
]) {
  const at = player(script);
  for (let moment = 0; moment < 90; moment++) {
    const [before, half, after] = [at(moment / 30), at((moment + 0.5) / 30), at((moment + 1) / 30)];
    if (apart(before, after) < 1e-3) continue;
    assert.ok(apart(before, half) > 0 && apart(half, after) > 0, `${what} is taken for a cut at ${moment / 30} s`);
  }
}

// One second of a changed script, from the scene of the last run, is what its whole motion has there.
{
  const times = (dive) => script(`animate(keys=[(0, 0), (${dive}, 1), (4, 0.2)])`);
  const shown = session.run(times(1));
  for (const second of [0, 0.7, 2, 3.3, 9]) {
    const { nodes, matrices } = session.at(times(2.5), second);
    const seen = corners(session, { nodes: shown.nodes }, ({ name, matrix }) => {
      const at = nodes.indexOf(name);
      return at < 0 ? matrix : product(matrices.subarray(16 * at, 16 * at + 16), matrix);
    });
    const other = engine.createSession();
    const run = other.run(times(2.5));
    const motion = openMotion(run.motion, run.nodes);
    motion.at(Math.round(second * 30) / 30);
    corners(other, run, ({ name, matrix }) => {
      const at = motion.nodes.indexOf(name);
      return at < 0 ? matrix : motion.matrices.subarray(16 * at, 16 * at + 16);
    }).forEach(({ name, all }, i) => {
      assert.equal(seen[i].name, name);
      assert.ok(apart(all, seen[i].all) < 2e-3, `${name} is ${apart(all, seen[i].all)} mm away at ${second} s`);
    });
    other.free();
  }
  assert.throws(() => session.at("a = nothing", 1), /line 1/);
  assert.deepEqual(session.run(times(1)).nodes, shown.nodes);
}
session.free();
console.log("npm motion: ok");
