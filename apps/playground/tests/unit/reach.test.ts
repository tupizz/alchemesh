import assert from "node:assert/strict";
import { test } from "node:test";
import { Box3, Vector3 } from "three";
import { reach, type Solid } from "../../src/viewer/reach.ts";

const place = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
function solid(points: number[], matrices = [place(0, 0, 0)]): Solid {
  const box = new Box3();
  for (const m of matrices) for (let i = 0; i < points.length; i += 3) box.expandByPoint(new Vector3(points[i] * m[0] + points[i + 1] * m[4] + m[12], points[i] * m[1] + points[i + 1] * m[5] + m[13], points[i + 2] + m[14]));
  return { positions: new Float32Array(points), matrices, box };
}
const diagonal = new Vector3(1, 1, 0).normalize();

test("a pole across a square reaches as far as the pole, and not as far as the square", () => {
  const pole = solid([-10, 10, 0, 10, -10, 0]);
  assert.equal(reach([pole], diagonal), 0);
  assert.equal(reach([pole], new Vector3(1, 0, 0)), 10);
  assert.equal(reach([pole], new Vector3(-1, 0, 0)), 10);
});

test("the furthest of all shapes and copies counts, in any order", () => {
  const near = solid([0, 0, 0, 1, 0, 0]);
  const copies = solid([0, 0, 0, 1, 0, 0], [place(5, 0, 0), place(-20, 0, 0)]);
  for (const solids of [[near, copies], [copies, near]]) {
    assert.equal(reach(solids, new Vector3(1, 0, 0)), 6);
    assert.equal(reach(solids, new Vector3(-1, 0, 0)), 20);
  }
});

test("a turned copy reaches where it is after the turn", () => {
  const quarter = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  assert.equal(reach([solid([0, 0, 0, 7, 0, 0], [quarter])], new Vector3(0, 1, 0)), 7);
});
