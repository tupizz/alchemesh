/** Which script stays on the page when an answer does not reach its end. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_SCRIPT } from "../../src/demo/scenes.ts";
import { Built } from "../../src/studio/built.ts";

const WALLS = "walls = box(8, 6, 3)\n";
const HOUSE = `${WALLS}roof = cone(6, 0, 2)\n`;
const TALLER = HOUSE.replace("6, 3)", "6, 4)");
const BROKEN = "walls = nothing(1)\n";

/** An answer to a message about `before`. */
const answer = (before: string, kind: "script" | "edit" = "script") => {
  const built = new Built(before);
  built.begins(kind);
  return built;
};

test("the last script that ran takes the place of one with an error", () => {
  const built = answer(FIRST_SCRIPT);
  for (const script of [HOUSE, TALLER]) built.ran(script);
  built.failed(BROKEN);
  assert.equal(built.insteadOf(BROKEN), TALLER);
  assert.equal(built.stays(TALLER), "version");
});

test("a script that runs, or that nobody knows about yet, stays", () => {
  const built = answer(HOUSE);
  built.ran(TALLER);
  assert.equal(built.insteadOf(TALLER), null);
  const waits = 'chair = load("chair.glb")\n';
  assert.equal(built.insteadOf(waits), null);
  // And the page claims nothing about it.
  assert.equal(built.stays(waits), null);
});

test("the finished lines of a first scene stay in place of the start lamp, unless they do not run", () => {
  const built = answer(FIRST_SCRIPT);
  assert.equal(built.keepsLines(false), true);
  built.leaves(WALLS);
  assert.equal(built.insteadOf(WALLS), null);
  assert.equal(built.stays(WALLS), "lines");
  built.failed(WALLS);
  assert.equal(built.insteadOf(WALLS), FIRST_SCRIPT);
  assert.equal(built.stays(FIRST_SCRIPT), "before");
});

test("a lamp that someone only played with is still the start lamp, and so is an empty page", () => {
  const moved = FIRST_SCRIPT.replace("emissive=(1, 0.8, 0.5))", "emissive=(1, 0.8, 0.5))\n  | move(0, 0, 12)");
  assert.notEqual(moved, FIRST_SCRIPT);
  for (const before of [FIRST_SCRIPT.replace("tall = 330", "tall = 410"), moved, "", "# nothing yet\n"]) assert.equal(answer(before).keepsLines(false), true, JSON.stringify(before.slice(0, 40)));
});

test("finished lines never take the place of a scene that was there, or half of an edit of one", () => {
  for (const before of [HOUSE, `${FIRST_SCRIPT}desk = box(900, 500, 20)\n`]) assert.equal(answer(before).keepsLines(false), false);
  assert.equal(answer(FIRST_SCRIPT, "edit").keepsLines(false), false);
  const built = answer(FIRST_SCRIPT);
  built.ran(HOUSE);
  assert.equal(built.keepsLines(false), false);
});

test("who stops an answer has seen its finished lines and keeps them, also in place of a scene that was there", () => {
  assert.equal(answer(HOUSE).keepsLines(true), true);
  const built = answer(FIRST_SCRIPT);
  built.ran(HOUSE);
  assert.equal(built.keepsLines(true), true);
  assert.equal(answer(HOUSE, "edit").keepsLines(true), false);
  built.isShared = true;
  assert.equal(built.keepsLines(true), false);
});

test("a script with an error that the person left stays as they left it", () => {
  const built = answer(BROKEN, "edit");
  // The text to replace was not there, so what they had ran again.
  built.failed(BROKEN);
  assert.equal(built.insteadOf(BROKEN), null);
  const worse = `${BROKEN}roof = nothing(2)\n`;
  built.failed(worse);
  assert.equal(built.insteadOf(worse), BROKEN);
});

test("nothing takes away what a friend wrote in the meantime", () => {
  const built = answer(HOUSE);
  built.isShared = true;
  built.failed(BROKEN);
  assert.equal(built.insteadOf(BROKEN), null);
  assert.equal(built.stays(HOUSE), null);
  const first = answer("");
  first.isShared = true;
  assert.equal(first.keepsLines(false), false);
});

test("an answer that wrote nothing says nothing about the scene", () => {
  assert.equal(new Built(HOUSE).stays(HOUSE), null);
});
