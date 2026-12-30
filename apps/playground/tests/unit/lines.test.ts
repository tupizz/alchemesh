/** The lines of a part with many triangles are the ones that three.js finds, which the smaller parts have. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { BufferAttribute, BufferGeometry, EdgesGeometry } from "three";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { linesOf, type Solid } from "../../src/viewer/lines/lines.ts";

const engine = await loadAlchemesh();

/** Each line as text, whichever end comes first. */
const asText = (lines: ArrayLike<number>) =>
  Array.from({ length: lines.length / 6 }, (_, i) => {
    const [a, b] = [0, 3].map((end) => [0, 1, 2].map((k) => lines[6 * i + end + k].toFixed(4)).join(" "));
    return a < b ? `${a} to ${b}` : `${b} to ${a}`;
  }).sort();

function expected({ positions, indices }: Solid): string[] {
  const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(positions, 3)).setIndex(new BufferAttribute(indices, 1));
  return asText(new EdgesGeometry(geometry, 1).getAttribute("position").array);
}

for (const [what, script, least] of [
  ["a plate with holes and rounded edges", 'a = box(4, 2, 0.4) | cut(cyl(0.3, 1, segs=48), at=[(-1, 0, 0), (1, 0, 0)]) | bevel(vertical, 0.2, segs=4)', 100],
  ["a ball, which has only small turns", "a = sphere(1, segs=64)", 1000],
  ["a smooth shape without a sharp edge", "a = box(1, 1, 1) | subsurf(4) | subsurf(3)", 0],
  ["an open sheet", "a = sheet([[(0,0,0),(1,0,0),(2,0,1)],[(0,1,0),(1,1,0),(2,1,1)]], t=0, open=true)", 7],
  ["two colours and text", 'a = text3d("Alchemesh", height=1, depth=0.2) | color(0.8, 0.1, 0.1, faces="front")', 100],
] as const) {
  test(what, () => {
    const session = engine.createSession();
    try {
      const { nodes } = session.run(script, { strict: false });
      const solid = session.mesh(nodes[0].mesh) as unknown as Solid;
      const lines = asText(linesOf(solid));
      assert.deepEqual(lines, expected(solid));
      assert.ok(lines.length >= least, `${lines.length}`);
    } finally {
      session.free();
    }
  });
}
