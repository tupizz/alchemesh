/** Writes the lines that put a file in the scene, as a person would. */
import type { Box, Vec3 } from "../engine/types.ts";
import { freeName } from "../language/names.ts";
import type { Table } from "./table.ts";

/** A file, and what is known about what it holds. */
export type Dropped = { kind: "model" | "drawing" | "font"; name: string; box: Box } | { kind: "table"; name: string; table: Table };

/** A size that somebody chose is not changed. One further than this from the scene is a file without a unit. */
const SMALL = 1 / 20;
const LARGE = 3;
/** What a file fills when its own size says nothing. */
const SHARE = 0.5;

export function write(script: string, file: Dropped, scene: Box | null): { script: string; part: string } {
  const part = freeName(script, file.name.replace(/\.[^.]+$/, ""), file.kind);
  const start = script && !script.endsWith("\n") ? `${script}\n` : script;
  return { script: `${start}${file.kind === "table" ? bars(script, part, file, scene) : shape(part, file, scene)}\n`, part };
}

function shape(part: string, { kind, name, box }: Extract<Dropped, { box: Box }>, scene: Box | null): string {
  const size = largest(box);
  const room = scene ? largest(scene) : 1;
  if (kind === "font") {
    // It was measured with letters of 1.
    const height = round((room * SHARE) / size);
    return `${part} = text3d("Text", ${text(height)}, ${text(round(height / 5))}, "${name}")${move(box, height, scene)}`;
  }
  const isLost = kind === "drawing" || !scene ? size > room * LARGE || size < room * SMALL : size > room * 1000 || size < room / 1000;
  const factor = isLost && !(kind === "model" && !scene) ? round((room * SHARE) / size) : 1;
  return `${part} = load("${name}")${factor === 1 ? "" : ` | scale(${text(factor)})`}${move(box, factor, scene)}`;
}

function bars(script: string, part: string, { name, table }: Extract<Dropped, { table: Table }>, scene: Box | null): string {
  const { column, values, hasNames } = table;
  const room = scene ? largest(scene) : 1;
  const step = round(room / Math.max(values.length, 4));
  const height = round((room * SHARE) / (Math.max(...values.map(Math.abs)) || 1));
  // The first bar is around zero. The ground is where a value of zero is.
  const base: Box = { min: [-step * 0.4, -step * 0.4, 0], max: [step * (values.length - 0.6), step * 0.4, 0] };
  const rows = freeName(script, `_${part}`, "rows");
  const value = `${rows}[i][${column}]`;
  return [
    `${rows} = load_csv("${name}"${hasNames ? ", header=true" : ""})`,
    `${part} = union([`,
    `  box(${text(step * 0.8)}, ${text(step * 0.8)}, abs(${value})*${text(height)} + ${text(round(room / 1000))}, at=(i*${text(step)}, 0, ${value}*${text(height / 2)}))`,
    `  for i in range(len(${rows}))`,
    `])${move(base, 1, scene)}`,
  ].join("\n");
}

/** Beside the scene and on its ground, once the shape has its size. */
function move({ min, max }: Box, factor: number, scene: Box | null): string {
  const [ground, middle] = scene ? [scene.min[2], (scene.min[1] + scene.max[1]) / 2] : [0, 0];
  const width = (max[0] - min[0]) * factor;
  const left = scene ? scene.max[0] + width / 4 : -width / 2;
  const by: Vec3 = [left - min[0] * factor, middle - ((min[1] + max[1]) / 2) * factor, ground - min[2] * factor];
  const short = by.map((value) => (Math.abs(value) < width * 1e-4 ? 0 : Number(value.toPrecision(5))));
  return short.some(Boolean) ? ` | move(${short.map(text).join(", ")})` : "";
}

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
