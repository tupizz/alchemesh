/** Writes the lines that put a file in the scene, as a person would. */
import type { Box, Measured, Vec3 } from "../engine/types.ts";
import { paintImage } from "../language/image.ts";
import { free, namesIn, toName } from "../language/names.ts";
import { hasUnit, saysUp, type ShapeKind } from "./files.ts";
import type { Sides } from "./image.ts";

/** A file, and what is known about what it holds. */
export interface Dropped {
  kind: ShapeKind;
  name: string;
  box: Measured;
}

/** A size that somebody chose is not changed. In a file without a unit, one further than this from the scene is nobody's choice. */
const SMALL = 1 / 20;
const LARGE = 3;
/** In a file with a unit, only a mistake is this far from the scene. */
const FAR = 1000;
/** What a file fills when its own size says nothing. */
const SHARE = 0.5;
/** How many of each unit of a script are in a metre. */
export const IN_A_METRE: Record<string, number> = { m: 1, cm: 100, mm: 1000, um: 1e6, in: 1 / 0.0254, ft: 1 / 0.3048 };

/**
 * `like` is the scene that gives the file its size: for one of many, the scene before the first of
 * them. Without one, a file that says no size gets one in metres, so that `unit` changes nothing.
 */
export function write(script: string, file: Dropped, scene: Box | null, like = scene, unit = "m"): { script: string; part: string; fills: Box } {
  // The scene does not show a name that starts with `_`.
  const part = free(namesIn(script), toName(file.name.replace(/\.[^.]+$/, "")) || file.kind);
  const start = script && !script.endsWith("\n") ? `${script}\n` : script;
  const { text, factor } = shape(part, file, scene, like, unit);
  return { script: `${start}${text}\n`, part, fills: placed(file.box, factor, scene) };
}

function shape(part: string, { kind, name, box }: Dropped, scene: Box | null, like: Box | null, unit: string): { text: string; factor: number } {
  const size = largest(box);
  const room = like ? largest(like) : 1;
  const metre = like ? 1 : (IN_A_METRE[unit] ?? 1);
  if (kind === "font") {
    // It was measured with letters of 1.
    const letters = round((room * SHARE) / size);
    const [height, thickness] = [letters * metre, round(letters / 5) * metre];
    const low = (box.min[2] / (box.max[2] - box.min[2])) * (thickness / height);
    return { text: `${part} = text3d("Text", ${text(height)}, ${text(thickness)}, "${name}")${move({ min: [box.min[0], box.min[1], low], max: box.max }, height, scene)}`, factor: height };
  }
  const [small, large] = hasUnit(name) || box.isSized ? [1 / FAR, FAR] : [SMALL, LARGE];
  // Beside nothing, a file is as large as it says, and the numbers of a drawing that says nothing are metres.
  const isGuess = !like && kind === "drawing" && !box.isSized;
  const isLost = (like !== null || isGuess) && (size > room * large || size < room * small);
  const factor = (isLost ? round((room * SHARE) / size) : 1) * (isGuess ? metre : 1);
  if (!Number(text(factor))) throw new Error("its size is too far from the size of this scene.");
  return { text: `${part} = load("${name}"${box.isYUp ? ", yup=true" : ""}${box.hasColors ? ", colors=true" : ""}${box.clip === undefined ? "" : `, clip="${box.clip}"`})${factor === 1 ? "" : ` | scale(${text(factor)})`}${(saysUp(name) ? move : align)(box, factor, scene)}`, factor };
}

/** A thin plate that stands beside the scene, with the whole image on its front. */
export function writePlate(script: string, file: string, { width, height }: Sides, scene: Box | null, like = scene, unit = "m"): { script: string; part: string; fills: Box } {
  const part = free(namesIn(script), toName(file.replace(/\.[^.]+$/, "")) || "image");
  const size = round((like ? largest(like) : 1) * SHARE) * (like ? 1 : (IN_A_METRE[unit] ?? 1));
  const by = size / Math.max(width, height);
  const [wide, high, thick] = [width * by, height * by, size / 50];
  const box: Box = { min: [0, 0, 0], max: [wide, thick, high] };
  const { min, max } = placed(box, 1, scene);
  const at = min.map((value, i) => text(tidy((value + max[i]) / 2, size)));
  const start = script && !script.endsWith("\n") ? `${script}\n` : script;
  const line = `${part} = box(${[wide, thick, high].map(text).join(", ")}, at=(${at.join(", ")}))`;
  return { script: paintImage(`${start}${line}\n`, part, { file, size: [wide, high], faces: "front" })!, part, fills: { min, max } };
}

/** Beside the scene and on its ground, for a shape as wide as this. */
const placeFor = (width: number, scene: Box | null) => ({
  left: scene ? scene.max[0] + width / 4 : -width / 2,
  middle: scene ? (scene.min[1] + scene.max[1]) / 2 : 0,
  ground: scene ? scene.min[2] : 0,
});

/** What it fills in its place. */
function placed({ min, max }: Box, factor: number, scene: Box | null): Box {
  const [width, depth, height] = max.map((value, i) => (value - min[i]) * factor);
  const { left, middle, ground } = placeFor(width, scene);
  return { min: [left, middle - depth / 2, ground], max: [left + width, middle + depth / 2, ground + height] };
}

/** For a shape that can still be turned: whatever its height is, it stays in its place. */
function align({ min, max }: Box, factor: number, scene: Box | null): string {
  const { left, middle, ground } = placeFor((max[0] - min[0]) * factor, scene);
  // With quotes, because a script can have an `x` of its own.
  return ` | align("x", "min", ${text(left)}) | align("y", "center", ${text(middle)}) | align_z0(${text(ground)})`;
}

/** For a shape that already has its size and stands. */
function move({ min, max }: Box, factor: number, scene: Box | null): string {
  const width = (max[0] - min[0]) * factor;
  const { left, middle, ground } = placeFor(width, scene);
  const by: Vec3 = [left - min[0] * factor, middle - ((min[1] + max[1]) / 2) * factor, ground - min[2] * factor];
  const short = by.map((value) => (Math.abs(value) < width * 1e-4 ? 0 : Number(value.toPrecision(5))));
  return short.some(Boolean) ? ` | move(${short.map(text).join(", ")})` : "";
}

/** What all of them fill. `null` when there are none. */
export const around = (boxes: readonly Box[]): Box | null =>
  boxes.length ? { min: [0, 1, 2].map((i) => Math.min(...boxes.map(({ min }) => min[i]))) as Vec3, max: [0, 1, 2].map((i) => Math.max(...boxes.map(({ max }) => max[i]))) as Vec3 } : null;

const tidy = (value: number, size: number) => (Math.abs(value) < size * 1e-4 ? 0 : value);
const largest = ({ min, max }: Box) => Math.max(...max.map((value, i) => value - min[i])) || 1;

/** 1, 2 or 5 times a power of ten, which a person reads at once. */
function round(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  const [step] = [5, 2, 1].filter((one) => one * power <= value * (1 + 1e-9));
  return Number((step * power).toPrecision(1));
}
const text = (value: number) => {
  const short = Number(value.toPrecision(5));
  return String(short).includes("e") ? short.toFixed(12).replace(/0+$/, "") : String(short);
};
