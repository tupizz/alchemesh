/**
 * The cameras of a script. The engine gives them, with their motion, only in the file of the whole scene,
 * which is Y-up and in metres. Here they are as the script has them: Z-up and in its unit.
 */
import { cutsIn, SAME_MOMENT } from "../../../../lib/cuts.mjs";
import type { Vec3 } from "./types.ts";

export type Turn = [x: number, y: number, z: number, w: number];

export interface ScriptCamera {
  name: string;
  /** From the lower to the upper edge of its picture, in degrees */
  fov: number;
  near: number;
  /** `null` when it sees as far as there is something. */
  far: number | null;
  /** When it is at each of its places. One for a camera that stands still. */
  seconds: ArrayLike<number>;
  /** Three numbers for each place */
  eyes: ArrayLike<number>;
  /** Four numbers for each place, from a camera that looks along -Z with Y up */
  turns: ArrayLike<number>;
}

interface Gltf {
  nodes?: { name?: string; camera?: number; translation?: number[]; rotation?: number[] }[];
  cameras?: { perspective: { yfov: number; znear: number; zfar?: number } }[];
  animations?: { channels: { sampler: number; target: { node: number; path: string } }[]; samplers: { input: number; output: number }[] }[];
  accessors: { bufferView: number; byteOffset?: number; count: number; type: string }[];
  bufferViews: { byteOffset?: number }[];
}

const TEXT_COMMENT_OR_CAMERA = /"[^"]*"|'[^']*'|#.*|\b(camera)\s*\(/g;

/** Whether a script can have a camera in its scene. One in a text or a comment is none, and only the engine knows if a function is called. */
export const hasCamera = (script: string): boolean => [...script.matchAll(TEXT_COMMENT_OR_CAMERA)].some(([, camera]) => camera !== undefined);

const NUMBERS: Record<string, number> = { SCALAR: 1, VEC3: 3, VEC4: 4 };
const QUARTER = Math.SQRT1_2;

/** `metres` is how long a unit of the script is. */
export function camerasIn(glb: Uint8Array, metres: number): ScriptCamera[] {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const length = view.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))) as Gltf;
  // After the text and the head of the second piece.
  const start = 20 + length + 8;
  const read = (accessor: number): number[] => {
    const { bufferView, byteOffset = 0, count, type } = gltf.accessors[accessor];
    const from = start + (gltf.bufferViews[bufferView].byteOffset ?? 0) + byteOffset;
    return Array.from({ length: count * NUMBERS[type] }, (_, i) => view.getFloat32(from + 4 * i, true));
  };
  const [motion] = gltf.animations ?? [];
  return (gltf.nodes ?? []).flatMap((node, index) => {
    if (node.camera === undefined) return [];
    const { yfov, znear, zfar } = gltf.cameras![node.camera].perspective;
    const track = (path: string) => {
      const channel = motion?.channels.find(({ target }) => target.node === index && target.path === path);
      return channel && motion.samplers[channel.sampler];
    };
    const [places, turns] = [track("translation"), track("rotation")];
    const eyes = places ? read(places.output) : (node.translation ?? [0, 0, 0]);
    const rotations = turns ? read(turns.output) : (node.rotation ?? [0, 0, 0, 1]);
    const moments = places ?? turns;
    const seconds = moments ? read(moments.input) : [0];
    return {
      name: node.name ?? `camera_${node.camera}`,
      fov: (yfov * 180) / Math.PI,
      near: znear / metres,
      far: zfar === undefined ? null : zfar / metres,
      seconds,
      eyes: seconds.flatMap((_, i) => {
        const [x, y, z] = pick(eyes, i, 3);
        return [x, -z, y].map((value) => value / metres);
      }),
      turns: seconds.flatMap((_, i) => {
        // A quarter around X comes after the turn of the file.
        const [x, y, z, w] = pick(rotations, i, 4);
        return [x + w, y - z, z + y, w - x].map((value) => value * QUARTER);
      }),
    };
  });
}

/** One place stands for all of them when only the other half of the camera moves. */
const pick = (numbers: number[], i: number, width: number): number[] => (numbers.length === width ? numbers : numbers.slice(i * width, (i + 1) * width));

/** The file has short numbers. What is smaller than this, as a part of the numbers, can be their rounding. */
const ROUNDING = 1e-5;
const cuts = new WeakMap<ScriptCamera, Int32Array | null>();

/** Which place a cut shows after each one, as for the parts. */
function cutsOf(camera: ScriptCamera): Int32Array | null {
  const known = cuts.get(camera);
  if (known !== undefined) return known;
  const { seconds, eyes, turns } = camera;
  const far = (numbers: ArrayLike<number>, width: number, place: number, sign = 1) => Math.hypot(...Array.from({ length: width }, (_, i) => numbers[width * place + i] - sign * numbers[width * (place - 1) + i]));
  const found = cutsIn(seconds, [
    (place) => (far(eyes, 3, place) > ROUNDING * far(eyes, 3, place, -1) ? far(eyes, 3, place) : 0),
    // Two opposite quaternions are the same turn.
    (place) => {
      const turn = Math.min(far(turns, 4, place), far(turns, 4, place, -1));
      return turn > ROUNDING ? turn : 0;
    },
  ]);
  cuts.set(camera, found);
  return found;
}

/** Where a camera is at a second. Between two places it goes straight, as the parts do, and a cut shows one of them. */
export function at(camera: ScriptCamera, second: number): { eye: Vec3; turn: Turn } {
  const { seconds, eyes, turns } = camera;
  let before = 0;
  while (before < seconds.length - 1 && seconds[before + 1] <= second + SAME_MOMENT) before++;
  let after = Math.min(before + 1, seconds.length - 1);
  const shown = cutsOf(camera)?.[before] ?? -1;
  if (shown >= 0) before = after = shown;
  const [from, to] = [seconds[before], seconds[after]];
  const part = to > from ? Math.min(Math.max((second - from) / (to - from), 0), 1) : 0;
  const mix = (all: ArrayLike<number>, width: number, sign = 1) => Array.from({ length: width }, (_, i) => all[before * width + i] * (1 - part) + sign * all[after * width + i] * part);
  // Two opposite quaternions are the same turn.
  let alike = 0;
  for (let i = 0; i < 4; i++) alike += turns[before * 4 + i] * turns[after * 4 + i];
  const turn = mix(turns, 4, alike < 0 ? -1 : 1);
  const size = Math.hypot(...turn);
  return { eye: mix(eyes, 3) as Vec3, turn: turn.map((value) => value / size) as Turn };
}
