/** How much glass bends the light. The engine gives a mesh without that number, and the file of a part has it. */
import type { Material } from "./types.ts";

/** A file does not say it when it is this one. */
const USUAL = 1.5;

interface Listed {
  name?: string;
  extensions?: { KHR_materials_ior?: { ior: number } };
}

/** `file` gives the part as GLB. It is made only for glass. */
export function withIor(materials: Material[], file: () => Uint8Array): Material[] {
  if (materials.every(({ transmission }) => transmission === 0)) return materials;
  const glb = file();
  // The text comes first, after 20 bytes that say how long it is.
  const length = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
  const { materials: listed = [] } = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))) as { materials?: Listed[] };
  const known = new Map(listed.map(({ name = "", extensions }) => [name, extensions?.KHR_materials_ior?.ior ?? USUAL]));
  return materials.map((material) => (material.transmission === 0 ? material : { ...material, ior: known.get(material.name) ?? USUAL }));
}
