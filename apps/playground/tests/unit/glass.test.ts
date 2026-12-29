/** How much glass bends the light comes from the script when the script says it, and from the file of the part when only that knows. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { withIor } from "../../src/engine/glass.ts";

const session = (await loadAlchemesh()).createSession();
const GLASS = "transmission=1, roughness=0";

/** The index of each glass of a part, and how often its file was made. */
function read(script: string, name = "ball"): { indexes: number[]; files: number } {
  const node = session.run(script, { strict: false }).nodes.find((one: { name: string }) => one.name === name)!;
  let files = 0;
  const materials = withIor(session.mesh(node.mesh).materials, script, () => {
    files++;
    return session.exportBytes("glb", { part: name });
  });
  return { indexes: materials.flatMap(({ ior }) => (ior === undefined ? [] : [Number(ior.toFixed(3))])), files };
}

for (const [what, script, indexes] of [
  ["a number", `ball = box(4, 4, 4) | mat("glass", ${GLASS}, ior=1.337)`, [1.337]],
  ["no number", `ball = box(4, 4, 4) | mat("glass", ${GLASS})`, [1.5]],
  ["a part made from another", `_a = box(4, 4, 4) | mat('glass', ${GLASS}, ior=1.337)\nball = _a | move(9, 0, 0)`, [1.337]],
  ["two kinds of glass", `ball = box(4, 4, 4) | mat("glass", ${GLASS}, ior=1.3) | mat("top", ${GLASS}, ior=1.6, faces="top")`, [1.3, 1.6]],
  ["a comment between", `ball = box(4, 4, 4) | mat("glass", # as water\n ${GLASS}, ior=1.33)`, [1.33]],
] as const)
  test(`the script says it: ${what}`, () => assert.deepEqual(read(script), { indexes, files: 0 }));

for (const [what, script, indexes] of [
  ["a variable", `n = 1.3\nball = box(4, 4, 4) | mat("glass", ${GLASS}, ior=n + 0.037)`, [1.337]],
  ["a macro", `def clear(x, i=1.337) = x | mat("glass", ${GLASS}, ior=i)\nball = clear(box(4, 4, 4))`, [1.337]],
  ["the same name for another glass", `post = box(1, 1, 1) | mat("glass", ${GLASS}, ior=1.9)\nball = box(4, 4, 4) | mat("glass", ${GLASS}, ior=1.3)`, [1.3]],
] as const)
  test(`only the file knows it: ${what}`, () => assert.deepEqual(read(script), { indexes, files: 1 }));

test("nothing is read for a part without glass", () => assert.deepEqual(read('ball = box(4, 4, 4) | mat("steel", metallic=1)'), { indexes: [], files: 0 }));
