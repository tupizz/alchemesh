/** The files that a script can use: what they are, and what they are called. */

export type Kind = "model" | "drawing" | "font";

const ENDINGS: Record<Kind, string[]> = {
  model: ["glb", "gltf", "obj", "stl", "3mf", "ply", "off", "usda", "usdz", "dae", "amf", "x3d", "wrl", "fbx", "vox"],
  drawing: ["svg", "dxf"],
  font: ["ttf"],
};
/** Their numbers say nothing about how large a thing is. */
const WITHOUT_UNIT = ["obj", "stl", "ply", "off", "vox", ...ENDINGS.drawing];
/** What a glTF can have in files of their own. */
const BESIDE = ["bin", "png", "jpg", "jpeg", "webp"];
const KINDS = new Map(Object.entries(ENDINGS).flatMap(([kind, endings]) => endings.map((ending) => [ending, kind as Kind])));

/** What an input for files offers. */
export const ACCEPTED = [...KINDS.keys(), ...BESIDE].map((ending) => `.${ending}`).join(",");

const endingOf = (name: string) => /.\.([^.]+)$/.exec(name)?.[1].toLowerCase();

/** The most that the engine reads. */
export const LARGEST_FILE = 32 * 2 ** 20;
export const TOO_LARGE = `this file has more than ${LARGEST_FILE / 2 ** 20} MB.`;

/** `null` when no script can use it. */
export const kindOf = (name: string): Kind | null => KINDS.get(endingOf(name) ?? "") ?? null;

/** Whether the file, or the rules of its format, say which way is up. An OBJ of most programs is made with Y up, and nothing in it says so. */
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

/**
 * How many files the engine in `wasm/` keeps. When it gets one more it forgets another, says nothing,
 * and the scene breaks. This is a fault of that build and no limit that the page wants: `unit/files`
 * fails with the first build that keeps them all, and then this and `NoRoom` go.
 */
export const ENGINE_KEEPS = 32;

/** The engine would forget a file for this one. */
export class NoRoom extends Error {}

/** The files that the script asks for and this page does not have. The first text of `text3d` is what it says. */
export function missingFrom(script: string, files: ReadonlyMap<string, unknown>): string[] {
  const strings = [...script.matchAll(/#[^\n]*|\btext3d\(\s*(?:"[^"\n]*"|'[^'\n]*')|"([^"\n]*)"|'([^'\n]*)'/g)].map(([, double, single]) => double ?? single ?? "");
  return [...new Set(strings)].filter((text) => kindOf(text) && !files.has(text));
}
