/** One copy of a set by hand: what the script says, what the engine makes of it, and what the page shows. The places are worked out by hand. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { apart, gather } from "../../src/engine/chosen.ts";
import { Session } from "../../src/engine/session.ts";
import type { Vec3 } from "../../src/engine/types.ts";
import type { Change } from "../../src/language/change.ts";
import { carry, remove } from "../../src/language/parts.ts";

const session = new Session((await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never);

function run(script: string) {
  const result = session.run(script);
  assert.ok(result.ok, `${"message" in result ? result.message : ""}\n${script}`);
  return result;
}

/** Each copy by its number: where it is, and what a step of 1 along its own X and Z does. */
function fence(script: string): Record<number, number[]> {
  const { parts } = run(script);
  const set = parts.find(({ name }) => name === "fence copies")!;
  const tidy = (value: number) => Math.round(value * 1e3) / 1e3 + 0;
  return Object.fromEntries(set.matrices.map((m, i) => [set.numbers?.[i] ?? i, [m[12], m[13], m[14], m[0], m[1], m[2], m[10]].map(tidy)]));
}

const ROW = `_post = box(1, 1, 1)\nfence = inst(_post, at=[(3*i, 0, 0) for i in range(5)], name="fence")\n`;
const still = (x: number) => [x, 0, 0, 1, 0, 0, 1];

/** What a hand does to one copy, as the page asks for it: with where the scene has it. */
function hand(script: string, number: number | number[], change: Change): string {
  const numbers = [number].flat();
  const places = fence(script);
  const text = carry(script, numbers.map((one) => `fence_${one}`), change, (part) => places[Number(part.slice(6))].slice(0, 3) as Vec3);
  assert.ok(text !== null);
  return text;
}
const takeOut = (script: string, ...numbers: number[]) => {
  const places = fence(script);
  return remove(script, gather(run(script).parts, numbers.map((one) => `fence_${one}`)), (part) => places[Number(part.slice(6))].slice(0, 3) as Vec3);
};

test("one copy moves, and ten moves are one short step", () => {
  let script = hand(ROW, 2, { kind: "move", by: [1, 0, 0] });
  assert.ok(script.includes(`name="fence") | change(2, move=(1, 0, 0), was=(6, 0, 0))\n`), script);
  for (let k = 0; k < 9; k++) script = hand(script, 2, { kind: "move", by: [0, 0.5, 0] });
  assert.equal(script.match(/\|/g)!.length, 1);
  assert.deepEqual(fence(script), { 0: still(0), 1: still(3), 2: [7, 4.5, 0, 1, 0, 0, 1], 3: still(9), 4: still(12) });
  // Back where it was, the script is the one of before.
  assert.equal(hand(script, 2, { kind: "move", by: [-1, -4.5, 0] }), ROW);
});

test("one copy turns and grows around the point that the hand has", () => {
  // Around its own foot nothing has to move.
  const turned = hand(ROW, 1, { kind: "rotate", axis: 2, degrees: 90, around: [3, 0, 0] });
  assert.ok(turned.includes("| change(1, rot=(0, 0, 90), was=(3, 0, 0))"), turned);
  assert.deepEqual(fence(turned)[1], [3, 0, 0, 0, 1, 0, 1]);
  // Around a point one to the right, a quarter turn brings the foot under that point.
  assert.deepEqual(fence(hand(ROW, 1, { kind: "rotate", axis: 2, degrees: 90, around: [4, 0, 0] }))[1], [4, -1, 0, 0, 1, 0, 1]);
  const grown = hand(turned, 1, { kind: "scale", by: [2, 2, 2], around: [3, 0, 1] });
  assert.deepEqual(fence(grown)[1], [3, 0, -1, 0, 2, 0, 2]);
  // A quarter turn around Z brings its X to Y: only what is long along Y in the scene is its own X.
  assert.deepEqual(fence(hand(turned, 1, { kind: "scale", by: [1, 3, 1], around: [3, 0, 0] }))[1], [3, 0, 0, 0, 3, 0, 1]);
  // Two turns around different sides are still one step. Its X goes to Y and from there up, and its Z goes to -Y.
  const twice = hand(hand(ROW, 1, { kind: "rotate", axis: 2, degrees: 90, around: [3, 0, 0] }), 1, { kind: "rotate", axis: 0, degrees: 90, around: [3, 0, 0] });
  assert.equal(twice.match(/\|/g)!.length, 1);
  assert.deepEqual(fence(twice)[1], [3, 0, 0, 0, 0, 1, 0]);
});

test("one copy goes, also after a hand moved it, and the last one takes the line along", () => {
  const script = takeOut(ROW, 3);
  assert.ok(script.includes("| without(3, was=(9, 0, 0))"), script);
  assert.deepEqual(Object.keys(fence(script)), ["0", "1", "2", "4"]);
  // The numbers of the others stay, so the next hand finds the right one.
  assert.deepEqual(fence(hand(script, 4, { kind: "move", by: [0, 1, 0] }))[4], [12, 1, 0, 1, 0, 0, 1]);
  const moved = hand(ROW, 3, { kind: "move", by: [0, 7, 0] });
  assert.equal(takeOut(moved, 3), script);
  assert.equal(takeOut(ROW, 0, 1, 2, 3, 4).trim(), "_post = box(1, 1, 1)");
});

test("two copies go together, and each has a step", () => {
  const script = hand(ROW, [1, 3], { kind: "move", by: [0, 2, 0] });
  assert.deepEqual([fence(script)[1], fence(script)[2], fence(script)[3]], [[3, 2, 0, 1, 0, 0, 1], still(6), [9, 2, 0, 1, 0, 0, 1]]);
});

test("a move of the whole set in between stays, and the next hand on the copy comes after it", () => {
  const all = carry(hand(ROW, 2, { kind: "move", by: [0, 1, 0] }), ["fence copies"], { kind: "move", by: [100, 0, 0] })!;
  const script = hand(all, 2, { kind: "move", by: [0, 1, 0] });
  assert.deepEqual(fence(script)[2], [106, 2, 0, 1, 0, 0, 1]);
  assert.deepEqual(fence(script)[1], [103, 0, 0, 1, 0, 0, 1]);
});

test("after the script changed, a hand never writes in the step of another copy", () => {
  // One more in front: the step for number 2 is about the copy that is number 3 now.
  const later = hand(ROW, 2, { kind: "move", by: [0, 5, 0] }).replace("3*i, 0, 0", "3*i - 3, 0, 0").replace("range(5)", "range(6)");
  assert.deepEqual([fence(later)[2], fence(later)[3]], [still(3), [6, 5, 0, 1, 0, 0, 1]]);
  assert.equal(run(later).warnings.length, 1);
  const other = hand(later, 2, { kind: "move", by: [0, 0, 1] });
  assert.deepEqual([fence(other)[2], fence(other)[3]], [[3, 0, 1, 1, 0, 0, 1], [6, 5, 0, 1, 0, 0, 1]]);
  // A hand on the copy itself writes its new number, and nothing is left to warn about.
  const same = hand(later, 3, { kind: "move", by: [0, 1, 0] });
  assert.deepEqual([fence(same)[2], fence(same)[3]], [still(3), [6, 6, 0, 1, 0, 0, 1]]);
  assert.deepEqual(run(same).warnings, []);
});

test("a copy that somebody wrote a formula for keeps it", () => {
  const script = ROW.replace(`name="fence")`, `name="fence") | change(2, move=(0, 2 + 1, 0))`);
  const moved = hand(script, 2, { kind: "move", by: [1, 0, 0] });
  assert.ok(moved.includes("2 + 1"), moved);
  assert.deepEqual(fence(moved)[2], [7, 3, 0, 1, 0, 0, 1]);
});

test("a chosen copy is a part of its own on the page, and everything that moves still finds its copy", () => {
  const scene = run(`t = animate(0, 6, 2)\n_post = box(1, 1, 1)\nfence = inst(_post, at=[(3*i, t, 0) for i in range(5)], name="fence") | without(1)\n`);
  const shown = apart(scene, ["fence_3"]);
  const [copy, set] = ["fence_3", "fence copies"].map((name) => shown.parts.find((part) => part.name === name)!);
  assert.deepEqual([copy.matrices.length, copy.matrices[0][12], copy.copyOf], [1, 9, "fence copies"]);
  assert.deepEqual([set.numbers, set.matrices.map((m) => m[12]), set.apart], [[0, 2, 4], [0, 6, 12], 1]);
  assert.equal(copy.triangles + set.triangles, scene.parts.find(({ name }) => name === "fence copies")!.triangles);
  // Every node that moves goes to the place that it had.
  const x = (from: typeof shown, { part, copy }: { part: string; copy: number }) => from.parts.find(({ name }) => name === part)!.matrices[copy][12];
  assert.deepEqual(shown.moving!.places.map((place) => x(shown, place)), scene.moving!.places.map((place) => x(scene, place)));
  // Nobody chose a copy, or it is gone: the scene as it is.
  assert.equal(apart(scene, ["fence copies"]), scene);
  assert.equal(apart(scene, ["fence_1"]), scene);
  assert.deepEqual(apart(scene, ["fence_0", "fence_2", "fence_3", "fence_4"]).parts.map(({ name }) => name), ["fence_0", "fence_2", "fence_3", "fence_4"]);
});
