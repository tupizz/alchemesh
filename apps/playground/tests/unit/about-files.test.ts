import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { AnimationMixer, type Material, Mesh, type MeshStandardMaterial, type Object3D, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { readGlb } from "../../src/about/glb.ts";
import { build, FILES } from "../../src/about/scripts.ts";
import { TABLE } from "../../src/about/table.ts";

const files = new Map(await Promise.all(FILES.map(async (id) => [id, (await build(id)).buffer] as const)));

/** What a person would see of a model, whoever read it. */
function seen(model: Object3D) {
  model.updateMatrixWorld(true);
  const meshes: { points: number[]; rest: unknown }[] = [];
  model.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    const { geometry } = mesh;
    const { color, metalness, roughness, emissive, emissiveIntensity } = mesh.material as Material & MeshStandardMaterial;
    const at = new Vector3();
    // `getVertexPosition` also bends the skin.
    const points = Array.from({ length: geometry.getAttribute("position").count }, (_, i) => mesh.getVertexPosition(i, at).applyMatrix4(mesh.matrixWorld).toArray()).flat();
    const [normals, triangles] = [geometry.getAttribute("normal"), geometry.index!];
    meshes.push({
      points,
      rest: {
        normals: Array.from({ length: normals.count }, (_, i) => [normals.getX(i), normals.getY(i), normals.getZ(i)]),
        triangles: [...triangles.array],
        look: { color: color.toArray(), metalness, roughness, emissive: emissive.toArray().map((part) => part * emissiveIntensity) },
      },
    });
  });
  return meshes;
}

for (const [id, file] of files) {
  test(`the ${id} reads and moves as with the loader of three.js`, async () => {
    const { scene, animations } = await new GLTFLoader().parseAsync(file, "");
    const mine = readGlb(file);
    assert.equal(mine.seconds, animations[0]?.duration ?? 0);
    const mixer = new AnimationMixer(scene);
    if (animations[0]) mixer.clipAction(animations[0]).play();
    for (const part of mine.seconds ? [0, 0.21, 0.63] : [0]) {
      mixer.setTime(part * mine.seconds);
      mine.at(part * mine.seconds);
      const [here, there] = [seen(mine.model), seen(scene)];
      assert.deepEqual(here.map(({ rest }) => rest), there.map(({ rest }) => rest));
      // A twentieth of a millimetre in the real size of the largest.
      const far = here.flatMap(({ points }, mesh) => points.map((number, i) => Math.abs(number - there[mesh].points[i]))).reduce((most, one) => Math.max(most, one), 0);
      assert.ok(far < 5e-5, `${far} m away at ${part}`);
    }
  });
}

test("the machines on the table are light enough for the first screen", () => {
  const weights = TABLE.map(({ id }) => [id, gzipSync(new Uint8Array(files.get(id)!)).length] as const);
  const all = weights.reduce((sum, [, bytes]) => sum + bytes, 0);
  assert.ok(all < 1_200_000, `${all} bytes: ${weights.map((weight) => weight.join(" ")).join(", ")}`);
});
