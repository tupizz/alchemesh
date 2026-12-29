/** A GLB of a program that is not ours: a card of 2 by 2 whose image has four columns, each more see-through than the one before. */
import { png } from "./dropping.ts";

/** How much of each column is there, from the left. */
export const THERE = [1, 0.5, 0.1, 0];

export interface Alpha {
  alphaMode: "OPAQUE" | "BLEND" | "MASK";
  alphaCutoff?: number;
}

/** The file has only the first `share` of the card, from the left. */
export function leaf(alpha: Alpha, { there = THERE, share = 1 } = {}): Buffer {
  // Green all over, also where nothing of it should show.
  const image = png(64, 64, (x) => [0, 190, 0, 255 * there[Math.floor((x / 64) * there.length)]]);
  const right = 2 * share - 1;
  const floats = (...numbers: number[]) => Buffer.from(new Float32Array(numbers).buffer);
  // It stands on the ground and looks at whoever stands in front. In a glTF, Y is up.
  const parts = [floats(-1, 0, 0, right, 0, 0, right, 2, 0, -1, 2, 0), floats(0, 1, share, 1, share, 0, 0, 0), Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer), image];
  let end = 0;
  const bufferViews = parts.map((part) => {
    const view = { buffer: 0, byteOffset: end, byteLength: part.length };
    end += Math.ceil(part.length / 4) * 4;
    return view;
  });
  const file = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "leaf" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [{ name: "leaf", doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 }, ...alpha }],
    textures: [{ source: 0, sampler: 0 }],
    // Its left edge does not show at the right one.
    samplers: [{ wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: 3, mimeType: "image/png" }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-1, 0, 0], max: [right, 2, 0] },
      { bufferView: 1, componentType: 5126, count: 4, type: "VEC2" },
      { bufferView: 2, componentType: 5123, count: 6, type: "SCALAR" },
    ],
    bufferViews,
    buffers: [{ byteLength: end }],
  };
  const chunk = (type: string, data: Buffer, fill: number) => {
    const body = Buffer.concat([data, Buffer.alloc(-data.length & 3, fill)]);
    const head = Buffer.alloc(8);
    head.writeUInt32LE(body.length);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body]);
  };
  const body = Buffer.concat([chunk("JSON", Buffer.from(JSON.stringify(file)), 32), chunk("BIN\0", Buffer.concat(parts.flatMap((part) => [part, Buffer.alloc(-part.length & 3)])), 0)]);
  const head = Buffer.from("glTF\x02\0\0\0\0\0\0\0", "latin1");
  head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}
