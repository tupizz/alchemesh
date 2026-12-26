// A lamp that a person drags: every pose of the small module is the one that the engine gives when the
// script has the same target, and a pose that cannot be changes nothing.
import assert from "node:assert/strict";
import { loadAlchemesh } from "alchemesh";
import { loadRig } from "alchemesh/rig";

const [engine, rigs] = await Promise.all([loadAlchemesh(), loadRig()]);

const lamp = ({ unit = "mm", scale = 1, tall = 300, aim = "" } = {}) => `units("${unit}")
tall = ${tall * scale}
foot = cyl(${60 * scale}, ${10 * scale}, z0=0)
_path = [(0, 0, 0), (0, 0, tall/2), (0, 0, tall)]
stem = sweep(circle2d(${5 * scale}), _path)
shade = cone(${60 * scale}, ${15 * scale}, ${50 * scale}, at=_path[-1])
bulb = sphere(${12 * scale}, at=(0, 0, tall - ${20 * scale}))
joint("head", ["shade", "bulb"], at=_path[-1], limit=60)
aim("head", (${300 * scale}, 0, 0), along=(0, 0, -1)${aim})
`;

const session = engine.createSession();
const near = (found, expected, tolerance, what) =>
  assert.ok(expected.every((value, i) => Math.abs(found[i] - value) <= tolerance), `${what}: ${found} is not ${expected}`);
const matrixOf = (rig, name) => [...rig.matrices.subarray(16 * rig.nodes.indexOf(name), 16 * rig.nodes.indexOf(name) + 16)];
const at = (m, [x, y, z]) => [0, 1, 2].map((k) => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12]);

// The lamp turns without changing either mesh. The summary must follow the joint in both directions.
{
  const editor = engine.createSession();
  const down = 'aim("head", (0, 0, 0), along=(0, 0, -1))';
  const start = editor.eval(lamp());
  const moved = editor.eval(down);
  const undo = editor.tx("undo");
  const repeated = editor.eval('aim("head", (300, 0, 0), along=(0, 0, -1))');
  editor.free();

  const checkTurn = (text) => {
    assert.match(text, /unchanged\(2\): foot, stem /);
    assert.match(text, /diff: bulb: pose changed; shade: pose changed/);
  };
  checkTurn(moved.text);
  checkTurn(undo);
  assert.deepEqual(moved.parts.bulb, start.parts.bulb, "measurements stay in the rest frame");
  assert.equal(repeated.diff, "");
  assert.match(repeated.text, /unchanged\(4\): bulb, foot, shade, stem /);
}

// The page and the engine show the same lamp, in any unit, before and after a drag and an edit.
for (const { unit, scale } of [{ unit: "mm", scale: 1 }, { unit: "m", scale: 0.001 }, { unit: "in", scale: 1 / 25.4 }]) {
  for (const tall of [300, 400]) {
    const script = lamp({ unit, scale, tall });
    const run = session.run(script);
    const rig = rigs.open(run.rig);
    assert.deepEqual(rig.nodes, ["bulb", "shade"]);
    const same = (nodes, what) => {
      for (const name of rig.nodes) near(matrixOf(rig, name), nodes.find((node) => node.name === name).matrix, 1e-4 * Math.max(1, 400 * scale), `${name} ${what}`);
    };
    same(run.nodes, "as it opens");

    for (const target of [[0, 300, 0], [-120, 80, 0], [200, -200, 100]].map((point) => point.map((value) => value * scale))) {
      assert.deepEqual(rig.pose({ head: target }), { ok: true, diagnostics: [] });
      const edited = session.edit(script, "head", { target });
      assert.deepEqual(edited.also, ["bulb", "shade"]);
      same(session.run(edited.script).nodes, `at ${target}`);
    }
    rig.free();
  }
}

// 45 degrees to the side: the bulb hangs 20 mm from the joint, so it goes 20 * sin 45 to the side.
{
  const run = session.run(lamp({ unit: "m", scale: 0.001 }));
  near(at(run.nodes.find(({ name }) => name === "bulb").matrix, [0, 0, 0.28]), [0.014142136, 0, 0.285857864], 1e-6, "metres");
}

// Out of reach: nothing moves, and the answer says how much is missing. The next good target works.
{
  const script = lamp();
  const rig = rigs.open(session.run(script).rig);
  rig.pose({ head: [0, 300, 0] });
  const last = [...rig.matrices];
  const { ok, diagnostics } = rig.pose({ head: [600, 0, 300] });
  assert.equal(ok, false);
  assert.deepEqual({ ...diagnostics[0], needed: Math.round(diagnostics[0].needed) }, { code: "joint_limit", joint: "head", needed: 90, limit: 60 });
  assert.equal(rig.pose({ head: [0, 0, 300] }).diagnostics[0].code, "target_too_close");
  assert.deepEqual([...rig.matrices], last);
  assert.throws(() => session.edit(script, "head", { target: [600, 0, 300] }), /90\.0 degrees.*limit is 60/);
  assert.throws(() => rig.pose({ neck: [0, 0, 0] }), /'neck'/);
  assert.throws(() => rig.pose({ head: [0, 0] }), /three numbers/);
  assert.equal(rig.pose({}).ok, true);

  // Another rig makes the memory grow, and the first one still answers.
  const many = rigs.open({ ...session.run(script).rig, nodes: Array.from({ length: 20000 }, (_, i) => ({ name: `n${i}`, joint: 0, rest: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] })) });
  assert.equal(rig.pose({ head: [0, 300, 0] }).ok, true);
  assert.deepEqual([...rig.matrices], last);
  many.free();
  rig.free();
  assert.throws(() => rig.pose({}), /freed/);
}

// A right triangle puts the target exactly at each inclusive limit.
// Both dragging and saving must accept it, even after reading the text back.
for (const [limit, target] of [[30, [50, 0, 50 * Math.sqrt(3)]], [60, [30 * Math.sqrt(3), 0, 30]], [45, [100, 0, 100]]]) {
  const script = `a = box(10, 10, 10, at=(0, 0, 50))
joint("head", "a", at=(0, 0, 0), limit=${limit})
aim("head", (0, 0, 100), along=(0, 0, 1))`;
  const rig = rigs.open(session.run(script).rig);
  assert.deepEqual(rig.pose({ head: target }), { ok: true, diagnostics: [] }, `drag to ${limit} degrees`);
  const saved = session.edit(script, "head", { target }).script;
  const reopened = session.run(saved);
  assert.deepEqual(reopened.rig.diagnostics, []);
  near(reopened.rig.aims[0].target, target, 1e-13, "saved target");
  near(reopened.nodes[0].matrix, [...rig.matrices], 1e-6, "saved pose");
  const last = [...rig.matrices];
  const over = [target[0] + 0.001, 0, target[2]];
  const refused = rig.pose({ head: over });
  assert.equal(refused.ok, false);
  assert.equal(refused.diagnostics[0].code, "joint_limit");
  assert.deepEqual([...rig.matrices], last);
  assert.throws(() => session.edit(saved, "head", { target: over }), new RegExp(`limit is ${limit}`));
  assert.deepEqual(session.run(saved).nodes, reopened.nodes);
  rig.free();
}

// A script asks for too much: the scene is there, in the nearest pose, and says so.
{
  const run = session.run(lamp().replace("(300, 0, 0)", "(600, 0, 300)"));
  assert.equal(run.rig.diagnostics[0].code, "joint_limit");
  assert.ok(run.warnings.some((warning) => warning.includes("'head'")), run.warnings.join("\n"));
}

// A lock holds the target against a hand, and the lamp still follows its model.
{
  const { script: locked } = session.edit(lamp(), "head", { lock: true });
  assert.equal(locked, lamp({ aim: ", lock=true" }));
  const rig = rigs.open(session.run(locked).rig);
  assert.equal(rig.pose({ head: [0, 300, 0] }).diagnostics[0].code, "locked");
  assert.throws(() => session.edit(locked, "head", { target: [0, 300, 0] }), /locked/);
  rig.free();
  const higher = session.run(locked.replace("tall = 300", "tall = 400"));
  near(at(higher.nodes.find(({ name }) => name === "bulb").matrix, [0, 0, 380]), [12, 0, 384], 1e-9, "a higher stem");
}

// A rig that is not one, and a scene without joints.
assert.throws(() => rigs.open({ joints: [], aims: [{ joint: "head", target: [0, 0, 0], along: [0, 0, 1] }], nodes: [] }), /no joint 'head'/);
assert.equal("rig" in session.run("a = box(1, 1, 1)"), false);

session.free();
console.log("npm_rig: ok");
