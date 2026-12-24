import assert from "node:assert/strict";
import { test } from "node:test";
import { diff, type Row, shorten } from "../../src/language/diff.ts";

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
