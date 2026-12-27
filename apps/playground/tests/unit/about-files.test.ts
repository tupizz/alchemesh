import assert from "node:assert/strict";
import { test } from "node:test";
import { Mesh, type Object3D } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { readGlb } from "../../src/about/glb.ts";
import { build, FILES } from "../../src/about/scripts.ts";

/** What a person would see of a model, whoever read it. */
function seen(model: Object3D) {
  model.updateMatrixWorld(true);
  const meshes: unknown[] = [];
  model.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    const { geometry, material } = mesh;
    meshes.push({
      name: mesh.parent!.name || mesh.name,
      place: mesh.matrixWorld.elements.map((number) => Number(number.toFixed(6))),
      points: [...geometry.getAttribute("position").array],
      normals: [...geometry.getAttribute("normal").array],
      triangles: [...geometry.index!.array],
      color: material.color.toArray(),
      metalness: material.metalness,
      roughness: material.roughness,
    });
  });
  return meshes;
}

for (const id of FILES) {
  test(`the ${id} reads as the loader of three.js reads it`, async () => {
    const file = (await build(id)).buffer;
    const { scene } = await new GLTFLoader().parseAsync(file, "");
    assert.deepEqual(seen(readGlb(file)), seen(scene));
  });
}
