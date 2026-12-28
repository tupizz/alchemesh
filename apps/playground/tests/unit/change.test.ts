import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Vec3 } from "../../src/engine/types.ts";
import { type Change, edit, fields } from "../../src/language/change.ts";
import { describe, readRows } from "../../src/language/operations.ts";
import { carry } from "../../src/language/parts.ts";

const engine = await loadAlchemesh();
const page = (name: string) => readFileSync(new URL(`../../../../docs/reference/${name}.md`, import.meta.url), "utf8");
const known = describe(readRows(page("operations"), page("language-and-formats")), engine.spec());
const session = new Session(engine as never);

/** The corners of a part, measured by the engine. */
function corners(script: string, name: string): [Vec3, Vec3] {
  const scene = new Session(engine as never).run(script);
  assert.ok(scene.ok, "message" in scene ? `${scene.message}\n${script}` : "");
  const part = scene.parts.find((one) => one.name === name)!;
  const { positions } = scene.geometries.find(({ id }) => id === part.geometry)!;
  const [m] = part.matrices;
  const [min, max]: [Vec3, Vec3] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let i = 0; i < positions.length; i += 3) {
    for (const k of [0, 1, 2] as const) {
      const value = m[k] * positions[i] + m[k + 4] * positions[i + 1] + m[k + 8] * positions[i + 2] + m[k + 12];
      min[k] = Math.min(min[k], value);
      max[k] = Math.max(max[k], value);
    }
  }
  return [min, max];
}
const near = (actual: Vec3[], expected: number[][]) =>
  actual.forEach((corner, i) => corner.forEach((value, k) => assert.ok(Math.abs(value - expected[i][k]) < 1e-3, `${JSON.stringify(actual)} is not ${JSON.stringify(expected)}`)));

const change = (script: string, part: string, ...changes: Change[]) => changes.reduce((text, one) => edit(text, part, one)!, script);

test("a move is a new step, written the way the statement is written", () => {
  assert.equal(change("a = box(2, 2, 2)\nb = 1\n", "a", { kind: "move", by: [5, 0, 0] }), "a = box(2, 2, 2) | move(5, 0, 0)\nb = 1\n");
  assert.equal(
    change('a = box(2, 2, 2)\n    | bevel(all, 0.2)  # soft\n    | mat("oak", color=(1, 0, 0))\n', "a", { kind: "move", by: [5, 0, 0] }),
    'a = box(2, 2, 2)\n    | bevel(all, 0.2)  # soft\n    | move(5, 0, 0)\n    | mat("oak", color=(1, 0, 0))\n',
  );
});

test("moves add up in the step that is there", () => {
  const moved = change("a = box(2, 2, 2) | move(1, 2, 3)", "a", { kind: "move", by: [0.5, 0, 0] }, { kind: "move", by: [0, -2, 0] });
  assert.equal(moved, "a = box(2, 2, 2) | move(1.5, 0, 3)");
});

test("a move keeps the variables of the person", () => {
  const script = "tall = 10\na = box(2, 2, 2) | move(tall, tall*2 - 5, 1 if tall > 5 else 2)";
  const moved = change(script, "a", { kind: "move", by: [3, 1, 1] });
  assert.equal(moved, "tall = 10\na = box(2, 2, 2) | move(tall + 3, tall*2 - 4, (1 if tall > 5 else 2) + 1)");
  near(corners(moved, "a"), [[12, 15, 1], [14, 17, 3]]);
});

test("a turn is around the part, not around the world", () => {
  const script = "a = box(2, 6, 2) | move(10, 0, 0)";
  const turned = change(script, "a", { kind: "rotate", axis: 2, degrees: 90, around: [10, 0, 0] });
  near(corners(turned, "a"), [[7, -1, -1], [13, 1, 1]]);
  assert.equal(turned, "a = box(2, 6, 2) | rot(0, 0, 90) | move(10, 0, 0)");
});

test("two turns around one axis are one step", () => {
  const turn = (degrees: number): Change => ({ kind: "rotate", axis: 2, degrees, around: [10, 4, 0] });
  const turned = change("a = box(2, 6, 2) | move(10, 4, 0)", "a", turn(30), turn(60));
  assert.equal(turned, "a = box(2, 6, 2) | rot(0, 0, 90) | move(10, 4, 0)");
});

test("turns around different axes, moves and scales land where the hand put them", () => {
  const result = change(
    "a = box(2, 6, 4) | move(10, 0, 0)",
    "a",
    { kind: "rotate", axis: 2, degrees: 90, around: [10, 0, 0] },
    { kind: "rotate", axis: 0, degrees: 90, around: [10, 0, 0] },
    { kind: "move", by: [0, 0, 5] },
    { kind: "scale", by: [2, 1, 1], around: [10, 0, 5] },
  );
  near(corners(result, "a"), [[4, -2, 4], [16, 2, 6]]);
});

test("a part that is placed by an expression can still turn", () => {
  const script = "far = 10\na = box(2, 6, 2) | move(far, 0, 0)";
  const turned = change(script, "a", { kind: "rotate", axis: 2, degrees: 90, around: [10, 0, 0] });
  assert.match(turned, /move\(far, 0, 0\)/);
  near(corners(turned, "a"), [[7, -1, -1], [13, 1, 1]]);
});

test("a turn and a size of one pull are two steps, and the part stays where it stands", () => {
  const pull: Change = { kind: "turn", degrees: 90, factor: 1.5, around: [10, 0, 0] };
  const pulled = change("a = box(2, 6, 2) | move(10, 0, 1)", "a", pull);
  near(corners(pulled, "a"), [[5.5, -1.5, 0], [14.5, 1.5, 3]]);
  assert.equal(pulled, "a = box(2, 6, 2) | scale(1.5, 1.5, 1.5) | rot(0, 0, 90) | move(10, 0, 1.5)");
});

test("ten pulls leave the steps of one", () => {
  const pull = (degrees: number, factor: number): Change => ({ kind: "turn", degrees, factor, around: [10, 0, 0] });
  const pulled = change("a = box(2, 6, 2) | move(10, 0, 0)", "a", pull(30, 2), pull(15, 1), pull(0, 1.5), pull(45, 0.5));
  assert.equal(pulled, "a = box(2, 6, 2) | scale(1.5, 1.5, 1.5) | rot(0, 0, 90) | move(10, 0, 0)");
});

test("a pull that only turns, or only sizes, writes only that", () => {
  const script = "a = box(2, 6, 2) | move(10, 0, 0)";
  assert.equal(change(script, "a", { kind: "turn", degrees: 90, factor: 1, around: [10, 0, 0] }), "a = box(2, 6, 2) | rot(0, 0, 90) | move(10, 0, 0)");
  assert.equal(change(script, "a", { kind: "turn", degrees: 0, factor: 2, around: [10, 0, 0] }), "a = box(2, 6, 2) | scale(2, 2, 2) | move(10, 0, 0)");
});

test("a pull keeps the variables that turn, size and place the part", () => {
  const script = "tilt = 30\nbig = 2\nfar = 10\na = box(2, 6, 2) | scale(big, big, big) | rot(0, 0, tilt) | move(far, 0, 0)";
  const pulled = change(script, "a", { kind: "turn", degrees: 60, factor: 0.5, around: [10, 0, 0] });
  assert.match(pulled, /scale\(big, big, big\) \| rot\(0, 0, tilt\) \| move\(far, 0, 0\)/);
  near(corners(pulled, "a"), [[7, -1, -1], [13, 1, 1]]);
  // Still by the variable: without its 30 degrees the part stands 60 degrees around.
  const [min] = corners(pulled.replace("tilt = 30", "tilt = 120"), "a");
  assert.ok(Math.abs(min[0] - 9) < 1e-3, String(min));
});

test("a size that is not the same on every side stays before a turn", () => {
  const script = "a = box(2, 6, 2) | rot(0, 0, 90) | scale(2, 1, 1)";
  const pulled = change(script, "a", { kind: "turn", degrees: 90, factor: 1, around: [0, 0, 0] });
  near(corners(pulled, "a"), [[-1, -6, -1], [1, 6, 1]]);
});

test("a pull writes the place with the numbers that the view can show", () => {
  const script = "far = 30\na = box(30, 20, 10) | move(far, 0, 5)";
  const pulled = change(script, "a", { kind: "turn", degrees: 23, factor: 0.74, around: [30, 0, 0], step: 0.1 });
  // 30 - 30 * 0.74 * cos(23°) is 9.56479, and the other is -30 * 0.74 * sin(23°).
  assert.equal(pulled, "far = 30\na = box(30, 20, 10) | move(far, 0, 5) | scale(0.74, 0.74, 0.74) | rot(0, 0, 23) | move(9.6, -8.7, 0)");
});

test("two parts of which one is made from the other go in one pull", () => {
  const script = "a = box(2, 6, 2)\nb = a | move(20, 0, 0)\n";
  const pulled = carry(script, ["a", "b"], { kind: "turn", degrees: 90, factor: 2, around: [10, 0, 0] })!;
  near(corners(pulled, "a"), [[4, -22, -2], [16, -18, 2]]);
  near(corners(pulled, "b"), [[4, 18, -2], [16, 22, 2]]);
});

test("a choice between two shapes moves as a whole", () => {
  const script = "wide = 0\na = box(9, 9, 9) if wide > 1 else box(2, 2, 2)";
  near(corners(change(script, "a", { kind: "move", by: [5, 0, 0] }), "a"), [[4, -1, -1], [6, 1, 1]]);
});

test("a colour replaces the one that is there, and keeps the rest of the material", () => {
  const paint: Change = { kind: "color", color: [0.1, 0.2, 0.3] };
  assert.equal(change('a = box(1, 1, 1) | mat("oak", color=(1, 0, 0), roughness=0.5)', "a", paint), 'a = box(1, 1, 1) | mat("oak", color=(0.1, 0.2, 0.3), roughness=0.5)');
  assert.equal(change('a = box(1, 1, 1) | mat("oak", roughness=0.5)', "a", paint), 'a = box(1, 1, 1) | mat("oak", roughness=0.5, color=(0.1, 0.2, 0.3))');
  assert.equal(change("a = box(1, 1, 1) | color(1, 0, 0)", "a", paint), "a = box(1, 1, 1) | color(0.1, 0.2, 0.3)");
  assert.equal(change("a = box(1, 1, 1)", "a", paint), "a = box(1, 1, 1) | color(0.1, 0.2, 0.3)");
});

test("a colour does not repaint only the faces that have their own", () => {
  const script = 'a = box(1, 1, 1) | mat("oak", color=(1, 0, 0)) | mat("top", color=(0, 1, 0), faces=top)';
  assert.match(change(script, "a", { kind: "color", color: [0.1, 0.2, 0.3] }), /mat\("oak", color=\(0\.1, 0\.2, 0\.3\)\) \| mat\("top", color=\(0, 1, 0\)/);
});

test("the numbers of a part have the names that say the most", () => {
  const script = 'r = 12\nheight = 40\na = cyl(r, height, z0=2, at=(1, height*2, -3), segs=48) # 7\n  | bevel(top_rim, 1.5)\n  | mat("x9", color=(1, 0, 0), roughness=0.3)\n';
  assert.deepEqual(
    fields(script, "a", known).map(({ step, label, value }) => [step, label, value]),
    [
      ["cyl", "r", 12],
      ["cyl", "height", 40],
      ["cyl", "bottom", 2],
      ["cyl", "center x", 1],
      ["cyl", "segments", 48],
      ["bevel", "width", 1.5],
    ],
  );
});

test("a number changes where it is written, also when that is a variable", () => {
  const script = "height = 40 # tall\na = box(5, 6, height)\n";
  const [sx, , height] = fields(script, "a", known);
  assert.equal(edit(script, "a", { kind: "number", field: sx, value: 7.5 }), "height = 40 # tall\na = box(7.5, 6, height)\n");
  assert.equal(edit(script, "a", { kind: "number", field: height, value: 0.1 + 0.2 }), "height = 0.3 # tall\na = box(5, 6, height)\n");
});

test("the last statement that makes a part is the one that changes", () => {
  assert.equal(change("a = box(1, 1, 1)\na = a | move(1, 0, 0)\n", "a", { kind: "move", by: [1, 0, 0] }), "a = box(1, 1, 1)\na = a | move(2, 0, 0)\n");
});

test("a part that no statement names cannot be changed", () => {
  assert.equal(edit("peg = box(1, 1, 1)", "peg copies", { kind: "move", by: [1, 0, 0] }), null);
  assert.deepEqual(fields("peg = box(1, 1, 1)", "peg copies", known), []);
});

test("every change to the first scene still runs", async () => {
  const { FIRST_SCRIPT } = await import("../../src/demo/scenes.ts");
  for (const part of ["foot", "switch", "stem", "shade", "bulb"]) {
    const [min, max] = corners(FIRST_SCRIPT, part);
    const around = min.map((low, i) => (low + max[i]) / 2) as Vec3;
    const moved = change(FIRST_SCRIPT, part, { kind: "rotate", axis: 0, degrees: 180, around }, { kind: "move", by: [10, 20, 30] });
    near(corners(moved, part), [min.map((low, i) => low + [10, 20, 30][i]), max.map((high, i) => high + [10, 20, 30][i])]);
  }
  assert.ok(session.run(FIRST_SCRIPT).ok);
});

test("a colour of a person is called by its red, green and blue, and a place by its axes", () => {
  const script = "a = person(hair=(0.2, 0.13, 0.08), left_hand=(0.3, -0.4, 1.1))";
  const labels = fields(script, "a", known).map(({ label, value }) => `${label} ${value}`);
  assert.deepEqual(labels, ["hair red 0.2", "hair green 0.13", "hair blue 0.08", "left hand x 0.3", "left hand y -0.4", "left hand z 1.1"]);
});

test("two numbers that put a part against something say what they are", () => {
  const labels = fields('a = box(1, 1, 1) | align("x", "min", 2) | align(y, center, 0)', "a", known).filter(({ step }) => step === "align").map(({ label }) => label);
  assert.deepEqual(labels, ["x min", "y center"]);
});

test("the height of the centre has no field when z0 says where the ground of the shape is", () => {
  const places = (script: string) => fields(script, "a", known).filter(({ label }) => label.startsWith("center")).map(({ label }) => label);
  const height = (script: string) => {
    const result = new Session(engine as never).run(script);
    assert.ok(result.ok, script);
    const { matrices, geometry } = result.parts[0];
    const { positions } = result.geometries.find(({ id }) => id === geometry)!;
    return Math.min(...positions.filter((_, i) => i % 3 === 2)) + matrices[0][14];
  };
  for (const shape of ["box(1, 1, 1", "cyl(1, 2", "cone(1, 0, 2", "sphere(1", "torus(2, 0.5", "arc_tube(rx=2, rz=2, start=0, end=90, r=0.2", 'text3d("T", 1, 0.2']) {
    const script = (z: number, more: string) => `a = ${shape}, at=(3, 4, ${z})${more})`;
    // What the engine does with the number is what decides.
    assert.equal(height(script(0, ", z0=1")), height(script(5, ", z0=1")), shape);
    assert.equal(places(script(0, ", z0=1")).join(), "center x,center y", shape);
    assert.notEqual(height(script(0, "")), height(script(5, "")), shape);
    assert.equal(places(script(0, "")).join(), "center x,center y,center z", shape);
  }
  // Here z0 and z1 are how thick it is, and the centre still moves it.
  const plate = (z: number) => `a = extrude2d([(0, 0), (1, 0), (1, 1)], z0=0, z1=1, at=(0, 0, ${z}))`;
  assert.notEqual(height(plate(0)), height(plate(5)));
  assert.ok(places(plate(5)).includes("center z"));
});
