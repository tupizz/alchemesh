/** The files that a script can use: what they are, and what they are called. */

/** What has a shape of its own. */
export type ShapeKind = "model" | "drawing" | "font";
export type Kind = ShapeKind | "table" | "image";

const ENDINGS: Record<Kind, string[]> = {
  model: ["glb", "gltf", "obj", "stl", "3mf", "ply", "off", "usda", "usdz", "dae", "amf", "x3d", "wrl", "fbx", "vox"],
  drawing: ["svg", "dxf"],
  font: ["ttf"],
  table: ["csv"],
  image: ["png", "jpg", "jpeg"],
};
/** Their numbers say nothing about how large a thing is. */
const WITHOUT_UNIT = ["obj", "stl", "ply", "off", "vox", ...ENDINGS.drawing];
/** What a glTF can have in files of their own. */
const BESIDE = ["bin", "webp"];
const KINDS = new Map(Object.entries(ENDINGS).flatMap(([kind, endings]) => endings.map((ending) => [ending, kind as Kind])));

/** What an input for files offers. */
export const ACCEPTED = [...KINDS.keys(), ...BESIDE].map((ending) => `.${ending}`).join(",");

const endingOf = (name: string) => /.\.([^.]+)$/.exec(name)?.[1].toLowerCase();

/** The most that the page keeps in the browser, and gives to the engine. */
export const LARGEST_FILE = 32 * 2 ** 20;
export const TOO_LARGE = `this file has more than ${LARGEST_FILE / 2 ** 20} MB.`;

/** `null` when no script can use it. */
export const kindOf = (name: string): Kind | null => KINDS.get(endingOf(name) ?? "") ?? null;

/** Whether the file, or the rules of its format, say which way is up. An OBJ does not, and the most that it says is which program made it. */
export const saysUp = (name: string): boolean => endingOf(name) !== "obj";

/** Whether the file says how large the thing in it is. */
export const hasUnit = (name: string): boolean => !WITHOUT_UNIT.includes(endingOf(name) ?? "");

/** A Mac writes an accent apart from its letter, and other systems do not. */
const toPlain = (name: string) => name.normalize("NFC").replace(/["'\\/#\p{Cc}]/gu, "-");
const lastOf = (path: string) => path.split(/[\\/]/).at(-1)!;

/**
 * What the script calls the file. Another file with the same name keeps it. A name that the script
 * waits for comes first: another page can have found it in the same way, or a computer had a folder in it.
 */
export function nameFor(name: string, bytes: Uint8Array, files: ReadonlyMap<string, Uint8Array>, wanted: readonly string[] = []): string {
  const plain = toPlain(name);
  const [, base, ending] = /^(.*)(\.[^.]+)$/s.exec(plain) ?? [null, plain, ""];
  let next = plain;
  for (let i = 2; files.has(next) && !isSame(files.get(next)!, bytes); i++) next = `${base}-${i}${ending}`;
  return wanted.find((one) => toPlain(lastOf(one)) === next) ?? next;
}

const isSame = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);

/** The files that the script asks for and this page does not have. The first text of `text3d` is what it says. */
export function missingFrom(script: string, files: ReadonlyMap<string, unknown>): string[] {
  const strings = [...script.matchAll(/#[^\n]*|\btext3d\(\s*(?:"[^"\n]*"|'[^'\n]*')|"([^"\n]*)"|'([^'\n]*)'/g)].map(([, double, single]) => double ?? single ?? "");
  return [...new Set(strings)].filter((text) => kindOf(text) && !files.has(text));
}
