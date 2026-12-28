/** A size by hand is in the numbers of a simple shape, where people read it, and the part is the same as with a scale. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Vec3 } from "../../src/engine/types.ts";
import { type Change, edit } from "../../src/language/change.ts";

const engine = (await loadAlchemesh()) as never;
const around: Vec3 = [3, 4, 0];
const pull = (factor: number, degrees = 0): Change => ({ kind: "turn", factor, degrees, around });
const by = (x: number, y: number, z: number): Change => ({ kind: "scale", by: [x, y, z], around });

/** The box around the part and its volume. */
function measure(script: string): number[] {
  const run = new Session(engine).run(script);
  assert.ok(run.ok, "message" in run ? `${run.message}\n${script}` : "");
  const [part] = run.parts;
  const { positions } = run.geometries.find(({ id }) => id === part.geometry)!;
  const m = part.matrices[0];
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const at = m[k] * positions[i] + m[k + 4] * positions[i + 1] + m[k + 8] * positions[i + 2] + m[k + 12];
      box[k] = Math.min(box[k], at);
      box[k + 3] = Math.max(box[k + 3], at);
    }
  }
  return box;
}

test("a box that the ring made larger has its real size in the script, and no scale", () => {
  assert.equal(edit("p = box(30, 20, 10)", "p", { kind: "turn", factor: 1.5, degrees: 0, around: [0, 0, -5] }), "p = box(45, 30, 15) | move(0, 0, 2.5)");
  assert.equal(edit("p = box(30, 20, 10, z0=0)", "p", { kind: "turn", factor: 1.5, degrees: 0, around: [0, 0, 0] }), "p = box(45, 30, 15, z0=0)");
  assert.equal(edit("p = box(45, 30, 15) | move(0, 0, 2.5)", "p", { kind: "turn", factor: 2, degrees: 45, around: [0, 0, -5] }), "p = box(90, 60, 30) | rot(0, 0, 45) | move(0, 0, 10)");
  assert.equal(edit("p = box(30, 20, 10) | scale(1.5, 1.5, 1.5)", "p", { kind: "turn", factor: 2, degrees: 0, around: [0, 0, 0] }), "p = box(90, 60, 30)");
  assert.equal(edit("p = box(30, 20, 10) | color(1, 0, 0)", "p", { kind: "scale", by: [2, 1, 1], around: [0, 0, 0] }), "p = box(60, 20, 10) | color(1, 0, 0)");
  assert.equal(edit("p = box(30, 20, 10) | rot(0, 0, 45)", "p", { kind: "turn", factor: 2, degrees: 0, around: [0, 0, 0] }), "p = box(60, 40, 20) | rot(0, 0, 45)");
});

test("the part is where and as large as a scale would make it", () => {
  const cases: [string, Change][] = [
    ["p = box(30, 20, 10, at=(5, 6, 7))", pull(1.7)],
    ["p = box(w=30, h=10, d=20, center=(5, 6, 7), rot=(0, 0, 30))", pull(1.7, 20)],
    ["p = cyl(5, 20, segs=48, at=(5, 6, 7))", pull(0.4)],
    ["p = cylinder(r=5, height=20, axis=x)", pull(3, -70)],
    ["p = cone(5, 2, 20, z0=4)", pull(2)],
    ["p = sphere(9, at=(1, 2, 3)) | color(1, 0, 0) | rot(10, 20, 30) | move(4, 5, 6)", pull(2)],
    ["p = capsule(3, 12)", pull(2)],
    ["p = torus(12, 3)", pull(2)],
    ["p = ellipsoid(3, 4, 5)", pull(2)],
    ['p = box(30, 20, 10) | color(1, 0, 0) | color(1, 1, 1, faces="max_z") | rot(0, 0, 90)', pull(2, 15)],
    ["p = box(30, 20, 10, at=(5, 6, 7))", by(2, 3, 0.5)],
  ];
  for (const [script, change] of cases) {
    const after = edit(script, "p", change)!;
    assert.doesNotMatch(after, /scale/, after);
    // The same hand on a part with a step that does nothing, and that nobody can put into the numbers.
    const [head, ...rest] = script.split(" | ");
    const other = edit([head, "scale(1 + 0)", ...rest].join(" | "), "p", change)!;
    assert.match(other, /scale\([\d.]+, [\d.]+, [\d.]+\)/, other);
    measure(after).forEach((value, i) => assert.ok(Math.abs(value - measure(other)[i]) < 2e-3, `${after}: ${value} is not ${measure(other)[i]}`));
  }
});

test("what would become another shape keeps its scale", () => {
  const cases: [string, Change][] = [
    ["w = 30\np = box(w, 20, 10)", pull(2)],
    ["p = box(30, 20, 10 / 2)", pull(2)],
    ["p = box(30, 20, 10) | bevel(vertical, 2)", pull(2)],
    ["p = box(30, 20, 10) | cut(cyl(3, 40))", pull(2)],
    ['p = box(30, 20, 10) | color(1, 0, 0, faces="z>4")', pull(2)],
    ["p = box(30, 20, 10) | rot(0, 0, 30)", by(2, 1, 1)],
    ["p = cyl(5, 20)", by(2, 1, 1)],
    ["p = box(30, 20, 10, rot=(0, 0, 30))", by(2, 1, 1)],
    ["p = cyl(5)", pull(2)],
    ["p = tube([(0, 0, 0), (0, 0, 9)], 1)", pull(2)],
  ];
  for (const [script, change] of cases) assert.match(edit(script, "p", change)!, /scale\(2, /, script);
});
