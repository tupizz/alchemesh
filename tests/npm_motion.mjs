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
session.free();
console.log("npm motion: ok");
