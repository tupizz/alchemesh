import assert from "node:assert/strict";
import { test } from "node:test";
import { nameFrom } from "../../src/projects/open-project.ts";

test("a project gets its name from the first line of a message, in whole words", () => {
  assert.equal(nameFrom("  A bar stool \nwith three legs"), "A bar stool");
  assert.equal(nameFrom("A garden chair with slats, and a cushion for the winter"), "A garden chair with slats, and a cushion");
  assert.equal(nameFrom("x".repeat(90)), "x".repeat(40));
  assert.equal(nameFrom("   "), "");
});
