/** A ray on a part with many triangles finds what three.js finds when it looks at each of them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { BackSide, BufferAttribute, BufferGeometry, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { Blocks } from "../../src/viewer/blocks.ts";

/** The same numbers in each run, so that a failure comes back. */
function dice(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** A flat square of `n` by `n` squares, and hills on the half behind it. */
function land(n: number) {
  const positions = new Float32Array(3 * (n + 1) ** 2);
  for (let y = 0, i = 0; y <= n; y++) for (let x = 0; x <= n; x++, i += 3) positions.set([x / n, y / n, y > n / 2 ? 0.1 * Math.sin(20 * (x / n)) * Math.cos(15 * (y / n)) : 0], i);
  const indices = new Uint32Array(6 * n * n);
  for (let y = 0, i = 0; y < n; y++) {
    for (let x = 0; x < n; x++, i += 6) {
      const a = y * (n + 1) + x;
      indices.set([a, a + 1, a + n + 2, a, a + n + 2, a + n + 1], i);
    }
  }
  return { positions, indices };
}

function solidOf({ positions, indices }: ReturnType<typeof land>, copies: Matrix4[] | null): Mesh {
  const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(positions, 3)).setIndex(new BufferAttribute(indices, 1));
  // The border between two materials is in the middle of a block.
  const middle = 3 * Math.floor(indices.length / 7);
  geometry.addGroup(0, middle, 0);
  geometry.addGroup(middle, indices.length - middle, 1);
  geometry.addGroup(0, 300, 2);
  const materials = [new MeshBasicMaterial(), new MeshBasicMaterial({ side: DoubleSide }), new MeshBasicMaterial({ side: BackSide })];
  if (!copies) return new Mesh(geometry, materials);
  const all = new InstancedMesh(geometry, materials, copies.length);
  copies.forEach((place, i) => all.setMatrixAt(i, place));
  return all;
}

for (const [name, copies] of [
  ["one part", null],
  ["three copies, one of them turned and one mirrored", [new Matrix4(), new Matrix4().makeRotationX(1).setPosition(0.4, 0, 0.2), new Matrix4().makeScale(-1, 2, 1)]],
] as const) {
  test(`${name}: every ray finds the same`, () => {
    const shape = land(60);
    const solid = solidOf(shape, copies && [...copies]);
    solid.position.set(0.3, -0.2, 0.1);
    solid.rotation.set(0.2, 0.1, 0.4);
    solid.updateMatrixWorld();
    const blocks = new Blocks(shape);
    const next = dice(7);
    let met = 0;
    for (let i = 0; i < 400; i++) {
      const from = new Vector3(2 * next() - 0.5, 2 * next() - 0.5, i % 2 ? 2 : -2);
      const to = new Vector3(next(), next(), 0).applyMatrix4(solid.matrixWorld);
      const ray = new Raycaster(from, to.sub(from).normalize());
      const [expected, found] = [ray.intersectObject(solid, false), blocks.hits(ray, solid)].map((hits) => hits.map(({ distance, faceIndex, instanceId, point }) => ({ distance, faceIndex, instanceId, point: point.toArray() })));
      const order = (hits: typeof expected) => hits.sort((a, b) => a.distance - b.distance || a.faceIndex! - b.faceIndex! || (a.instanceId ?? 0) - (b.instanceId ?? 0));
      assert.deepEqual(order(found), order(expected), `ray ${i}`);
      met += Math.min(1, expected.length);
    }
    assert.ok(met > 100, `${met} rays meet it`);
  });
}

test("a ray straight onto the edge of a flat side finds it", () => {
  const shape = land(64);
  const solid = solidOf(shape, null);
  solid.updateMatrixWorld();
  const blocks = new Blocks(shape);
  // Between two triangles, two squares and two blocks.
  for (const [x, y] of [[0.5, 0.25], [0, 0.25], [0.25, 0.125], [1, 0]]) {
    const ray = new Raycaster(new Vector3(x, y, 1), new Vector3(0, 0, -1));
    assert.equal(blocks.hits(ray, solid)[0]?.distance, ray.intersectObject(solid, false)[0]?.distance, `${x}, ${y}`);
  }
});
