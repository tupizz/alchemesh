/** One side of a part goes out or in by a number of the script, and all the rest of the part stays where it is. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Spot, Vec3 } from "../../src/engine/types.ts";
import { fields } from "../../src/language/change.ts";
import { describe, readRows } from "../../src/language/operations.ts";

const session = new Session((await loadAlchemesh()) as never);
const page = async (name: string) => (await readFile(new URL(`../../../../docs/reference/${name}.md`, import.meta.url))).toString();
const OPERATIONS = describe(readRows(await page("operations"), await page("language-and-formats")), session.reference());

/** The corners of the part, each of them once. */
function corners(script: string): Vec3[] {
  const run = new Session(engineOf()).run(script);
  assert.ok(run.ok, "message" in run ? `${run.message}\n${script}` : "");
  const part = run.parts.find(({ name }) => name === "p")!;
  const { positions } = run.geometries.find(({ id }) => id === part.geometry)!;
  const m = part.matrices[0];
  const all = new Map<string, Vec3>();
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.subarray(i, i + 3);
    const at = [0, 1, 2].map((k) => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12]) as Vec3;
    all.set(at.map((value) => (Math.round(value * 1e3) / 1e3 + 0).toFixed(3)).join(), at);
  }
  return [...all.values()];
}
const shared = await loadAlchemesh();
const engineOf = () => shared as never;
const volume = (script: string): number => {
  const run = new Session(engineOf()).run(script);
  assert.ok(run.ok);
  const { positions, indices } = run.geometries.find(({ id }) => id === run.parts.find(({ name }) => name === "p")!.geometry)!;
  let sum = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = [0, 1, 2].map((k) => positions.subarray(3 * indices[i + k], 3 * indices[i + k] + 3));
    sum += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return sum;
};
const range = (script: string) => [0, 1, 2].map((k) => {
  const all = corners(script).map((at) => at[k]);
  return [Math.min(...all), Math.max(...all)].map((value) => Number(value.toFixed(3)));
});
const pull = (script: string, spot: Spot, by: number) => session.pull(script, "p", fields(script, "p", OPERATIONS), spot, by, false)?.script ?? null;
const furthest = (script: string, spot: Spot, by: number) => session.pull(script, "p", fields(script, "p", OPERATIONS), spot, by, true);
const RIGHT: Spot = { at: [30, 1, 1], normal: [1, 0, 0] };

test("the right side of a box goes out, and the left one stays", () => {
  assert.equal(pull("p = box(60, 40, 24)", RIGHT, 10), "p = box(70, 40, 24, at=(5, 0, 0))");
  assert.equal(pull("p = box(60, 40, 24, at=(5, 0, 12))", { at: [35, 1, 1], normal: [1, 0, 0] }, 10), "p = box(70, 40, 24, at=(10, 0, 12))");
  assert.equal(pull("p = box(60, 40, 24)", { at: [-30, 1, 1], normal: [-1, 0, 0] }, 10), "p = box(70, 40, 24, at=(-5, 0, 0))");
  assert.equal(pull("p = box(60, 40, 24)", RIGHT, -20), "p = box(40, 40, 24, at=(-10, 0, 0))");
});

test("the top of a box on the ground is only its height, and its lower side goes down", () => {
  assert.equal(pull("p = box(60, 40, 24, z0=0)", { at: [1, 1, 24], normal: [0, 0, 1] }, 6), "p = box(60, 40, 30, z0=0)");
  assert.equal(pull("p = box(60, 40, 24, z0=0)", { at: [1, 1, 0], normal: [0, 0, -1] }, 6), "p = box(60, 40, 30, z0=-6)");
  const drawn = "p = extrude2d([(0, 0), (30, 0), (30, 20), (0, 20)], -10, 0)";
  assert.equal(pull(drawn, { at: [10, 9, 0], normal: [0, 0, 1] }, 6), drawn.replace("-10, 0)", "-10, 6)"));
  assert.equal(pull(drawn, { at: [10, 9, -10], normal: [0, 0, -1] }, 6), drawn.replace("-10, 0)", "-16, 0)"));
  assert.equal(pull(drawn, { at: [10, 9, -10], normal: [0, 0, -1] }, -10), null);
  assert.equal(pull("p = cyl(10, 24, z0=0)", { at: [1, 1, 24], normal: [0, 0, 1] }, 6), "p = cyl(10, 30, z0=0)");
});

test("holes, rounds, colours, a move and a turn of the part stay as they are", () => {
  const cases: [string, Spot, Vec3][] = [
    ["p = box(60, 40, 24) | cut(cyl(5, 30) | move(10, 0, 0))", RIGHT, [1, 0, 0]],
    ["p = box(60, 40, 24) | bevel(vertical, 6, segs=8)", RIGHT, [1, 0, 0]],
    ['p = box(60, 40, 24) | color(1, 0, 0) | color(1, 1, 1, faces="max_z")', RIGHT, [1, 0, 0]],
    ["p = box(60, 40, 24) | move(100, 0, 0)", { at: [130, 1, 1], normal: [1, 0, 0] }, [1, 0, 0]],
    ["p = box(60, 40, 24) | rot(0, 0, 90)", { at: [1, 30, 1], normal: [0, 1, 0] }, [0, 1, 0]],
    ["p = box(60, 40, 24) | rot(0, 0, 30)", { at: [30 * Math.cos(Math.PI / 6), 15, 1], normal: [Math.cos(Math.PI / 6), 0.5, 0] }, [Math.cos(Math.PI / 6), 0.5, 0]],
  ];
  for (const [script, spot, way] of cases) {
    const after = pull(script, spot, 8);
    assert.ok(after, script);
    const [old, now] = [corners(script), corners(after)];
    assert.equal(now.length, old.length, after);
    const far = Math.max(...old.map((at) => at.reduce((sum, value, k) => sum + value * way[k], 0)));
    const has = (all: Vec3[], at: Vec3) => all.some((one) => Math.hypot(...one.map((value, k) => value - at[k])) < 1e-2);
    for (const at of old) {
      const isOut = at.reduce((sum, value, k) => sum + value * way[k], 0) > far - 0.01;
      const moved = at.map((value, k) => value + 8 * way[k]) as Vec3;
      assert.ok(isOut ? has(now, moved) && !has(now, at) : has(now, at) || has(now, moved), `${after}: ${at}`);
    }
  }
});

/** The step for a side that no number takes out, and what the part is after it. */
for (const [name, script, spot, by, after] of [
  ["a drawing", "p = extrude2d([(0, 0), (30, 0), (30, 20), (0, 20)], 0, 10)", { at: [30, 10, 5], normal: [1, 0, 0] }, 8, "p = extrude2d([(0, 0), (30, 0), (30, 20), (0, 20)], 0, 10) | pull(right, 8, from=20)"],
  ["a part that a step made wider", "p = box(60, 40, 24) | scale(2, 1, 1)", { at: [60, 1, 1], normal: [1, 0, 0] }, 8, "p = box(60, 40, 24) | scale(2, 1, 1) | pull(right, 8, from=0)"],
  // The turn and the paint come after, so the words of the side are the ones that the shape had.
  ["a drawing that a turn follows", "p = extrude2d([(0, 0), (30, 0), (30, 20), (0, 20)], 0, 10) | color(1, 0, 0) | rot(0, 0, 90)", { at: [-10, 30, 5], normal: [0, 1, 0] }, 8, "p = extrude2d([(0, 0), (30, 0), (30, 20), (0, 20)], 0, 10) | pull(right, 8, from=20) | color(1, 0, 0) | rot(0, 0, 90)"],
  // The cut is between the hole, which ends at 22, and the side at 30.
  ["a drawing with a hole", "p = extrude2d([(-30, -20), (30, -20), (30, 20), (-30, 20)], 0, 10) | cut(cyl(4, 60) | move(18, 0, 0))", { at: [30, 10, 5], normal: [1, 0, 0] }, -5, "p = extrude2d([(-30, -20), (30, -20), (30, 20), (-30, 20)], 0, 10) | cut(cyl(4, 60) | move(18, 0, 0)) | pull(right, -5, from=26)"],
  // The hole hangs on the same width as the box, so its number would take it along. It ends at 20.
  ["a box whose holes go with its width", "w = 60\np = box(w, 40, 24) | cut(cyl(5, 60) | move(w / 4, 0, 0))", RIGHT, 4, "w = 60\np = box(w, 40, 24) | cut(cyl(5, 60) | move(w / 4, 0, 0)) | pull(right, 4, from=25)"],
] as const) {
  test(`no number takes the side of ${name} out, and a step of its own does`, () => {
    const now = pull(script, spot as unknown as Spot, by);
    assert.equal(now, after);
    const along = spot.normal.findIndex((value) => value !== 0);
    const [old, grown] = [range(script), range(after)];
    old[along][1] += by;
    assert.deepEqual(grown, old);
  });
}

test("the next pull of that side changes the number of the step, in both directions, and another side gets its own", () => {
  const drawn = "p = extrude2d([(0, 0), (30, 0), (30, 20), (0, 20)], 0, 10)";
  const [out, side] = [`${drawn} | pull(right, 8, from=20)`, { at: [38, 10, 5], normal: [1, 0, 0] } as Spot];
  assert.equal(pull(out, side, 4), `${drawn} | pull(right, 12, from=20)`);
  assert.equal(pull(out, side, -10), `${drawn} | pull(right, -2, from=20)`);
  assert.equal(pull(`${drawn} | pull(right, -2, from=20)`, { at: [28, 10, 5], normal: [1, 0, 0] }, 1), `${drawn} | pull(right, -1, from=20)`);
  const both = pull(out, { at: [10, 0, 5], normal: [0, -1, 0] }, 3)!;
  assert.equal(both, `${out} | pull(front, 3, from=10)`);
  assert.deepEqual(range(both), [[0, 38], [-3, 20], [0, 10]]);
});

test("a round edge keeps its width when a step takes the side out, and comes as far in as the straight part goes", () => {
  const round = "p = extrude2d([(-30, -20), (30, -20), (30, 20), (-30, 20)], -12, 12) | bevel(all, 3, segs=4)";
  const now = pull(round, RIGHT, 10)!;
  assert.equal(now, `${round} | pull(right, 10, from=0)`);
  // A stretch of 10 mm of the section, whose four corners lost the rest of a square around a quarter of a circle with 4 segments.
  const lost = 4 * 9 * (1 - (4 / 2) * Math.sin(Math.PI / 8));
  assert.ok(Math.abs(volume(now) - volume(round) - 10 * (40 * 24 - lost)) < 0.1, `${volume(now) - volume(round)}`);
  const stopped = furthest(round, RIGHT, -80)!;
  assert.ok(stopped.by < -53.5 && stopped.by > -54, `${stopped.by}`);
});

test("a side that is round, leans, or is no end of the part cannot be pulled", () => {
  assert.equal(pull("p = sphere(20)", { at: [20, 0, 0], normal: [1, 0, 0] }, 5), null);
  const wedge = "p = extrude2d([(0, 0), (30, 0), (20, 20), (0, 20)], 0, 10)";
  assert.equal(pull(wedge, { at: [25, 10, 5], normal: [2 / Math.sqrt(5), 1 / Math.sqrt(5), 0] }, 5), null);
  // The wall of a hole would take the whole half of the part along.
  const holed = "p = extrude2d([(-30, -20), (30, -20), (30, 20), (-30, 20)], 0, 10) | cut(box(10, 10, 60))";
  assert.equal(pull(holed, { at: [-5, 1, 5], normal: [1, 0, 0] }, 5), null);
  // Past the other side.
  assert.equal(pull("p = box(60, 40, 24)", RIGHT, -60), null);
  assert.equal(pull("p = box(60, 40, 24)", RIGHT, -80), null);
  // The hole would come out through the side.
  assert.equal(pull("p = box(60, 40, 24) | cut(cyl(5, 30) | move(20, 0, 0))", RIGHT, -8), null);
});

test("a length that several parts share changes for all of them, and only this one is put back", () => {
  const script = "w = 60\np = box(w, 40, 24)\nq = box(w, 10, 5, at=(0, 50, 0))\n";
  assert.equal(pull(script, RIGHT, 10), "w = 70\np = box(w, 40, 24, at=(5, 0, 0))\nq = box(w, 10, 5, at=(0, 50, 0))\n");
  assert.deepEqual(range("p = box(70, 40, 24, at=(5, 0, 0))")[0], [-30, 40]);
});

test("a hand that goes on past the last place leaves the side there", () => {
  // The hole ends at 25, so the side can come in from 30 by nearly 5.
  const stopped = furthest("p = box(60, 40, 24) | cut(cyl(5, 30) | move(20, 0, 0))", RIGHT, -40)!;
  assert.ok(stopped.by < -4.8 && stopped.by > -5, String(stopped.by));
  assert.equal(range(stopped.script)[0][1], Number((30 + stopped.by).toFixed(3)));
  assert.equal(furthest("p = box(60, 40, 24)", RIGHT, 10)!.by, 10);
});

/** Where a flat face goes around more than one hole, the engine leaves points on it that are no corners. */
const hole = (x: number, y: number) => `cut(cyl(1.6, 60) | move(${x}, ${y}, 0))`;
for (const [name, holes] of [
  ["two holes", [hole(-20, 0), hole(-10, 0)]],
  ["a plate full of holes", [-24, -12, 0, 12].flatMap((x) => [-12, 0, 12].map((y) => hole(x, y)))],
  ["two holes and a round edge", [hole(-20, 0), hole(-10, 6), "bevel(top, 2, segs=4)"]],
] as const) {
  test(`a side goes out on a part with ${name}, and the holes stay`, () => {
    const part = (width: number, at = "") => `units("mm")\np = box(${width}, 40, 24, z0=0${at}) | ${holes.join(" | ")}\n`;
    const now = pull(part(60), RIGHT, 7);
    assert.equal(now, part(67, ", at=(3.5, 0, 0)"));
    // 7 mm more of a box without holes. The round edge takes less than 4 square millimetres on each side of it.
    const more = volume(now!) - volume(part(60));
    assert.ok(more > 7 * (40 * 24 - 8) && more < 7 * 40 * 24 + 0.5, `${more}`);
  });
}
