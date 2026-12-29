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
  /** Whether the engine said where the cuts are. Each of them then has a place right before it and one on it. */
  knowsCuts?: boolean;
}

interface Gltf {
  nodes?: { name?: string; camera?: number; translation?: number[]; rotation?: number[] }[];
  cameras?: { perspective: { yfov: number; znear: number; zfar?: number } }[];
  animations?: { channels: { sampler: number; target: { node: number; path: string } }[]; samplers: { input: number; output: number; interpolation?: string }[] }[];
  accessors: { bufferView: number; byteOffset?: number; count: number; type: string }[];
  bufferViews: { byteOffset?: number }[];
}

const TEXT_COMMENT_OR_CAMERA = /"[^"]*"|'[^']*'|#.*|\b(camera)\s*\(/g;

/** Whether a script can have a camera in its scene. One in a text or a comment is none, and only the engine knows if a function is called. */
export const hasCamera = (script: string): boolean => [...script.matchAll(TEXT_COMMENT_OR_CAMERA)].some(([, camera]) => camera !== undefined);

const NUMBERS: Record<string, number> = { SCALAR: 1, VEC3: 3, VEC4: 4 };
const QUARTER = Math.SQRT1_2;
/** In a file, two keys that are closer than this are the two sides of a cut. */
const BEFORE_A_CUT = 6e-4;

/** What moves one half of a camera: its keys, and whether it waits at each of them and then jumps to the next. */
interface Track {
  seconds: number[];
  values: number[];
  jumps: boolean;
}

/** The seconds where a track has a place. A jump has one right before it too. */
const secondsOf = ({ seconds, jumps }: Track): number[] => (jumps ? seconds.flatMap((second, i) => (i ? [second - SAME_MOMENT / 2, second] : [second])) : seconds);

/** What a track has at each of the seconds of the camera, which are in order. Another track can have some between two keys of this one. */
function valuesAt({ seconds: keys, values, jumps }: Track, seconds: number[]): number[][] {
  const width = values.length / keys.length;
  const of = (key: number) => values.slice(key * width, (key + 1) * width);
  let key = 0;
  return seconds.map((second) => {
    while (key < keys.length - 1 && keys[key + 1] <= second) key++;
    if (jumps || keys[key] === second || key === keys.length - 1) return of(key);
    const part = (second - keys[key]) / (keys[key + 1] - keys[key]);
    const next = of(key + 1);
    const mixed = of(key).map((value, i) => value + (next[i] - value) * part);
    const size = width === 4 ? Math.hypot(...mixed) : 1;
    return mixed.map((value) => value / size);
  });
}

/** `metres` is how long a unit of the script is. `knowsCuts` when the engine said where the cuts of the scene are. */
export function camerasIn(glb: Uint8Array, metres: number, knowsCuts = false): ScriptCamera[] {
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
    const track = (path: string, still: number[]): Track => {
      const channel = motion?.channels.find(({ target }) => target.node === index && target.path === path);
      if (!channel) return { seconds: [0], values: still, jumps: false };
      const { input, output, interpolation } = motion.samplers[channel.sampler];
      const seconds = read(input);
      // The file has the key before a cut a little early, for other programs.
      if (knowsCuts) for (let key = 1; key < seconds.length; key++) if (seconds[key] - seconds[key - 1] < BEFORE_A_CUT) seconds[key - 1] = seconds[key] - SAME_MOMENT / 2;
      return { seconds, values: read(output), jumps: interpolation === "STEP" };
    };
    const [places, rotations] = [track("translation", node.translation ?? [0, 0, 0]), track("rotation", node.rotation ?? [0, 0, 0, 1])];
    const seconds = [...new Set([...secondsOf(places), ...secondsOf(rotations)])].sort((a, b) => a - b);
    return {
      name: node.name ?? `camera_${node.camera}`,
      fov: (yfov * 180) / Math.PI,
      near: znear / metres,
      far: zfar === undefined ? null : zfar / metres,
      seconds,
      eyes: valuesAt(places, seconds).flatMap(([x, y, z]) => [x, -z, y].map((value) => value / metres)),
      // A quarter around X comes after the turn of the file.
      turns: valuesAt(rotations, seconds).flatMap(([x, y, z, w]) => [x + w, y - z, z + y, w - x].map((value) => value * QUARTER)),
      knowsCuts,
    };
  });
}

/** How a camera is turned that looks at a point. */
export function looking(eye: Vec3, target: Vec3, up: Vec3): Turn {
  const cross = ([a, b, c]: Vec3, [x, y, z]: Vec3): Vec3 => [b * z - c * y, c * x - a * z, a * y - b * x];
  const unit = (way: Vec3) => way.map((value) => value / Math.hypot(...way)) as Vec3;
  // The engine has the same answer for a camera that looks at itself, or along its own up.
  const back: Vec3 = Math.hypot(...eye.map((value, i) => value - target[i])) < 1e-6 ? [0, -1, 0] : unit(eye.map((value, i) => value - target[i]) as Vec3);
  const isAlong = Math.hypot(...up) < 1e-6 || Math.abs(unit(up).reduce((sum, value, i) => sum + value * back[i], 0)) > 0.999;
  const right = unit(cross(!isAlong ? up : Math.abs(back[2]) < 0.9 ? [0, 0, 1] : [0, -1, 0], back));
  const above = cross(back, right);
  // Of the four ways to get a quaternion from the axes, the one with the largest number loses nothing.
  const [w, x, y, z] = [1 + right[0] + above[1] + back[2], 1 + right[0] - above[1] - back[2], 1 - right[0] + above[1] - back[2], 1 - right[0] - above[1] + back[2]];
  const [xy, xz, yz] = [right[1] + above[0], right[2] + back[0], above[2] + back[1]];
  const [wx, wy, wz] = [above[2] - back[1], back[0] - right[2], right[1] - above[0]];
  const most = Math.max(w, x, y, z);
  const turn = most === w ? [wx, wy, wz, w] : most === x ? [x, xy, xz, wx] : most === y ? [xy, y, yz, wy] : [xz, yz, z, wz];
  const size = Math.hypot(...turn);
  return turn.map((value) => value / size) as Turn;
}

/** The file has short numbers. What is smaller than this, as a part of the numbers, can be their rounding. */
const ROUNDING = 1e-5;
const cuts = new WeakMap<ScriptCamera, Int32Array | null>();

/** Which place a cut shows after each one, as for the parts. */
function cutsOf(camera: ScriptCamera): Int32Array | null {
  if (camera.knowsCuts) return null;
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
