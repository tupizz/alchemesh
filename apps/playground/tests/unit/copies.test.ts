/** A whole set of `inst()` changes by hand like a part. Each script here runs on the engine, and the places are worked out by hand. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { Session } from "../../src/engine/session.ts";
import { sizeFor } from "../../src/language/copies.ts";
import { carry, copy, remove, rename } from "../../src/language/parts.ts";

const session = new Session((await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never);

/** Where each part is, and each copy of a set, with its size along X. */
function scene(script: string): Record<string, number[][]> {
  const result = session.run(script);
  assert.ok(result.ok, `${"message" in result ? result.message : ""}\n${script}`);
  const tidy = (value: number) => Math.round(value * 1e4) / 1e4 + 0;
  return Object.fromEntries(result.parts.map(({ name, matrices }) => [name, matrices.map((m) => [m[12], m[13], m[14], Math.hypot(m[0], m[1], m[2])].map(tidy))]));
}

const POST = "_post = box(1, 1, 1)\n";
const ROW = "at=[(3, 0, 0), (6, 0, 0), (9, 0, 0)]";
/** Every way to write one set, and the name that the list of the parts shows. */
const WAYS: [string, string][] = [
  [`inst(_post, ${ROW})`, "post copies"],
  [`posts = inst(_post, ${ROW}, name="fence")`, "fence copies"],
  [`n = inst(part=_post, ${ROW})  # three`, "post copies"],
  [`instance(_post | color(1, 0, 0), ${ROW})`, "inst copies"],
  [`fence = inst(_post, ${ROW},\n  name="fence")\n  | move(0, 0, 0)  # here`, "fence copies"],
];

for (const [line, set] of WAYS)
  test(`the whole set moves, turns, grows and goes: ${line.split("\n")[0]}`, () => {
    const script = `${POST}${line}\nother = box(1, 1, 1)\n`;
    const moved = carry(script, [set], { kind: "move", by: [2, 0, 1] })!;
    assert.deepEqual(scene(moved)[set], [[5, 0, 1, 1], [8, 0, 1, 1], [11, 0, 1, 1]]);
    // A second hand on it changes the same step.
    assert.equal(carry(moved, [set], { kind: "move", by: [1, 0, 0] })!.split("|").length, moved.split("|").length);
    const turned = carry(script, [set], { kind: "rotate", axis: 2, degrees: 90, around: [6, 0, 0] })!;
    assert.deepEqual(scene(turned)[set], [[6, -3, 0, 1], [6, 0, 0, 1], [6, 3, 0, 1]]);
    const grown = carry(script, [set], { kind: "scale", by: [2, 2, 2], around: [6, 0, 0] })!;
    assert.deepEqual(scene(grown)[set], [[0, 0, 0, 2], [6, 0, 0, 2], [12, 0, 0, 2]]);
    assert.deepEqual(Object.keys(scene(remove(script, [set]))), ["other"]);
  });

test("a set without a line of its own stays as it is", () => {
  for (const line of [`rows = [inst(_post, at=[(3, y, 0), (6, y, 0)], name="row_" + y) for y in range(2)]`, `def row(part) = inst(part, ${ROW}, name="row_0")\nrow(_post)`])
    assert.equal(carry(POST + line, ["row_0 copies"], { kind: "move", by: [1, 0, 0] }), null, line);
});

test("a part and the copies of it go together once", () => {
  const script = `post = box(1, 1, 1)\ninst(post, ${ROW}, name="fence")\n`;
  const moved = scene(carry(script, ["post", "fence copies"], { kind: "move", by: [0, 5, 0] })!);
  assert.deepEqual(moved["fence copies"], [[3, 5, 0, 1], [6, 5, 0, 1], [9, 5, 0, 1]]);
  assert.deepEqual(remove(script, ["post", "fence copies"]).trim(), "");
});

test("a line that counts the copies still works when they are gone", () => {
  const script = `${POST}fence = inst(_post, ${ROW}, name="fence")\nboard = box(1 + fence, 1, 1)\n`;
  assert.deepEqual(Object.keys(scene(remove(script, ["fence copies"]))), ["board"]);
});

test("another set has the same copies under a name of its own", () => {
  for (const [line, set] of WAYS) {
    const { script, names } = copy(`${POST}${line}\n`, [set]);
    const made = scene(script);
    assert.equal(names.length, 1, line);
    assert.deepEqual(Object.keys(made).toSorted(), [set, names[0]].toSorted(), script);
    assert.deepEqual(made[names[0]], made[set]);
    assert.deepEqual(scene(carry(script, names, { kind: "move", by: [0, 4, 0] })!)[set], made[set]);
  }
});

test("a set gets another name", () => {
  for (const [line, set] of WAYS) {
    const script = rename(`${POST}${line}\n`, set, "Garden fence");
    assert.deepEqual(Object.keys(scene(script)), ["Garden_fence copies"], script);
  }
});

test("a hand gives a set only sizes that the script can have", () => {
  const sized = (rot: string, by: [number, number, number]) => {
    const script = `${POST}inst(_post, ${ROW}, rot=${rot}, name="fence")\n`;
    const result = session.run(script);
    assert.ok(result.ok);
    const size = sizeFor(result.parts[0].matrices, by);
    assert.ok(session.run(carry(script, ["fence copies"], { kind: "scale", by: size, around: [6, 0, 0] })!).ok, `${rot} ${size}`);
    return size;
  };
  assert.deepEqual(sized("(0, 0, 0)", [2, 1, 1]), [2, 1, 1]);
  assert.deepEqual(sized("(0, 0, 90)", [1, 2, 1]), [1, 2, 1]);
  // One of the three leans.
  assert.deepEqual(sized("[(0, 0, 0), (0, 0, 30), (0, 0, 0)]", [1, 1, 3]), [1, 1, 3]);
  assert.deepEqual(sized("[(0, 0, 0), (0, 0, 30), (0, 0, 0)]", [3, 1, 1]), [3, 3, 3]);
  assert.deepEqual(sized("(0, 0, 0)", [-2, -2, -2]), [2, 2, 2]);
});
