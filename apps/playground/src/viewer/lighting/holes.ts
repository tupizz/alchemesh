import type { BufferGeometry, Material, Mesh, MeshDepthMaterial, MeshPhysicalMaterial, Object3D, WebGLRenderer } from "three";

/** What a mesh is made of where three.js draws it now. */
export function materialOf(object: Object3D, group: unknown): Material {
  const { material } = object as Mesh;
  // The types say that this is another kind of group. A mesh with one material has none.
  return Array.isArray(material) ? material[(group as BufferGeometry["groups"][number]).materialIndex!] : material;
}

/** For the one material that a pass draws everything with: it leaves out what the mask of each thing leaves out. */
export function keepHoles(pass: Pick<MeshDepthMaterial, "map" | "alphaTest" | "opacity" | "needsUpdate">, renderer: WebGLRenderer, material: Material): void {
  const { alphaTest, opacity, map } = material as MeshPhysicalMaterial;
  const next = alphaTest > 0 ? { alphaTest, opacity, map: map ?? null } : { alphaTest: 0, opacity: 1, map: null };
  if (pass.alphaTest === next.alphaTest && pass.opacity === next.opacity && pass.map === next.map) return;
  if (!pass.map !== !next.map) pass.needsUpdate = true;
  Object.assign(pass, next);
  // three.js reads a material once for all that it draws in a row with it. After this it reads it again.
  renderer.state.useProgram(null!);
}
