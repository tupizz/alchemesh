import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial } from "three";

interface File {
  nodes: { name: string; mesh: number; translation?: [number, number, number]; rotation?: [number, number, number, number]; scale?: [number, number, number] }[];
  meshes: { primitives: { attributes: { POSITION: number; NORMAL: number }; indices: number; material: number }[] }[];
  materials: { pbrMetallicRoughness: { baseColorFactor: [number, number, number, number]; metallicFactor: number; roughnessFactor: number } }[];
  accessors: { bufferView: number; componentType: number; count: number }[];
  bufferViews: { byteOffset: number }[];
}

const UINT16 = 5123;

/**
 * Reads a file that our engine made: parts with one plain colour for each material.
 * The loader of three.js reads any file, but the editor would then download what it needs for bones and animations.
 */
export function readGlb(file: ArrayBuffer): Group {
  // The header has 12 bytes, and each of the two blocks starts with its length and its kind.
  const length = new DataView(file).getUint32(12, true);
  const { nodes, meshes, materials, accessors, bufferViews }: File = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, length)));
  const start = 20 + length + 8;
  const vectors = (accessor: number) => {
    const { bufferView, count } = accessors[accessor];
    return new BufferAttribute(new Float32Array(file, start + bufferViews[bufferView].byteOffset, count * 3), 3);
  };
  const triangles = (accessor: number) => {
    const { bufferView, componentType, count } = accessors[accessor];
    return new BufferAttribute(new (componentType === UINT16 ? Uint16Array : Uint32Array)(file, start + bufferViews[bufferView].byteOffset, count), 1);
  };
  const looks = materials.map(({ pbrMetallicRoughness: { baseColorFactor: [r, g, b], metallicFactor: metalness, roughnessFactor: roughness } }) => new MeshStandardMaterial({ color: new Color(r, g, b), metalness, roughness }));
  const model = new Group();
  for (const { name, mesh, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] } of nodes) {
    const part = new Group();
    part.name = name;
    part.position.fromArray(translation);
    part.quaternion.fromArray(rotation);
    part.scale.fromArray(scale);
    for (const { attributes, indices, material } of meshes[mesh].primitives) {
      part.add(new Mesh(new BufferGeometry().setAttribute("position", vectors(attributes.POSITION)).setAttribute("normal", vectors(attributes.NORMAL)).setIndex(triangles(indices)), looks[material]));
    }
    model.add(part);
  }
  return model;
}

export async function fetchGlb(id: string): Promise<ArrayBuffer> {
  const answer = await fetch(`/about/objects/${id}.glb`);
  if (!answer.ok) throw new Error(`No ${id}: ${answer.status}`);
  return answer.arrayBuffer();
}

export const loadGlb = async (id: string): Promise<Group> => readGlb(await fetchGlb(id));
