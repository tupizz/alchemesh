/** Puts an image on a part by writing its statement: `box_uv` says how large it is, and `mat` which one. */
import { facesOf, insert, makerOf, PAINT, paintsAll, splice, stepsOf, write } from "./change.ts";
import { copiedIn, setNameIn } from "./copies.ts";
import { TEXTURES } from "./coat.ts";
import { materialNamed, PATTERNED } from "./material.ts";
import { type Argument, call, closing, NUMBER, type Step, tuple } from "./reading.ts";

export interface Image {
  file: string;
  /** How wide and how high one image is, in the unit of the script. */
  size: readonly [number, number];
  /** Only these faces, and each time the whole image on them. */
  faces?: string;
  /** A clear background leaves the colour of the part visible. */
  label?: boolean;
  /** Whether the evaluated material put its own drawing on the part. */
  patterned?: boolean;
}

const textureOf = (step: Step) => step.args.find(({ name }) => name !== null && TEXTURES.has(name));
const wordOf = (argument: Argument | undefined) => argument?.text.replace(/^["']|["']$/g, "");
/** An image file, and no pattern such as `texture="brick"`. A label takes its place, because a label on top would lose the paint under it. */
const isFile = (texture: Argument | undefined): boolean => !!texture && (texture.name === "label" || !PATTERNED.has(materialNamed(wordOf(texture)!) ?? ""));
const isMaterial = ({ name }: Step) => name === "mat" || name === "material";
const sizeText = ([width, height]: readonly [number, number]) => (write(width) === write(height) ? write(width) : `(${write(width)}, ${write(height)})`);

/** `null` when no statement makes the part. */
export function paintImage(script: string, part: string, image: Image): string | null {
  const read = (text: string) => stepsOf(text, makerOf(text, part));
  const steps = read(script);
  if (!steps) return null;
  if (image.faces) return paintFaces(script, steps, image, image.faces);
  const last = steps.findLastIndex(paintsAll);
  // The label belongs just above its paint and below the colours of individual faces.
  const add = last < 0 || (image.label && !isFile(textureOf(steps[last])));
  const at = last < 0 ? topOf(steps) : last + 1;
  const text = add ? insert(script, steps, at, material(image)) : give(script, steps[last], image);
  return measureOut(text, read(text)!, image);
}

/** The step where those start that paint only faces, up to the end. */
function topOf(steps: Step[]): number {
  let top = steps.length;
  while (top > 1 && (facesOf(steps[top - 1].args) && (PAINT.has(steps[top - 1].name ?? "") || steps[top - 1].name === "box_uv"))) top--;
  return top;
}

function material({ file, faces, label }: Image): string {
  const image = label ? `label="${file}"` : `"${file.replace(/\.[^.]+$/, "")}", texture="${file}", roughness=0.9`;
  return `mat(${image}${faces ? `, faces="${faces}"` : ""})`;
}

/** The same material with the image. A colour would tint it. */
function give(script: string, step: Step, image: Image): string {
  if (!isMaterial(step)) return splice(script, step, material(image));
  const texture = textureOf(step);
  if (texture?.name === "label" && !image.label) return splice(script, step, material(image));
  if (texture) return splice(script, texture, `"${image.file}"`);
  const { args } = step;
  const word = `texture="${image.file}"`;
  const color = args.find(({ name }) => name === "color");
  if (color) return splice(script, { from: color.start, to: color.to }, word);
  const places = args.filter(({ name }) => name === null);
  const end = { from: step.to - 1, to: step.to - 1 };
  const text = splice(script, end, `${args.length ? ", " : ""}${word}`);
  // White is no tint, and the numbers after it keep their places.
  return places[1] ? splice(text, places[1], "(1, 1, 1)") : text;
}

/** After all that gives the part its shape, so that the size is one in the scene. */
function measureOut(script: string, steps: Step[], { size, label, patterned }: Image): string {
  const words = `box_uv(size=${sizeText(size)})`;
  // The engine knows the result of a variable. Without a scene we only
  // know the names written directly in the script.
  const finish = label ? steps.findLastIndex((step) => {
    if (!isMaterial(step) || !paintsAll(step)) return false;
    const texture = textureOf(step);
    if (texture?.name === "label") return false;
    if (patterned !== undefined) return patterned;
    const name = texture ?? step.args.find(({ name }) => name === "name" || name === null);
    if (!name) return false;
    if (!/^["']/.test(name.text)) return true;
    return PATTERNED.has(materialNamed(wordOf(name)!) ?? "");
  }) : -1;
  const mapped = steps.slice(finish + 1);
  const own = mapped.findLast(({ name, args }) => name === "box_uv" && !facesOf(args));
  if (own) return splice(script, own, words);
  if (mapped.some(({ name }) => name === "unwrap")) return script;
  let at = topOf(steps);
  while (!label && at > 1 && paintsAll(steps[at - 1])) at--;
  return insert(script, steps, at, words);
}

function paintFaces(script: string, steps: Step[], image: Image, faces: string): string {
  const own = steps.findLast((step) => paintsAll(step) || wordOf(facesOf(step.args)) === faces && PAINT.has(step.name ?? ""));
  const texture = own && !paintsAll(own) && textureOf(own);
  if (own && texture && (!image.label || isFile(texture))) return give(script, own, image);
  return insert(script, steps, steps.length, `box_uv(rect=(0, 0, 1, 1), faces="${faces}") | ${material(image)}`);
}

const sizeOf = (steps: Step[]) => {
  const step = steps.findLast(({ name, args }) => name === "box_uv" && !facesOf(args));
  return step?.args.find(({ name }) => name === "size");
};
const numberIn = (text: string) => (NUMBER.test(text) ? Number(text) : null);

function sidesOf(script: string, steps: Step[]): [number, number] | null {
  const size = sizeOf(steps);
  if (!size) return null;
  const sides = (tuple(script, size) ?? [size, size]).map(({ from, to }) => numberIn(script.slice(from, to)));
  return sides.length === 2 && sides[0] && sides[1] ? [sides[0], sides[1]] : null;
}

/** The image on the whole part. `width` is `null` when it is no number that a person can change. */
export function imageOn(script: string, part: string): { file: string; width: number | null } | null {
  const steps = stepsOf(script, makerOf(script, part));
  const step = steps?.findLast(paintsAll);
  const texture = step && textureOf(step);
  return texture && /^["']/.test(texture.text) ? { file: wordOf(texture)!, width: sidesOf(script, steps!)?.[0] ?? null } : null;
}

/** Another width, with the same proportion. */
export function widen(script: string, steps: Step[], width: number): string | null {
  const sides = sidesOf(script, steps);
  return sides && width > 0 ? splice(script, sizeOf(steps)!, sizeText([width, (sides[1] * width) / sides[0]])) : null;
}

/** The part that these copies are made from, which gets the image for all of them. `null` when the script paints it on its way to them. */
export function copiedFrom(script: string, copies: string): string | null {
  for (const { index } of script.matchAll(/#[^\n]*|"[^"\n]*"|'[^'\n]*'|\binst\(/g)) {
    if (!script.startsWith("inst(", index)) continue;
    const { args } = call(script, { from: index, to: closing(script, index + "inst(".length, script.length) + 1 });
    const copied = copiedIn(args);
    if (copied && setNameIn(args) === copies) return /^\w+$/.test(copied.text) && makerOf(script, copied.text) ? copied.text : null;
  }
  return null;
}
