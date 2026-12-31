/** Warnings of the real engine, as a person who only dropped a file reads them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";
import { plain } from "../../src/studio/plain.ts";

const engine = await loadAlchemesh();
const CORNERS = "v 0 0 0\nv 2 0 0\nv 2 2 0\nv 0 2 0\nv 0 0 2\nv 2 0 2\nv 2 2 2\nv 0 2 2\n";
const FOUR_SIDES = "f 1 4 3 2\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n";
const TETRA = "v 0 0 0\nv 20 0 0\nv 0 60 0\nv 0 0 20\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n";

const warningsOf = (script: string, file = "", name = "crate.obj"): string[] => {
  const session = new Session(engine as never);
  session.give(name, new TextEncoder().encode(file));
  const result = session.run(script);
  assert.ok(result.ok, "message" in result ? result.message : "");
  assert.notEqual(result.warnings.length, 0, "the engine has nothing to say about it any more");
  return result.warnings;
};

for (const [what, script, file, words] of [
  ["a box without its lid", 'crate = load("crate.obj")', CORNERS + FOUR_SIDES, "crate has open edges, so it may not print in 3D"],
  ["a box with its lid inside out", 'crate = load("crate.obj")', `${CORNERS}${FOUR_SIDES}f 8 7 6 5\n`, "crate is not a clean solid, so it may not print in 3D"],
  ["a part that a cut took away", "peg = box(1, 1, 1) | cut(box(3, 3, 3))", "", "Nothing is left of peg"],
  ["two blocks that lie in each other", "wall = merge(box(2, 2, 2), box(2, 2, 2, at=(1, 0, 0)))", "", "wall passes through itself, so it may not print in 3D"],
  ["a file from a program that writes Y up", 'crate = load("crate.obj")', `# Blender 5.2.1 LTS\n${TETRA}`, "A model may lie on its side. Turn on “Y up” for it"],
  ["a tree changed by hand whose place is gone", "_leg = box(1, 1, 1)\nlegs = inst(_leg, at=[(0, 0, 0), (5, 0, 0)]) | change(1, move=(0, 1, 0), was=(3, 0, 0))", "", "Copy 1 is not in its old place any more, so its change by hand does nothing"],
] as const)
  test(`${what} is told in words that need no code`, () => {
    assert.deepEqual(warningsOf(script, file).flatMap(plain), [words]);
  });

test("what a file has and the scene does not is told, beside what else there is to say", () => {
  const drawing = '<svg><rect width="9" height="9"/><text>Hello</text><image href="a.png"/></svg>';
  assert.deepEqual(warningsOf('sign = load("sign.svg")', drawing, "sign.svg").flatMap(plain), ["Left out of the SVG: texts, images"]);
  const plan = `0\nSECTION\n2\nENTITIES\n${[0, 1].map((i) => `0\nCIRCLE\n8\nWalls\n60\n${i}\n10\n${9 * i}\n40\n3\n`).join("")}0\nREGION\n0\nENDSEC\n0\nEOF\n`;
  assert.deepEqual(warningsOf('walls = load("walls.dxf")', plan, "walls.dxf").flatMap(plain), ["Hidden in the DXF, and here all the same: hidden shapes on layer \"Walls\"", "Left out of the DXF: REGION"]);
  const model = `# Blender 5.2.1 LTS\n${TETRA}l 1 2\n`;
  assert.deepEqual(warningsOf('crate = load("crate.obj")', model).flatMap(plain), ["A model may lie on its side. Turn on “Y up” for it", "Left out of the OBJ: lines and points"]);
});

test("what only matters to whoever writes the script stays with the script", () => {
  assert.deepEqual(warningsOf("a = box(1, 1, 1) | bevel(all, 5)").flatMap(plain), []);
  assert.deepEqual(warningsOf('a = box(1, 1, 1) | mat("glass", alpha=4)').flatMap(plain), []);
  // The copy has its change, and only the number in the script is an old one.
  assert.deepEqual(warningsOf("_leg = box(1, 1, 1)\nlegs = inst(_leg, at=[(0, 0, 0), (3, 0, 0)]) | change(0, move=(0, 1, 0), was=(3, 0, 0))").flatMap(plain), []);
});
