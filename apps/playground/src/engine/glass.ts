/** How much glass bends the light. The engine gives a mesh without that number. The script or the file of the part has it. */
import { call, closing, NUMBER } from "../language/reading.ts";
import type { Material } from "./types.ts";

/** A file does not say it when it is this one. */
const USUAL = 1.5;

interface Listed {
  name?: string;
  extensions?: { KHR_materials_ior?: { ior: number } };
}

/** `file` gives the part as GLB. That takes as long as the part is big, so it is made only for glass whose number the script does not say. */
export function withIor(materials: Material[], script: string, file: () => Uint8Array): Material[] {
  if (materials.every(({ transmission }) => transmission === 0)) return materials;
  const written = materials.map(({ transmission, name }) => (transmission === 0 ? USUAL : writtenIn(script, name)));
  const known = written.includes(null) ? inFile(file()) : null;
  return materials.map((material, i) => (material.transmission === 0 ? material : { ...material, ior: known ? (known.get(material.name) ?? USUAL) : written[i]! }));
}

/** What every `mat` with this name says. `null` when they do not agree, when it is not a plain number, or when the material can come from somewhere else. */
function writtenIn(script: string, name: string): number | null {
  if (/\b(?:load|include)\b/.test(script)) return null;
  const said = new Set<number | null>();
  for (const { index, 0: head } of script.matchAll(/\b(?:mat|material)\s*\(/g)) {
    const { args } = call(script, { from: index, to: closing(script, index + head.length, script.length) + 1 });
    const called = (args.find((one) => one.name === "name") ?? args[0])?.text ?? "";
    const text = /^(["'])(.*)\1$/s.exec(called)?.[2];
    if (text === undefined) return null;
    if (text !== name) continue;
    const ior = args.find((one) => one.name === "ior")?.text;
    said.add(ior === undefined ? USUAL : NUMBER.test(ior) ? Math.min(3, Math.max(1, Number(ior))) : null);
  }
  return said.size === 1 ? [...said][0] : null;
}

function inFile(glb: Uint8Array): Map<string, number> {
  // The text comes first, after 20 bytes that say how long it is.
  const length = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
  const { materials = [] } = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))) as { materials?: Listed[] };
  return new Map(materials.map(({ name = "", extensions }) => [name, extensions?.KHR_materials_ior?.ior ?? USUAL]));
}
