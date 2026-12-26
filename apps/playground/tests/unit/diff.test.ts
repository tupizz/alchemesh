import assert from "node:assert/strict";
import { test } from "node:test";
import { diff, differences, type Row, shorten } from "../../src/language/diff.ts";

const text = (rows: Row[], without: Row["kind"]) => rows.filter(({ kind }) => kind !== without).map(({ text }) => text).join("\n");

test("the lines without the new ones are the old text, and without the old ones the new text", () => {
  let state = 7;
  const roll = (below: number) => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % below;
  for (let i = 0; i < 300; i++) {
    const some = () => Array.from({ length: roll(12) }, () => "abcd"[roll(4)]).join("\n");
    const [before, after] = [some(), some()];
    const rows = diff(before, after);
    assert.equal(text(rows, "added"), before);
    assert.equal(text(rows, "removed"), after);
  }
});

test("a line that stays is not shown as removed and added again", () => {
  assert.deepEqual(
    diff("base\npost\nseat", "base\nleg\npost\nseat").map(({ kind }) => kind),
    ["same", "added", "same", "same"],
  );
});

test("long stretches without a change become one gap", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`);
  const rows = shorten(diff(lines.join("\n"), lines.with(20, "new").join("\n")));
  assert.deepEqual(rows.map((row) => (row === null ? "..." : row.text)), ["...", "line 18", "line 19", "line 20", "new", "line 21", "line 22", "..."]);
});

test("two long scripts with nothing in common are compared at once", () => {
  const long = (name: string) => Array.from({ length: 3000 }, (_, i) => `${name}_${i}`).join("\n");
  const start = performance.now();
  assert.equal(diff(long("a"), long("b")).length, 6000);
  assert.ok(performance.now() - start < 500);
});

test("a change is made of small pieces, and leaves out the lines that stay", () => {
  const apply = (text: string, before: string, after: string) => differences(before, after).toReversed().reduce((all, { from, to, insert }) => all.slice(0, from) + insert + all.slice(to), text);
  const touches = (before: string, after: string, part: string) => {
    const [from, to] = [before.indexOf(part), before.indexOf(part) + part.length];
    return differences(before, after).some((piece) => piece.from < to && piece.to > from);
  };
  const scene = "leg = cyl(5, 57)\ntop = box(9, 9, 1)\nfoot = cyl(7, 2)\n";
  const moved = "leg = cyl(5, 57) | move(1, 0, 0)\ntop = box(9, 9, 1)\nfoot = cyl(7, 2) | move(1, 0, 0)\n";
  const copied = "leg = cyl(5, 57)\nleg_2 = cyl(5, 57)\ntop = box(9, 9, 1)\nfoot = cyl(7, 2)\nfoot_2 = cyl(7, 2)\n";
  for (const [before, after] of [[scene, moved], [moved, scene], [scene, copied], [copied, scene]]) assert.equal(touches(before, after, "top = box(9, 9, 1)"), false);
  // Two lines that change one after the other are two pieces.
  assert.equal(differences("a = box(1)\nb = box(2)\n", "a = box(1) | move(1)\nb = box(2) | move(1)\n").length, 2);
  assert.deepEqual(differences(scene, scene), []);

  const lines = ["a = 1", "b = 2", "", "c = 3  # é 😀", "d = 4", "b = 2"];
  let seed = 7;
  const roll = (sides: number) => (seed = (seed * 48271) % 2147483647) % sides;
  const text = () => Array.from({ length: roll(8) }, () => lines[roll(lines.length)]).join("\n");
  for (let i = 0; i < 3000; i++) {
    const [before, after] = [text(), text()];
    assert.equal(apply(before, before, after), after, JSON.stringify([before, after]));
  }
});

test("a text in which nothing stays is one piece", () => {
  assert.equal(differences("a = 1\nb = 2", "x + 3\ny + 4").length, 1);
});
