import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOf, runnablePrefix, statements } from "../../src/language/statements.ts";

const names = (script: string) => statements(script).map((statement) => statement.name);

test("a script is split into statements, and each one knows the name it assigns", () => {
  assert.deepEqual(names('units("mm")\nbase = box(1, 2, 3)\n\npost = cyl(1, 9)\n'), [null, "base", "post"]);
});

test("operations on the following lines belong to the statement above", () => {
  const script = "a = box(1, 1, 1)\n  # rounder\n  | bevel(all, 0.1)\n  | move(1, 0, 0)\nb = a";
  const [a, b] = statements(script);
  assert.equal(script.slice(a.from, a.to), "a = box(1, 1, 1)\n  # rounder\n  | bevel(all, 0.1)\n  | move(1, 0, 0)");
  assert.equal(script.slice(b.from, b.to), "b = a");
});

test("brackets and quotes inside comments and strings do not count", () => {
  assert.deepEqual(names('a = text3d(")(", height=1) # (\nb = box(1, 1, 1)'), ["a", "b"]);
  assert.deepEqual(names("# it's here\na = box(1, 1, 1)"), ["a"]);
});

test("the code of a line has no comment, and a colour is not one", () => {
  assert.equal(codeOf('  a = box(1, 1, 1) | color("#f00")  # red'), 'a = box(1, 1, 1) | color("#f00")');
  assert.equal(codeOf("# only words"), "");
});

test("a semicolon ends a statement, and a comparison is not an assignment", () => {
  assert.deepEqual(names("a = 1; b = 2\nassert a == b"), ["a", "b", null]);
});

test("a macro has the name it defines", () => {
  assert.deepEqual(names("def leg(x, y=2) = cyl(1, 9, at=(x, y, 0))\na = leg(1)"), ["leg", "a"]);
});

for (const [why, text, runnable] of [
  ["a line without its end", "a = box(1, 1, 1)\nb = cy", "a = box(1, 1, 1)\n"],
  ["an open bracket", "a = box(1, 1, 1)\nb = extrude2d([(0, 0),\n  (1, 0),\n", "a = box(1, 1, 1)\n"],
  ["an open string", 'a = box(1, 1, 1)\nb = text3d("AB\n', "a = box(1, 1, 1)\n"],
  ["a finished line", "a = box(1, 1, 1)\n", "a = box(1, 1, 1)\n"],
  ["nothing finished", "a = box(1", ""],
] as const) {
  test(`the runnable part of a script that stops at ${why}`, () => {
    assert.equal(runnablePrefix(text), runnable);
  });
}
