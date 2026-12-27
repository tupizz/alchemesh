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

// An arm with bones of 3 and 4. The places come from the triangle 3-4-5, in any unit.
const arm = ({ scale: s = 1, tall = 10, target = "(3, 0, 6)" } = {}) => `s = ${s}
tall = ${tall}
upper = box(0.4*s, 0.4*s, 3*s, at=(0, 0, (tall - 1.5)*s))
fore = box(0.3*s, 0.3*s, 4*s, at=(0, 0, (tall - 5)*s))
joint("shoulder", "upper", at=(0, 0, tall*s))
joint("elbow", "fore", at=(0, 0, (tall - 3)*s))
reach("elbow", ${target}, from="shoulder", tip=(0, 0, (tall - 7)*s), bend=(-1, 0, 0))
`;
const bonesAt = (matrix, { scale: s = 1, tall = 10 }, elbow, hand, what) => {
  const rest = (z) => [0, 0, z * s];
  const place = (point) => point.map((value) => value * s);
  for (const [bone, from, to] of [["upper", tall, [0, 0, tall]], ["upper", tall - 3, elbow], ["fore", tall - 3, elbow], ["fore", tall - 7, hand]]) {
    near(at(matrix(bone), rest(from)), place(to), 2e-6 * s, `${bone} from ${from}, ${what}`);
  }
};
for (const scale of [1, 0.001, 25.4]) {
  for (const [tall, elbow] of [[10, [-0.84, 0, 7.12]], [2, [3, 0, 2]]]) {
    const how = { scale, tall, target: `(${3 * scale}, 0, ${6 * scale})` };
    const script = arm(how);
    const run = session.run(script);
    const inRun = ({ nodes }) => (name) => nodes.find((node) => node.name === name).matrix;
    const rig = rigs.open(run.rig);
    const inRig = (name) => matrixOf(rig, name);
    bonesAt(inRun(run), how, elbow, [3, 0, 6], "as the script says");
    bonesAt(inRig, how, elbow, [3, 0, 6], "as the rig opens");

    const target = [5 * scale, 0, tall * scale];
    const straightAhead = [[1.8, 0, tall - 2.4], [5, 0, tall]];
    assert.deepEqual(rig.pose({ elbow: target }), { ok: true, diagnostics: [] });
    const edited = session.edit(script, "elbow", { target });
    assert.deepEqual(edited, { script: script.replace(how.target, `(${target.join(", ")})`), also: ["fore", "upper"] });
    bonesAt(inRig, how, ...straightAhead, "dragged");
    bonesAt(inRun(session.run(edited.script)), how, ...straightAhead, "saved");

    // Too far: the pose, the text and the scene stay.
    const last = [...rig.matrices];
    const far = [10 * scale, 0, tall * scale];
    const { ok, diagnostics } = rig.pose({ elbow: far });
    assert.deepEqual([ok, diagnostics[0].code, diagnostics[0].joint], [false, "out_of_reach", "elbow"]);
    near([diagnostics[0].missing], [3 * scale], 1e-9 * scale, "missing");
    assert.throws(() => session.edit(edited.script, "elbow", { target: far }), /'elbow' cannot reach/);
    assert.deepEqual([...rig.matrices], last);
    rig.free();
  }
}

// The hand and what it holds are in one variable, and a script in millimeters.
{
  const goal = (at) => `units("mm")\ngoal = ${at}\nball = sphere(0.3, at=goal)\n${arm({ target: "goal" })}`;
  const edited = session.edit(goal("(3, 0, 6)"), "elbow", { target: [5, 0, 10] });
  assert.deepEqual(edited, { script: goal("(5, 0, 10)"), also: ["ball", "fore", "upper"] });
}

// A foot with a joint of its own stays flat while a person drags the leg, and stops at the limit of its ankle.
{
  const leg = (target) => `thigh = box(0.8, 0.8, 4, at=(0, 0, 7))
shin = box(0.6, 0.6, 4, at=(0, 0, 3))
foot = box(2.4, 1, 1, at=(0.7, 0, 0.5))
joint("hip", "thigh", at=(0, 0, 9))
joint("knee", "shin", at=(0, 0, 5))
joint("ankle", "foot", at=(0, 0, 1), limit=60)
reach("knee", ${target}, from="hip", tip="ankle", bend=(1, 0, 0), turn=(0, 0, 90))
`;
  const script = leg("(0, 0, 1.5)");
  const rig = rigs.open(session.run(script).rig);
  // The toe is 1.9 before the ankle at rest, and after a turn of 90 degrees around Z it points to Y.
  const isFlat = (matrix, [x, y, z], what) => {
    near(at(matrix, [0, 0, 1]), [x, y, z], 2e-6, `the ankle, ${what}`);
    near(at(matrix, [1.9, 0, 0]), [x, y + 1.9, z - 1], 2e-6, `the toe, ${what}`);
  };
  const limited = { ok: false, diagnostics: [{ code: "joint_limit", joint: "ankle", needed: 90, limit: 60 }] };
  const opened = rigs.open(session.run(script.replace("limit=60", "limit=180")).rig);
  isFlat(matrixOf(opened, "foot"), [0, 0, 1.5], "opened");
  assert.deepEqual(opened.pose({ knee: [1, 2, 2] }), { ok: true, diagnostics: [] });
  isFlat(matrixOf(opened, "foot"), [1, 2, 2], "dragged");
  isFlat(session.run(leg("(1, 2, 2)").replace("limit=60", "limit=180")).nodes.find(({ name }) => name === "foot").matrix, [1, 2, 2], "saved");
  const { ok, diagnostics } = rig.pose({ knee: [0, 0, 1] });
  assert.deepEqual({ ok, diagnostics: diagnostics.map((found) => ({ ...found, needed: Math.round(found.needed) })) }, limited);
  opened.free();
  rig.free();
}

// An agent moves the hand with one statement, hears which parts moved, and undoes it.
{
  const editor = engine.createSession();
  editor.eval(arm() + "post = box(1, 1, 1, at=(-2, 0, 0))");
  const reach = (target) => `reach("elbow", ${target}, from="shoulder", tip=(0, 0, 3), bend=(-1, 0, 0))`;
  const first = editor.exportSceneBytes();
  assert.match(editor.eval(reach("(5, 0, 10)")).text, /diff: fore: pose changed; upper: pose changed/);
  assert.match(editor.tx("undo"), /diff: fore: pose changed; upper: pose changed/);
  assert.deepEqual(editor.exportSceneBytes(), first);
  const { warnings } = editor.eval(reach("(10, 0, 10)"));
  assert.ok(warnings.some((warning) => /'elbow'.* 3\.000 away/.test(warning)), warnings.join("\n"));
  editor.free();
}

// A rig that is not one, and a scene without joints.
assert.throws(() => rigs.open({ joints: [], aims: [{ joint: "head", target: [0, 0, 0], along: [0, 0, 1] }], nodes: [] }), /no joint 'head'/);
assert.equal("rig" in session.run("a = box(1, 1, 1)"), false);

// What a page gives the module comes back as it was, and a mistake in it moves nothing out of its place.
{
  const rest = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const names = ["cúpula", "灯 \u{1f4a1}", "tab\there", ""];
  const given = (change = {}) => ({
    joints: [{ name: "pivô 🔩", at: [0, 0, 2], limit: 60 }],
    aims: [{ joint: "pivô 🔩", target: [1, 0, 2 - Math.sqrt(3)], along: [0, 0, -1] }],
    nodes: names.map((name) => ({ name, joint: 0, rest })),
    ...change,
  });
  const rig = rigs.open(given());
  assert.deepEqual(rig.nodes, names);
  near(at([...rig.matrices.subarray(48, 64)], [0, 0, 1]), [0.5, 0, 2 - Math.sqrt(3) / 2], 1e-6, "the last node");
  const { diagnostics } = rig.pose({ "pivô 🔩": [1, 0, 2] });
  assert.deepEqual(Object.keys(diagnostics[0]), ["code", "joint", "needed", "limit"]);
  assert.equal(diagnostics[0].joint, "pivô 🔩");
  near([diagnostics[0].needed], [90], 1e-9, "needed");
  rig.free();

  const [joint] = given().joints;
  const [aim] = given().aims;
  const node = (change) => ({ nodes: [{ name: "shade", joint: 0, rest, ...change }] });
  for (const wrong of [
    { joints: [{ ...joint, at: [0, 0] }] },
    { joints: [{ ...joint, at: [0, 0, 2, 0] }] },
    { joints: [{ ...joint, limit: undefined }] },
    { aims: [{ ...aim, target: [1, 0, NaN] }] },
    { aims: [{ ...aim, along: undefined }] },
    node({ joint: 1 }),
    node({ joint: -1 }),
    node({ joint: 0.5 }),
    node({ rest: rest.slice(1) }),
  ]) assert.throws(() => rigs.open(given(wrong)), JSON.stringify(wrong));
}

session.free();
console.log("npm_rig: ok");
