import assert from "node:assert/strict";
import { test } from "node:test";
import { replaceOnce } from "../../src/language/replace.ts";

test("the text is replaced where it is, and the rest stays as it was", () => {
  assert.deepEqual(replaceOnce("a = 1 # one\nb = 2\n", "b = 2", "b = 3"), { script: "a = 1 # one\nb = 3\n" });
});

test("text that is missing is refused", () => {
  const result = replaceOnce("a = 1", "b = 2", "b = 3");
  assert.match("error" in result ? result.error : "", /not in the script/);
});

test("text that appears twice is refused, and the count helps to make it longer", () => {
  const result = replaceOnce("a = 1\na = 1", "a = 1", "a = 2");
  assert.match("error" in result ? result.error : "", /2 times/);
});

test("dollar signs in the new text are kept", () => {
  assert.deepEqual(replaceOnce("# x", "x", "$& $1"), { script: "# $& $1" });
});
