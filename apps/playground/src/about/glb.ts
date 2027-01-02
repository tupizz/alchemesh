import { Bone, BufferAttribute, BufferGeometry, Color, Group, InterleavedBuffer, InterleavedBufferAttribute, Matrix4, Mesh, MeshStandardMaterial, type Object3D, Quaternion, Skeleton, SkinnedMesh } from "three";
import { persist } from "../arrival.ts";

interface File {
  scene: number;
  scenes: { nodes: number[] }[];
  nodes: { name?: string; mesh?: number; skin?: number; children?: number[]; translation?: [number, number, number]; rotation?: [number, number, number, number]; scale?: [number, number, number] }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material: number }[] }[];
  materials: {
    pbrMetallicRoughness: { baseColorFactor?: [number, number, number, number]; metallicFactor?: number; roughnessFactor?: number };
    emissiveFactor?: [number, number, number];
    extensions?: { KHR_materials_emissive_strength?: { emissiveStrength: number } };
  }[];
  accessors: { bufferView: number; componentType: number; count: number; type: string; normalized?: boolean }[];
  bufferViews: { byteOffset: number; byteStride?: number }[];
  animations?: { channels: { sampler: number; target: { node: number; path: "translation" | "rotation" | "scale" } }[]; samplers: { input: number; output: number }[] }[];
  skins?: { inverseBindMatrices: number; joints: number[] }[];
}

const KINDS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const WIDTHS: Record<string, number> = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 };
const NAMES: Record<string, string> = { POSITION: "position", NORMAL: "normal", JOINTS_0: "skinIndex", WEIGHTS_0: "skinWeight" };

/** A model, and where its parts are at each second. One that stands still has 0 seconds. */
export interface Model {
  model: Group;
  seconds: number;
  at(second: number): void;
}

/**
 * Reads a file that our build made: parts with one plain colour for each material, that can move, and a skin with bones.
 * The loader of three.js reads any file, but the editor would then download all that it needs for that.
 */
export function readGlb(file: ArrayBuffer): Model {
  // The header has 12 bytes, and each of the two blocks starts with its length and its kind.
  const length = new DataView(file).getUint32(12, true);
  const { scene, scenes, nodes, meshes, materials, accessors, bufferViews, animations, skins }: File = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, length)));
  const numbers = (index: number) => {
    const { bufferView, componentType, count, type } = accessors[index];
    const { byteOffset, byteStride } = bufferViews[bufferView];
    const Kind = KINDS[componentType as keyof typeof KINDS];
    return new Kind(file, 20 + length + 8 + byteOffset, byteStride ? (count * byteStride) / Kind.BYTES_PER_ELEMENT : count * WIDTHS[type]);
  };
  const attribute = (index: number) => {
    const { bufferView, type, normalized = false } = accessors[index];
    const { byteStride } = bufferViews[bufferView];
    const all = numbers(index);
    const width = WIDTHS[type];
    return byteStride ? new InterleavedBufferAttribute(new InterleavedBuffer(all, byteStride / all.BYTES_PER_ELEMENT), width, 0, normalized) : new BufferAttribute(all, width, normalized);
  };

  const looks = materials.map(({ pbrMetallicRoughness: { baseColorFactor: [r, g, b] = [1, 1, 1], metallicFactor: metalness = 1, roughnessFactor: roughness = 1 }, emissiveFactor = [0, 0, 0], extensions }) =>
    new MeshStandardMaterial({ color: new Color(r, g, b), metalness, roughness, emissive: new Color(...emissiveFactor), emissiveIntensity: extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1 }));
  // Copies of a part share their shape.
  const shapes = meshes.map(({ primitives }) =>
    primitives.map(({ attributes, indices, material }) => {
      const shape = new BufferGeometry().setIndex(attribute(indices) as BufferAttribute);
      for (const [name, index] of Object.entries(attributes)) shape.setAttribute(NAMES[name], attribute(index));
      return { shape, look: looks[material] };
    }));

  const bones = new Set(skins?.flatMap(({ joints }) => joints));
  const places: Object3D[] = nodes.map(({ name = "", translation, rotation, scale }, i) => {
    const place = bones.has(i) ? new Bone() : new Group();
    place.name = name;
    if (translation) place.position.fromArray(translation);
    if (rotation) place.quaternion.fromArray(rotation);
    if (scale) place.scale.fromArray(scale);
    return place;
  });
  nodes.forEach(({ children = [] }, i) => children.forEach((child) => places[i].add(places[child])));
  const model = new Group();
  for (const root of scenes[scene].nodes) model.add(places[root]);
  const skeletons = skins?.map(({ joints, inverseBindMatrices }) => {
    const all = numbers(inverseBindMatrices);
    return new Skeleton(joints.map((joint) => places[joint] as Bone), joints.map((_, i) => new Matrix4().fromArray(all, 16 * i)));
  });
  nodes.forEach(({ mesh, skin }, i) => {
    if (mesh === undefined) return;
    for (const { shape, look } of shapes[mesh]) {
      if (skin === undefined) {
        places[i].add(new Mesh(shape, look));
        continue;
      }
      const body = new SkinnedMesh(shape, look);
      places[i].add(body);
      body.bind(skeletons![skin], new Matrix4());
      // Its box is the one of the first moment, and it walks out of it.
      body.frustumCulled = false;
    }
  });

  const [motion] = animations ?? [];
  const tracks = (motion?.channels ?? []).map(({ sampler, target: { node, path } }) => {
    const { input, output } = motion.samplers[sampler];
    const { normalized } = accessors[output];
    const values = numbers(output);
    return { place: places[node], path, times: numbers(input), values: normalized ? Float32Array.from(values, (part) => part / 32767) : values };
  });
  const seconds = Math.max(0, ...tracks.map(({ times }) => times[times.length - 1]));
  const [before, after] = [new Quaternion(), new Quaternion()];
  const at = (second: number) => {
    for (const { place, path, times, values } of tracks) {
      // The moments are as far from each other, but for the last one.
      let i = Math.min(Math.max(Math.floor(second / (times[1] - times[0])), 0), times.length - 2);
      while (i > 0 && times[i] > second) i--;
      while (i < times.length - 2 && times[i + 1] <= second) i++;
      const part = Math.min(Math.max((second - times[i]) / (times[i + 1] - times[i]), 0), 1);
      if (path === "rotation") {
        place.quaternion.slerpQuaternions(before.fromArray(values, 4 * i), after.fromArray(values, 4 * i + 4), part);
        continue;
      }
      const to = path === "scale" ? place.scale : place.position;
      to.fromArray(values, 3 * i);
      for (const [axis, name] of (["x", "y", "z"] as const).entries()) to[name] += (values[3 * i + 3 + axis] - to[name]) * part;
    }
  };
  return { model, seconds, at };
}

export async function fetchGlb(id: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const answer = await fetch(`/about/objects/${id}.glb`, { signal });
  if (!answer.ok) throw new Error(`No ${id}: ${answer.status}`);
  return answer.arrayBuffer();
}

export const loadGlb = async (id: string, signal: AbortSignal): Promise<Model> => readGlb(await persist(() => fetchGlb(id, signal), signal));
