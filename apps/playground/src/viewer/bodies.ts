/** The meshes of a part, and how to put them somewhere else. */
import { type BufferGeometry, Group, InstancedMesh, type Matrix4, Mesh } from "three";
import type { Placed } from "../engine/joints.ts";
import type { Geometry } from "../engine/types.ts";
import type { Materials, Surface } from "./materials.ts";
import { type Skin, SkinMesh } from "./skin.ts";

export interface Body {
  group: Group;
  /** Where the copies are drawn */
  places: Matrix4[];
}

/** One mesh for all the copies of a part. */
export function surface({ source, mesh: geometry, skin }: { source: Geometry; mesh: BufferGeometry; skin: Skin | null }, places: Matrix4[], materials: Materials, look: Surface): Mesh {
  const all = source.materials.map((material) => materials.get(material, look, source.colors !== null));
  const mesh = places.length > 1 ? new InstancedMesh(geometry, all, places.length) : skin ? new SkinMesh(skin, all) : new Mesh(geometry, all);
  if (mesh instanceof InstancedMesh) {
    places.forEach((place, i) => mesh.setMatrixAt(i, place));
    mesh.computeBoundingSphere();
  } else mesh.applyMatrix4(places[0]);
  mesh.castShadow = mesh.receiveShadow = look === "clay" || hasShadow(source);
  return mesh;
}

/** Light goes through glass. */
export const hasShadow = ({ materials }: Geometry): boolean => materials.every(({ transmission }) => transmission === 0);

/** Moves one copy of a part. A wireframe has lines for each copy, before the surface. Returns false when the copy is there already. */
export function put({ group, places }: Body, { copy, matrix }: Placed): boolean {
  if (places[copy].elements.every((value, i) => value === matrix[i])) return false;
  const to = places[copy].fromArray(matrix);
  group.children.forEach((child, i) => {
    if (child instanceof InstancedMesh) {
      child.setMatrixAt(copy, to);
      child.instanceMatrix.needsUpdate = true;
    } else if (child.userData.solid || i === copy) to.decompose(child.position, child.quaternion, child.scale);
  });
  return true;
}
