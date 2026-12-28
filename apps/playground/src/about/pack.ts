/**
 * Makes a file of the engine light enough for a page: fewer triangles for a skin, fewer digits, fewer moments, and no notes for other programs.
 * The result is glTF with KHR_mesh_quantization, and nobody sees the difference at the size of the page. Only the build runs this.
 */
import { MeshoptSimplifier } from "three/addons/libs/meshopt_simplifier.module.js";

type Numbers = Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array | Float32Array;
const KINDS: Record<number, new (from: ArrayBuffer) => Numbers> = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const WIDTHS: Record<string, number> = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 };

interface Accessor {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  normalized?: boolean;
  min?: number[];
  max?: number[];
}
interface Gltf {
  nodes: Record<string, unknown>[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material: number }[] }[];
  accessors: Accessor[];
  bufferViews: { byteOffset?: number }[];
  animations?: { channels: { sampler: number; target: { path: string } }[]; samplers: { input: number; output: number }[] }[];
  skins?: { inverseBindMatrices: number }[];
  [other: string]: unknown;
}

/** How much of the triangles of a skin stays. A person has 72 thousand, for a figure as tall as a finger. */
const SKIN = 0.16;
/** One moment of a person out of three stays, which is ten in each second. */
const EVERY = 3;
/** The steps of a place, in metres: less than a fiftieth of a millimetre, and a quarter of one for a person, who is 14 times smaller on the page. */
const STEP = { part: 2 ** -16, skin: 2 ** -12 };

export async function pack(file: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  await MeshoptSimplifier.ready;
  const bytes = file.slice().buffer;
  const length = new DataView(bytes).getUint32(12, true);
  const from: Gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)));
  const read = (index: number): Numbers => {
    const { bufferView, byteOffset = 0, componentType, count, type } = from.accessors[index];
    const start = 20 + length + 8 + (from.bufferViews[bufferView].byteOffset ?? 0) + byteOffset;
    const Kind = KINDS[componentType];
    return new Kind(bytes.slice(start, start + count * WIDTHS[type] * (Kind as unknown as Float32ArrayConstructor).BYTES_PER_ELEMENT));
  };

  const accessors: Accessor[] = [];
  const bufferViews: object[] = [];
  const pieces: Uint8Array[] = [];
  let end = 0;
  /** `padded` numbers have one more in each group, because a group starts at every fourth byte. */
  const add = (numbers: Numbers, type: string, { isPart = false, padded = false, ends = false } = {}): number => {
    const width = WIDTHS[type] + (padded ? 1 : 0);
    const piece = new Uint8Array(Math.ceil(numbers.byteLength / 4) * 4);
    piece.set(new Uint8Array(numbers.buffer, numbers.byteOffset, numbers.byteLength));
    bufferViews.push({ buffer: 0, byteOffset: end, byteLength: numbers.byteLength, ...(padded && { byteStride: width * numbers.BYTES_PER_ELEMENT }) });
    pieces.push(piece);
    end += piece.length;
    const componentType = Number(Object.keys(KINDS).find((kind) => numbers instanceof KINDS[Number(kind)]));
    accessors.push({ bufferView: bufferViews.length - 1, componentType, count: numbers.length / width, type, ...(isPart && { normalized: true }), ...(ends && { min: [numbers[0]], max: [numbers[numbers.length - 1]] }) });
    return accessors.length - 1;
  };

  const step = from.skins ? STEP.skin : STEP.part;
  const rounded = (numbers: Numbers, to: number) => Float32Array.from(numbers, (number) => Math.round(number / to) * to);

  const meshes = from.meshes.map(({ primitives }) => ({
    primitives: primitives.map(({ attributes, indices, material }) => {
      let triangles: Uint32Array = Uint32Array.from(read(indices));
      if (from.skins) {
        const [places, normals] = [read(attributes.POSITION) as Float32Array, read(attributes.NORMAL) as Float32Array];
        // Where two materials meet, both keep the edge, or a gap opens between them.
        [triangles] = MeshoptSimplifier.simplifyWithAttributes(triangles, places, 3, normals, 3, [0.02, 0.02, 0.02], null, Math.floor((triangles.length / 3) * SKIN) * 3, 0.03, ["LockBorder"]);
      }
      const order = [...new Set(triangles)];
      const now = new Map(order.map((was, is) => [was, is]));
      const kept = (index: number) => {
        const numbers = read(index);
        const width = WIDTHS[from.accessors[index].type];
        return { width, of: (vertex: number, i: number) => numbers[order[vertex] * width + i], numbers };
      };
      const packed = Object.entries(attributes).map(([name, index]) => {
        const { width, of, numbers } = kept(index);
        const { type } = from.accessors[index];
        if (name === "NORMAL") return [name, add(Int8Array.from({ length: order.length * 4 }, (_, i) => (i % 4 === 3 ? 0 : Math.round(of(i >> 2, i % 4) * 127))), type, { isPart: true, padded: true })];
        const all = (numbers.constructor as typeof Float32Array).from({ length: order.length * width }, (_, i) => of(Math.floor(i / width), i % width));
        return [name, name === "POSITION" ? add(rounded(all, step), type) : add(all, type, { isPart: name === "WEIGHTS_0" })];
      });
      const Kind = order.length < 65536 ? Uint16Array : Uint32Array;
      return { attributes: Object.fromEntries(packed), indices: add(new Kind(Array.from(triangles, (was) => now.get(was)!)), "SCALAR"), material };
    }),
  }));

  const every = from.skins ? EVERY : 1;
  const moments = (index: number) => {
    const numbers = read(index);
    const width = WIDTHS[from.accessors[index].type];
    const last = numbers.length / width - 1;
    const kept = Array.from({ length: Math.ceil(last / every) + 1 }, (_, i) => Math.min(i * every, last));
    return Float32Array.from(kept.flatMap((moment) => [...numbers.subarray(moment * width, (moment + 1) * width)]));
  };
  const known = new Map<number, number>();
  const once = (index: number, make: () => number) => known.get(index) ?? known.set(index, make()).get(index)!;
  const animations = from.animations?.map(({ channels, samplers }) => ({
    channels,
    samplers: samplers.map(({ input, output, ...rest }, sampler) => {
      const { path } = channels.find((channel) => channel.sampler === sampler)!.target;
      return {
        ...rest,
        input: once(input, () => add(moments(input), "SCALAR", { ends: true })),
        output: once(output, () => (path === "rotation" ? add(Int16Array.from(moments(output), (part) => Math.round(part * 32767)), "VEC4", { isPart: true }) : add(rounded(moments(output), path === "scale" ? 2 ** -12 : step), "VEC3"))),
      };
    }),
  }));

  const { scene, scenes, materials } = from;
  const uses = ["KHR_mesh_quantization"];
  const to = {
    asset: { version: "2.0" },
    extensionsUsed: uses,
    extensionsRequired: uses,
    scene,
    scenes,
    nodes: from.nodes.map(({ extras: _, ...node }) => node),
    meshes,
    materials,
    animations,
    skins: from.skins?.map((skin) => ({ ...skin, inverseBindMatrices: add(read(skin.inverseBindMatrices), "MAT4") })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: end }],
  };
  const text = new TextEncoder().encode(JSON.stringify(to));
  const head = Math.ceil(text.length / 4) * 4;
  const result = new Uint8Array(20 + head + 8 + end).fill(0x20, 20, 20 + head);
  const words = new DataView(result.buffer);
  [0x46546c67, 2, result.length, head, 0x4e4f534a].forEach((word, i) => words.setUint32(4 * i, word, true));
  result.set(text, 20);
  words.setUint32(20 + head, end, true);
  words.setUint32(24 + head, 0x004e4942, true);
  let at = 28 + head;
  for (const piece of pieces) {
    result.set(piece, at);
    at += piece.length;
  }
  return result;
}
