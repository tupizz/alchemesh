/** The keys of `animate(...)` in the text of a script: what the sheet says about them, and how a hand changes them there. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";
import { type Channel, channels, easeKeys, insertKeys, moveKeys, type Picked, removeKeys, valueAt } from "../../src/language/keys.ts";

const ARM = `units("mm")
# The arm turns, and waits a little
turn = animate(keys=[(0, 0), (1.2, 70), (2.1, 70), (3.4, -35), (5, 0)], ease="in_out")  # degrees
lift = animate(keys=[(0, 0), (1.2, 18), (5, 0)])
base = cyl(26, 8)
arm = box(70, 12, 10) | rot(0, 0, turn) | move(0, 0, lift)
`;

const only = (script: string): Channel => {
  const all = channels(script);
  assert.equal(all.length, 1, JSON.stringify(all.map(({ name }) => name)));
  return all[0];
};
const pick = (script: string, name: string, ...frames: number[]): Picked[] => {
  const { id } = channels(script).find((channel) => channel.name === name)!;
  return frames.map((frame) => ({ channel: id, second: frame / 30 }));
};
const frames = (script: string, name: string) => channels(script).find((channel) => channel.name === name)?.keys?.map(({ frame }) => frame);
/** What a change left as it was: every line but these. */
const differing = (before: string, after: string) => {
  const [a, b] = [before.split("\n"), after.split("\n")];
  assert.equal(a.length, b.length);
  return b.filter((line, i) => line !== a[i]);
};
const runs = async (script: string) => {
  const result = new Session((await loadAlchemesh()) as never).run(script);
  assert.ok(result.ok, "message" in result ? `${result.message}\n${script}` : "");
  return result;
};

test("a value that goes straight into a step has the name of its axis, under its part", () => {
  const all = channels(ARM);
  assert.deepEqual(all.map(({ group, name, axis }) => [group, name, axis]), [["arm", "Z Rotation", 2], ["arm", "Z Location", 2]]);
  assert.deepEqual(all[0].keys!.map(({ frame, value }) => [frame, value]), [[0, 0], [36, 70], [63, 70], [102, -35], [150, 0]]);
});

test("an animate inside the step counts as well, and so does a size", () => {
  const all = channels("a = box(1, 1, 1) | move(animate(0, 4, seconds=2), 0, 0) | scale(1, animate(1, 2, seconds=1), 1)\nb = box(1, 1, 1) | move(animate(0, 9, seconds=3), 0, 0)");
  assert.deepEqual(all.map(({ group, name }) => [group, name]), [["a", "X Location"], ["a", "Y Scale"], ["b", "X Location"]]);
  assert.equal(new Set(all.map(({ id }) => id)).size, 3);
});

test("the camera has its place and its aim", () => {
  const all = channels("eye = animate(keys=[(0, (0, -2, 1)), (2, (1, -2, 1))])\naim = animate(keys=[(0, (0, 0, 0)), (2, (0, 0, 1))])\ncamera(eye=eye, target=aim, fov=animate(30, 50, seconds=2))");
  assert.deepEqual(all.map(({ group, name, axis }) => [group, name, axis]), [["Camera", "Location", null], ["Camera", "Target", null], ["Camera", "Field of view", null]]);
  assert.deepEqual(all[0].keys![1].value, [1, -2, 1]);
});

test("a value with a calculation on its way keeps the name of the script", () => {
  const script = "bend = animate(0, 40, seconds=2)\narm = box(1, 1, 1) | rot(0, bend + 5, 0)";
  assert.deepEqual([only(script).group, only(script).name], ["arm", "bend"]);
});

test("a value that moves several parts is there once, under none of them, and says which they are", () => {
  const script = "t = animate(0, 360, seconds=12)\nsun = cyl(1, 1) | rot(0, 0, t)\n_planet = cyl(1, 1) | rot(0, 0, -t)\nplanet_1 = _planet | move(3, 0, 0)\nplanet_2 = _planet | move(-3, 0, 0)\nring = cyl(9, 1)";
  const channel = only(script);
  assert.deepEqual([channel.group, channel.name, channel.parts], [null, "t", ["sun", "planet_1", "planet_2"]]);
});

test("a comment, a text and another word have no keys", () => {
  assert.deepEqual(channels('# turn = animate(0, 1, seconds=2)\na = text3d("animate(0, 1, seconds=2)", 1, 1)\nreanimate = 5\nb = box(reanimate, 1, 1)'), []);
});

test("keys that a loop or a function makes are only there to see", () => {
  const loop = only("t = animate(keys=[(i, i * i) for i in range(4)])\na = box(1, 1, 1) | move(t, 0, 0)");
  assert.equal(loop.keys, null);
  const call = only("def path(z) = [(0, z), (2, 3)]\nt = animate(keys=path(4))\na = box(1, 1, 1) | move(t, 0, 0)");
  assert.equal(call.keys, null);
});

test("a time from a variable has its place, and is held by its words", () => {
  const { keys } = only("seconds = 6\nlift = animate(keys=[(0, 0), (2.5, 4), (seconds / 2, 5), (seconds, 0)])\na = box(1, 1, 1) | move(0, 0, lift)");
  assert.deepEqual(keys!.map(({ frame, held }) => [frame, held]), [[0, null], [75, null], [90, "seconds / 2"], [180, "seconds"]]);
});

test("a key goes to another frame, and nothing else in the text changes", () => {
  const moved = moveKeys(ARM, pick(ARM, "Z Rotation", 36), 12)!;
  assert.deepEqual(differing(ARM, moved.script), ['turn = animate(keys=[(0, 0), (1.6, 70), (2.1, 70), (3.4, -35), (5, 0)], ease="in_out")  # degrees']);
  assert.deepEqual(moved.picked, pick(moved.script, "Z Rotation", 48));
});

test("a frame is written so that the motion has it exactly", () => {
  const moved = moveKeys(ARM, pick(ARM, "Z Location", 36), 14)!;
  assert.match(moved.script, /\(1\.66667, 18\)/);
  assert.deepEqual(frames(moved.script, "Z Location"), [0, 50, 150]);
});

test("a key between two frames keeps its distance to them", () => {
  const script = "a = box(1, 1, 1) | move(animate(keys=[(0, 0), (4.668, 2), (9, 3)]), 0, 0)";
  const id = only(script).id;
  assert.match(moveKeys(script, [{ channel: id, second: 4.668 }], 30)!.script, /\(5\.668, 2\)/);
});

test("a key that passes another one takes its words along, and the text stays in order", () => {
  const script = "h = 7\na = box(1, 1, 1) | move(animate(keys=[\n  (0, 0), # start\n  (1, h * 2),\n  (2, 5),\n  (3, 0),\n]), 0, 0)";
  const { script: after } = moveKeys(script, pick(script, "X Location", 30), 45)!;
  assert.equal(after, "h = 7\na = box(1, 1, 1) | move(animate(keys=[\n  (0, 0), # start\n  (2, 5),\n  (2.5, h * 2),\n  (3, 0),\n]), 0, 0)");
});

test("a key that lands on another one takes its place", () => {
  const { script, picked } = moveKeys(ARM, pick(ARM, "Z Rotation", 36), 27)!;
  assert.match(script, /turn = animate\(keys=\[\(0, 0\), \(2\.1, 70\), \(3\.4, -35\), \(5, 0\)\], ease="in_out"\) {2}# degrees/);
  assert.equal(picked.length, 1);
});

test("the last two keys of a value never become one by moving", () => {
  const script = "a = box(1, 1, 1) | move(animate(keys=[(0, 3), (1, 5)]), 0, 0)";
  assert.deepEqual(frames(moveKeys(script, pick(script, "X Location", 30), -30)?.script ?? script, "X Location")?.length, 2);
});

test("no key goes before the start, and those of one gesture stay together", () => {
  const { script } = moveKeys(ARM, [...pick(ARM, "Z Rotation", 36, 63), ...pick(ARM, "Z Location", 150)], -50)!;
  assert.deepEqual(frames(script, "Z Rotation"), [0, 27, 102, 150]);
  assert.deepEqual(frames(script, "Z Location"), [0, 36, 114]);
});

test("a time that is a formula stays, and the change says so", () => {
  const script = "seconds = 6\na = box(1, 1, 1) | move(animate(keys=[(0, 0), (2, 4), (seconds, 0)]), 0, 0)";
  const moved = moveKeys(script, pick(script, "X Location", 60, 180), 15)!;
  assert.match(moved.script, /\(2\.5, 4\), \(seconds, 0\)/);
  assert.deepEqual(moved.held, ["seconds"]);
  assert.equal(moveKeys(script, pick(script, "X Location", 180), 15)!.script, script);
});

test("a value that is a formula goes along as it is", () => {
  const script = "up = 150\na = box(1, 1, 1) | move(0, 0, animate(keys=[(0, 0), (1, up), (3, up / 2)]))";
  assert.match(moveKeys(script, pick(script, "Z Location", 30), 30)!.script, /\(2, up\), \(3, up \/ 2\)/);
});

test("the short form keeps its words while it can, and becomes a list when it cannot", () => {
  const script = 'full = 360\nturn = animate(0, full, seconds=2, ease="in")\na = box(1, 1, 1) | rot(0, 0, turn)';
  assert.match(moveKeys(script, pick(script, "Z Rotation", 60), 30)!.script, /turn = animate\(0, full, seconds=3, ease="in"\)/);
  assert.match(moveKeys(script, pick(script, "Z Rotation", 0), 30)!.script, /turn = animate\(keys=\[\(1, 0\), \(2, full\)\], ease="in"\)/);
});

test("a new key has the value that the motion has there, so nothing moves", async () => {
  const inserted = insertKeys(ARM, [channels(ARM)[1].id], 2)!;
  // From 18 at 1.2 s to 0 at 5 s, straight.
  assert.match(inserted.script, /lift = animate\(keys=\[\(0, 0\), \(1\.2, 18\), \(2, 14\.2105\), \(5, 0\)\]\)/);
  assert.deepEqual(inserted.picked, [{ channel: channels(ARM)[1].id, second: 2 }]);
  await runs(inserted.script);
});

test("a new key goes into the short form, after the last key, and into a point", () => {
  assert.match(insertKeys("a = box(1, 1, 1) | rot(0, 0, animate(0, 360, seconds=2))", ["a.Z Rotation"], 1)!.script, /animate\(keys=\[\(0, 0\), \(1, 180\), \(2, 360\)\]\)/);
  assert.match(insertKeys(ARM, [channels(ARM)[1].id], 6)!.script, /\(5, 0\), \(6, 0\)\]/);
  const eye = "eye = animate(keys=[(0, (0, -2, 1)), (2, (1, -2, 2))])\ncamera(eye=eye, target=(0, 0, 0))";
  assert.match(insertKeys(eye, [only(eye).id], 1)!.script, /\(1, \(0\.5, -2, 1\.5\)\)/);
});

test("where there is a key already, a new one changes nothing", () => {
  assert.equal(insertKeys(ARM, [channels(ARM)[0].id], 1.2)!.script, ARM);
});

test("keys go away with the comma of each, and what is around stays", async () => {
  const { script } = removeKeys(ARM, pick(ARM, "Z Rotation", 0, 63, 150), 0)!;
  assert.deepEqual(differing(ARM, script), ['turn = animate(keys=[(1.2, 70), (3.4, -35)], ease="in_out")  # degrees']);
  await runs(script);
});

test("the last key that is left is the value, with its words", async () => {
  const script = "up = 4\na = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, up), (3, 0)]), 0, 0)";
  const { script: one } = removeKeys(script, pick(script, "X Location", 0, 90), 0)!;
  assert.equal(one, "up = 4\na = box(1, 1, 1) | move(up, 0, 0)");
  // Without any key it stays as it is now, between 0 and 4.
  assert.match(removeKeys(script, pick(script, "X Location", 0, 30, 90), 0.5)!.script, /move\(2, 0, 0\)/);
  await runs(one);
});

test("a value on the way is the one of the engine, for each way to go there", async () => {
  const same = (ease: string) => `(0.2, 1), (1, 9), (2.5, -3), (3, -3)], ease="${ease}"`;
  for (const ease of [...["linear", "in", "out", "in_out", "hold"].map(same), '(0.2, 1, "hold"), (1, 9), (2.5, -3, "out"), (3, -3)], ease="in"']) {
    const script = `a = box(1, 1, 1) | move(animate(keys=[${ease}), 0, 0)`;
    const { moving } = await runs(script);
    const { Movement } = await import("../../src/engine/movement.ts");
    const movement = new Movement(moving!);
    const [{ matrix }] = movement.at(0);
    const start = matrix[12];
    for (const frame of [0, 3, 10, 29, 30, 44, 75, 80, 90]) {
      const x = movement.at(frame / 30)[0].matrix[12] - start + 1;
      const value = valueAt(only(script), frame / 30) as number;
      assert.ok(Math.abs(value - x) < 1e-4, `${ease} at frame ${frame}: ${value}, and the engine has ${x}`);
    }
  }
});

test("someone else's line before it moves the text, and the picked keys stay the same ones", () => {
  const picked = pick(ARM, "Z Rotation", 36);
  const later = `# a new first line\n${ARM.replace("base = cyl(26, 8)", "base = cyl(30, 8)")}`;
  assert.match(moveKeys(later, picked, 3)!.script, /\(1\.3, 70\)/);
  assert.equal(moveKeys(later.replace("(1.2, 70)", "(1.25, 70)"), picked, 3), null);
});

test("a call that stands at another place of the text is changed there, also after many changes", () => {
  const lines = (first: string) => `${first}\na = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 5), (2, 0)], ease="hold"), 0, 0)\nb = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 5), (2, 0)], ease="hold"), 3, 0)\n`;
  let script = lines("n = 1");
  for (const [first, frame] of [["n = 1", 31], ["name = 100", 32], ["", 33]] as const) {
    script = lines(first);
    const id = channels(script).find(({ group }) => group === "b")!.id;
    const changed = moveKeys(script, [{ channel: id, second: 1 }], frame - 30)!;
    const at = script.lastIndexOf("(1, 5)");
    assert.equal(changed.script, `${script.slice(0, at)}(${+(frame / 30).toFixed(5)}, 5)${script.slice(at + 6)}`);
    assert.deepEqual(channels(changed.script).find(({ group }) => group === "b")!.keys!.map(({ frame }) => frame), [0, frame, 60]);
    assert.deepEqual(channels(changed.script).find(({ group }) => group === "a")!.keys!.map(({ frame }) => frame), [0, 30, 60]);
  }
});

test("the same words mean another motion when the name in them has another value, also a name that an argument has", () => {
  for (const name of ["wait", "seconds", "from", "to", "keys", "ease"]) {
    const list = (value: number) => `${name} = ${value}\na = box(1, 1, 1) | move(animate(keys=[(0, 0), (${name}, 5), (90, 0)], ease="in"), 0, 0)`;
    const short = (value: number) => `${name} = ${value}\na = box(1, 1, 1) | rot(0, 0, animate(0, 360, seconds=${name}))`;
    for (const script of [list, short]) assert.deepEqual([2, 3].map((value) => channels(script(value))[0].keys![1].frame), [60, 90], script(2));
  }
});

/** A motion with these keys, one in each line. */
const listed = (...lines: string[]) => ["a = box(1, 1, 1) | move(animate(keys=[", ...lines.map((line) => `  ${line}`), "]), 0, 0)"].join("\n");
const LISTED = listed("(0, 0), # start", "(1, 2), # up, then", "(2, 5), # top", "(3, 0), # end");

test("the comment at the end of a line goes with the key of that line", async () => {
  const id = only(LISTED).id;
  const changed = [
    [moveKeys(LISTED, [{ channel: id, second: 1 }], 45), listed("(0, 0), # start", "(2, 5), # top", "(2.5, 2), # up, then", "(3, 0), # end")],
    [moveKeys(LISTED, [{ channel: id, second: 3 }], -75), listed("(0, 0), # start", "(0.5, 0), # end", "(1, 2), # up, then", "(2, 5), # top")],
    // It takes the place of the top.
    [moveKeys(LISTED, [{ channel: id, second: 1 }], 30), listed("(0, 0), # start", "(2, 2), # up, then", "(3, 0), # end")],
    [removeKeys(LISTED, [{ channel: id, second: 3 }], 0), listed("(0, 0), # start", "(1, 2), # up, then", "(2, 5), # top")],
    [removeKeys(LISTED, [0, 2].map((second) => ({ channel: id, second })), 0), listed("(1, 2), # up, then", "(3, 0), # end")],
    [insertKeys(LISTED, [id], 1.5), listed("(0, 0), # start", "(1, 2), # up, then", "(1.5, 3.5),", "(2, 5), # top", "(3, 0), # end")],
    [insertKeys(LISTED, [id], 4), listed("(0, 0), # start", "(1, 2), # up, then", "(2, 5), # top", "(3, 0), # end", "(4, 0),")],
  ] as const;
  for (const [change, expected] of changed) {
    assert.equal(change!.script, expected);
    await runs(expected);
  }
});

test("a comment in a line of its own stays where it is", async () => {
  const script = listed("# first it waits", "(0, 0),", "(1, 2),", "# and then it falls", "(2, 5),", "(3, 0)", "# the end");
  const id = only(script).id;
  const at = (...seconds: number[]) => seconds.map((second) => ({ channel: id, second }));
  const changed = [
    [removeKeys(script, at(0), 0), listed("# first it waits", "(1, 2),", "# and then it falls", "(2, 5),", "(3, 0)", "# the end")],
    [removeKeys(script, at(2), 0), listed("# first it waits", "(0, 0),", "(1, 2),", "# and then it falls", "(3, 0)", "# the end")],
    [removeKeys(script, at(2, 3), 0), listed("# first it waits", "(0, 0),", "(1, 2)", "# and then it falls", "# the end")],
    [moveKeys(script, at(1), 45), listed("# first it waits", "(0, 0),", "(2, 5),", "# and then it falls", "(2.5, 2),", "(3, 0)", "# the end")],
  ] as const;
  for (const [change, expected] of changed) {
    assert.equal(change!.script, expected);
    await runs(expected);
  }
});

test("a comment after several keys is about their line, and one never hides a key", async () => {
  const lines = "a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 2), # up\n  (2, 5), # top\n  (3, 0)]), 0, 0)";
  const id = only(lines).id;
  const at = (second: number) => [{ channel: id, second }];
  const changed = [
    [removeKeys(lines, at(1), 0), "a = box(1, 1, 1) | move(animate(keys=[(0, 0), # up\n  (2, 5), # top\n  (3, 0)]), 0, 0)"],
    [removeKeys(lines, at(3), 0), "a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 2), # up\n  (2, 5) # top\n  ]), 0, 0)"],
    [moveKeys(lines.replace("(3, 0)]", "(3, 0) # end, (4, 1)\n  ]"), at(3), -15), "a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 2), # up\n  (2, 5), # top\n  (2.5, 0) # end, (4, 1)\n  ]), 0, 0)"],
    [moveKeys(lines.replace("(3, 0)]", "(3, 0) # end, (4, 1)\n  ]"), at(3), -45), "a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 2), # up\n  (1.5, 0), # end, (4, 1)\n  (2, 5) # top\n  ]), 0, 0)"],
    [moveKeys(lines, at(2), 45), "a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 2), # up\n  (3, 0),\n  (3.5, 5) # top\n  ]), 0, 0)"],
    [moveKeys(lines, at(2), -45), "a = box(1, 1, 1) | move(animate(keys=[(0, 0), (0.5, 5), # top # up\n  (1, 2),\n  (3, 0)]), 0, 0)"],
  ] as const;
  for (const [change, expected] of changed) {
    assert.equal(change!.script, expected);
    await runs(expected);
  }
});

test("a key goes up in its value, and only that number changes in the text", async () => {
  const up = moveKeys(ARM, pick(ARM, "Z Rotation", 36), 0, { by: 5 })!;
  assert.deepEqual(differing(ARM, up.script), ['turn = animate(keys=[(0, 0), (1.2, 75), (2.1, 70), (3.4, -35), (5, 0)], ease="in_out")  # degrees']);
  assert.deepEqual(up.picked, pick(ARM, "Z Rotation", 36));
  const both = moveKeys(ARM, pick(ARM, "Z Rotation", 36, 102), 3, { by: -10 })!;
  assert.deepEqual(differing(ARM, both.script), ['turn = animate(keys=[(0, 0), (1.3, 60), (2.1, 70), (3.5, -45), (5, 0)], ease="in_out")  # degrees']);
  await runs(both.script);
});

test("a key that passes another one, or lands on it, brings its own new value", () => {
  assert.match(moveKeys(ARM, pick(ARM, "Z Rotation", 63), -45, { by: 1 })!.script, /\(0, 0\), \(0\.6, 71\), \(1\.2, 70\), \(3\.4, -35\)/);
  assert.match(moveKeys(ARM, pick(ARM, "Z Rotation", 36), 27, { by: 1 })!.script, /\(0, 0\), \(2\.1, 71\), \(3\.4, -35\)/);
});

test("a value has no noise of the calculation", () => {
  const script = "a = box(1, 1, 1) | move(animate(keys=[(0, 0.1), (1, 0.2)]), 0, 0)";
  assert.match(moveKeys(script, pick(script, "X Location", 0, 30), 0, { by: 0.2 })!.script, /\(0, 0\.3\), \(1, 0\.4\)/);
});

test("a value that is a name or a formula stays, and the change says which, while its time goes along", () => {
  const script = "up = 150\na = box(1, 1, 1) | move(0, 0, animate(keys=[(0, 0), (1, up), (3, up / 2)]))";
  const moved = moveKeys(script, pick(script, "Z Location", 0, 30, 90), 6, { by: 4 })!;
  assert.match(moved.script, /keys=\[\(0\.2, 4\), \(1\.2, up\), \(3\.2, up \/ 2\)\]/);
  assert.deepEqual(moved.held, ["up", "up / 2"]);
  assert.deepEqual(moveKeys(script, pick(script, "Z Location", 30), 6)!.held, []);
  assert.deepEqual(only(script).keys!.map(({ fixed }) => fixed), [[null], ["up"], ["up / 2"]]);
});

test("a key with a time from a name can still go up", () => {
  const script = "end = 6\na = box(1, 1, 1) | move(animate(keys=[(0, 0), (end, 4)]), 0, 0)";
  const moved = moveKeys(script, pick(script, "X Location", 180), 9, { by: 2 })!;
  assert.match(moved.script, /\(end, 6\)/);
  assert.deepEqual([moved.by, moved.held], [0, ["end"]]);
});

test("of a point only the number of the curve in the hand changes, or all three", () => {
  const eye = "far = 9\neye = animate(keys=[(0, (0, -2, 1)), (2, ( 1, far, 2 ))])  # from the door\ncamera(eye=eye, target=(0, 0, 0))";
  const { id } = only(eye);
  const at = (second: number) => [{ channel: id, second }];
  assert.match(moveKeys(eye, at(0), 0, { by: 0.5, only: 2 })!.script, /\(0, \(0, -2, 1\.5\)\), \(2, \( 1, far, 2 \)\)\]\) {2}# from the door/);
  assert.match(moveKeys(eye, at(2), 0, { by: 0.5 })!.script, /\(2, \( 1\.5, far, 2\.5 \)\)/);
  assert.deepEqual(moveKeys(eye, at(2), 0, { by: 0.5 })!.held, ["far"]);
  assert.deepEqual(moveKeys(eye, at(2), 0, { by: 0.5, only: 0 })!.held, []);
});

test("the short form keeps its words when only a value changes", () => {
  const script = 'full = 360\nturn = animate(0, full, seconds=2, ease="in")\na = box(1, 1, 1) | rot(0, 0, turn)';
  assert.match(moveKeys(script, pick(script, "Z Rotation", 0), 0, { by: 15 })!.script, /turn = animate\(15, full, seconds=2, ease="in"\)/);
  assert.match(moveKeys(script, pick(script, "Z Rotation", 0), 30, { by: 15 })!.script, /turn = animate\(keys=\[\(1, 15\), \(2, full\)\], ease="in"\)/);
});

// The way from a key to the next one

const ONE = (keys: string, more = "") => `a = box(1, 1, 1) | move(animate(keys=[${keys}]${more}), 0, 0)`;
const eased = (keys: string, frames: number[], ease: "in" | "out" | "in_out" | "linear" | "hold", more = "") => {
  const script = ONE(keys, more);
  return easeKeys(script, pick(script, "X Location", ...frames), ease)?.script;
};

test("a key has its own way to the next one, or the one of all", () => {
  const { keys } = only(ONE('(0, 1, "hold"), (1, 9), (2, 5, "in"), (3, 0)', ', ease="out"'));
  assert.deepEqual(keys!.map(({ ease }) => ease), ["hold", "out", "in", "out"]);
});

test("a value on the way goes as its key says", () => {
  const channel = only(ONE('(0, 1, "hold"), (1, 9), (2, 5, "in"), (3, 1)'));
  assert.deepEqual([0.5, 1, 1.5, 2.5].map((second) => valueAt(channel, second)), [1, 9, 7, 4]);
});

test("a key that moves takes its own way along", () => {
  const script = ONE('(0, 1), (1, 9, "hold"), (2, 5)');
  assert.equal(moveKeys(script, pick(script, "X Location", 30), 45, { by: 1 })!.script, ONE('(0, 1), (2, 5), (2.5, 10, "hold")'));
});

test("a new key between two goes on in the way that was there", () => {
  const script = ONE('(0, 1, "hold"), (2, 9)');
  const { script: more } = insertKeys(script, ["a.X Location"], 1)!;
  assert.equal(more, ONE('(0, 1, "hold"), (1, 1, "hold"), (2, 9)'));
  assert.equal(valueAt(only(more), 1.9), 1);
});

test("another way is one word in the key, and goes away when it is the one of all", () => {
  assert.equal(eased("(0, 1), (1, 9), (2, 5)", [30], "hold"), ONE('(0, 1), (1, 9, "hold"), (2, 5)'));
  assert.equal(eased('(0, 1), (1, 9, "hold"), (2, 5)', [30], "in"), ONE('(0, 1), (1, 9, "in"), (2, 5)'));
  assert.equal(eased('(0, 1), (1, 9, "hold"), (2, 5)', [30], "linear"), ONE("(0, 1), (1, 9), (2, 5)"));
  assert.equal(eased("(0, 1), (1, 9), (2, 5)", [0], "linear", ', ease="in"'), ONE('(0, 1, "linear"), (1, 9), (2, 5)', ', ease="in"'));
});

test("the same way for every key is the one word of the call", () => {
  assert.equal(eased('(0, 1), (1, 9, "in"), (2, 5)', [0, 30, 60], "hold"), ONE("(0, 1), (1, 9), (2, 5)", ', ease="hold"'));
  assert.equal(eased('(0, 1), (1, 9, "in"), (2, 5)', [0, 30], "out", ', ease="in"'), ONE("(0, 1), (1, 9), (2, 5)", ', ease="out"'));
  assert.equal(eased("(0, 1), (1, 9), (2, 5)", [0, 30], "linear", ', ease="in"'), ONE("(0, 1), (1, 9), (2, 5)", ', ease="linear"'));
});

test("the short form stays short with another way", () => {
  const script = "a = box(1, 1, 1) | rot(0, 0, animate(0, 90, seconds=2))";
  const inOut = easeKeys(script, pick(script, "Z Rotation", 0), "in_out")!.script;
  assert.equal(inOut, 'a = box(1, 1, 1) | rot(0, 0, animate(0, 90, seconds=2, ease="in_out"))');
  assert.equal(easeKeys(inOut, pick(inOut, "Z Rotation", 0, 60), "hold")!.script, script.replace("seconds=2", 'seconds=2, ease="hold"'));
});

test("nothing comes after the last key, so its way changes nothing", () => {
  assert.equal(eased("(0, 1), (1, 9), (2, 5)", [60], "hold"), ONE("(0, 1), (1, 9), (2, 5)"));
});

test("another way leaves comments and formulas as they are", () => {
  const script = "far = 9\na = box(1, 1, 1) | move(animate(keys=[\n  (0, 1),  # rest\n  (1, far + 1),  # there, and back\n  (2, 1),\n]), 0, 0)";
  assert.deepEqual(differing(script, easeKeys(script, pick(script, "X Location", 30), "hold")!.script), ['  (1, far + 1, "hold"),  # there, and back']);
});
