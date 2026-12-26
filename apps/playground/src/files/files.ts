/** The files that a script can use: what they are, and what they are called. */

export type Kind = "model" | "drawing" | "font" | "table";

const ENDINGS: Record<Kind, string[]> = {
  model: ["glb", "gltf", "obj", "stl", "3mf", "ply", "off", "usda", "usdz", "dae", "amf", "x3d", "wrl", "fbx", "vox"],
  drawing: ["svg", "dxf"],
  font: ["ttf"],
  table: ["csv", "tsv"],
};
const KINDS = new Map(Object.entries(ENDINGS).flatMap(([kind, endings]) => endings.map((ending) => [ending, kind as Kind])));

/** What an input for files offers. */
export const ACCEPTED = [...KINDS.keys()].map((ending) => `.${ending}`).join(",");

const endingOf = (name: string) => /.\.([^.]+)$/.exec(name)?.[1].toLowerCase();

/** `null` when no script can use it. */
export const kindOf = (name: string): Kind | null => KINDS.get(endingOf(name) ?? "") ?? null;

/** What the script calls the file. Another file with the same name keeps it. */
export function nameFor(name: string, bytes: Uint8Array, files: ReadonlyMap<string, Uint8Array>): string {
  const plain = name.replace(/["'\\/#\p{Cc}]/gu, "-");
  const [, base, ending] = /^(.*)(\.[^.]+)$/s.exec(plain) ?? [null, plain, ""];
  let next = plain;
  for (let i = 2; files.has(next) && !isSame(files.get(next)!, bytes); i++) next = `${base}-${i}${ending}`;
  return next;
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

/** The files that the script asks for and this page does not have. */
export function missingFrom(script: string, files: ReadonlyMap<string, unknown>): string[] {
  const strings = [...script.matchAll(/#[^\n]*|"([^"\n]*)"|'([^'\n]*)'/g)].map(([, double, single]) => double ?? single ?? "");
  return [...new Set(strings)].filter((text) => kindOf(text) && !files.has(text));
}
