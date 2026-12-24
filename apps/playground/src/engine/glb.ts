/**
 * Reads the GLB that the engine writes into the types of the boundary.
 *
 * It covers what the engine writes, not all of glTF. It goes away when the engine hands over its
 * meshes directly.
 */
import type { Geometry, Material, Vec3 } from "./types.ts";

interface Gltf {
  scenes: { nodes?: number[] }[];
  nodes?: { name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: Vec3; rotation?: number[]; scale?: Vec3 }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number }[] }[];
  materials?: {
    name?: string;
    doubleSided?: boolean;
    emissiveFactor?: Vec3;
    pbrMetallicRoughness?: { baseColorFactor?: number[]; metallicFactor?: number; roughnessFactor?: number };
    extensions?: {
      KHR_materials_transmission?: { transmissionFactor?: number };
      KHR_materials_emissive_strength?: { emissiveStrength?: number };
    };
  }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
}

export interface Placed {
  name: string;
  geometry: Geometry;
  matrix: number[];
}

const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const NUMBER = {
  5121: { bytes: 1, max: 255, get: "getUint8" },
  5123: { bytes: 2, max: 65535, get: "getUint16" },
  5125: { bytes: 4, max: 1, get: "getUint32" },
  5126: { bytes: 4, max: 1, get: "getFloat32" },
} as const;

const DEFAULT_MATERIAL: Material = {
  name: "",
  color: [0.6, 0.6, 0.6],
  opacity: 1,
  metallic: 0,
  roughness: 0.5,
  emissive: [0, 0, 0],
  transmission: 0,
  doubleSided: false,
};

export function readGlb(glb: Uint8Array): Placed[] {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLength = view.getUint32(12, true);
  const gltf: Gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
  const bin = 20 + jsonLength + 8;

  const read = <T extends Float32Array | Uint32Array>(index: number, make: new (length: number) => T): T => {
    const accessor = gltf.accessors[index];
    const slice = gltf.bufferViews[accessor.bufferView];
    const number = NUMBER[accessor.componentType as keyof typeof NUMBER];
    const width = WIDTH[accessor.type];
    const stride = slice.byteStride ?? width * number.bytes;
    const start = bin + (slice.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const scale = accessor.normalized ? 1 / number.max : 1;
    const out = new make(accessor.count * width);
    for (let i = 0; i < accessor.count; i++) {
      for (let k = 0; k < width; k++) out[i * width + k] = view[number.get](start + i * stride + k * number.bytes, true) * scale;
    }
    return out;
  };

  const materials = (gltf.materials ?? []).map((source): Material => {
    const pbr = source.pbrMetallicRoughness ?? {};
    const [r, g, b, a] = pbr.baseColorFactor ?? [1, 1, 1, 1];
    const strength = source.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    return {
      name: source.name ?? "",
      color: [r, g, b],
      opacity: a,
      metallic: pbr.metallicFactor ?? 1,
      roughness: pbr.roughnessFactor ?? 1,
      emissive: (source.emissiveFactor ?? [0, 0, 0]).map((value) => value * strength) as Vec3,
      transmission: source.extensions?.KHR_materials_transmission?.transmissionFactor ?? 0,
      doubleSided: source.doubleSided ?? false,
    };
  });

  const geometries = (gltf.meshes ?? []).map((mesh): Geometry => {
    const pieces = mesh.primitives.map((primitive) => {
      const positions = read(primitive.attributes.POSITION, Float32Array);
      const count = positions.length / 3;
      return {
        positions,
        normals: read(primitive.attributes.NORMAL, Float32Array),
        colors: primitive.attributes.COLOR_0 === undefined ? null : rgba(read(primitive.attributes.COLOR_0, Float32Array), count),
        indices: primitive.indices === undefined ? Uint32Array.from({ length: count }, (_, i) => i) : read(primitive.indices, Uint32Array),
        material: primitive.material === undefined ? DEFAULT_MATERIAL : materials[primitive.material],
      };
    });
    const used = [...new Set(pieces.map((piece) => piece.material))];
    const colored = pieces.some((piece) => piece.colors);
    const groups: Geometry["groups"] = [];
    const indices = new Uint32Array(pieces.reduce((sum, piece) => sum + piece.indices.length, 0));
    let vertex = 0;
    let at = 0;
    for (const piece of pieces) {
      groups.push({ start: at, count: piece.indices.length, material: used.indexOf(piece.material) });
      for (const index of piece.indices) indices[at++] = index + vertex;
      vertex += piece.positions.length / 3;
    }
    const geometry = {
      positions: join(pieces.map((piece) => piece.positions)),
      normals: join(pieces.map((piece) => piece.normals)),
      colors: colored ? join(pieces.map((piece) => piece.colors ?? new Float32Array((piece.positions.length / 3) * 4).fill(1))) : null,
      indices,
      groups,
      materials: used,
    };
    return { id: contentId(geometry), ...geometry };
  });

  const placed: Placed[] = [];
  const visit = (index: number, parent: number[]) => {
    const node = gltf.nodes![index];
    const matrix = multiply(parent, node.matrix ?? compose(node.translation, node.rotation, node.scale));
    if (node.mesh !== undefined) placed.push({ name: node.name ?? "", geometry: geometries[node.mesh], matrix });
    for (const child of node.children ?? []) visit(child, matrix);
  };
  for (const root of gltf.scenes[0]?.nodes ?? []) visit(root, IDENTITY);
  return placed;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Column-major product `a * b`. */
export function multiply(a: number[], b: number[]): number[] {
  const out = new Array<number>(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k];
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

function compose([x, y, z]: Vec3 = [0, 0, 0], [i, j, k, w]: number[] = [0, 0, 0, 1], [sx, sy, sz]: Vec3 = [1, 1, 1]): number[] {
  return [
    (1 - 2 * (j * j + k * k)) * sx, 2 * (i * j + k * w) * sx, 2 * (i * k - j * w) * sx, 0,
    2 * (i * j - k * w) * sy, (1 - 2 * (i * i + k * k)) * sy, 2 * (j * k + i * w) * sy, 0,
    2 * (i * k + j * w) * sz, 2 * (j * k - i * w) * sz, (1 - 2 * (i * i + j * j)) * sz, 0,
    x, y, z, 1,
  ];
}

function join(arrays: Float32Array[]): Float32Array {
  if (arrays.length === 1) return arrays[0];
  const out = new Float32Array(arrays.reduce((sum, array) => sum + array.length, 0));
  let at = 0;
  for (const array of arrays) {
    out.set(array, at);
    at += array.length;
  }
  return out;
}

function rgba(colors: Float32Array, count: number): Float32Array {
  if (colors.length === count * 4) return colors;
  const out = new Float32Array(count * 4).fill(1);
  for (let i = 0; i < count; i++) out.set(colors.subarray(i * 3, i * 3 + 3), i * 4);
  return out;
}

/** Two FNV-1a hashes with different seeds: 64 bits, enough to tell the parts of a scene apart. */
function contentId(geometry: Omit<Geometry, "id">): string {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  const add = (words: Uint32Array) => {
    for (const word of words) {
      a = Math.imul(a ^ word, 0x01000193);
      b = Math.imul(b ^ word, 0x5bd1e995);
      b ^= b >>> 15;
    }
  };
  for (const array of [geometry.positions, geometry.normals, geometry.indices, geometry.colors]) {
    if (array) add(new Uint32Array(array.buffer, array.byteOffset, array.length));
  }
  add(Uint32Array.from(JSON.stringify([geometry.groups, geometry.materials]), (c) => c.charCodeAt(0)));
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
