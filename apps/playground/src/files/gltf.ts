/** A glTF can have its numbers and pictures in files beside it. The engine reads one file, so they go into it. */
import { LARGEST_FILE, TOO_LARGE } from "./files.ts";

/** A file that nobody can use, and what the person reads about it. */
export interface Refused {
  name: string;
  why: string;
}

interface Outside {
  uri: string;
}

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

/** Puts what belongs together into one file each. What belongs to no glTF comes back as it is. */
export async function whole(files: readonly File[]): Promise<{ files: File[]; refused: Refused[] }> {
  const named = new Map(files.map((file) => [file.name.normalize("NFC"), file]));
  const inside = new Set<File>();
  const refused: Refused[] = [];
  const done = await Promise.all(
    files.map(async (file) => {
      try {
        return /\.gltf$/i.test(file.name) ? await fill(file, named, inside) : file;
      } catch (error) {
        refused.push({ name: file.name, why: (error as Error).message });
        return null;
      }
    }),
  );
  return { files: done.filter((file, i) => file !== null && !inside.has(files[i])) as File[], refused };
}

/** The same glTF with its other files in it. Fails with why that cannot be. */
async function fill(file: File, named: ReadonlyMap<string, File>, inside: Set<File>): Promise<File> {
  if (file.size > LARGEST_FILE) throw new Error(TOO_LARGE);
  const gltf = parse(await file.text());
  const outside = gltf ? [gltf.buffers, gltf.images].flatMap(outsideOf) : [];
  if (!outside.length) return file;
  const needs = outside.map(({ uri }) => nameIn(uri));
  const others = needs.map((name) => named.get(name));
  for (const other of others) if (other) inside.add(other);
  const missing = [...new Set(needs.filter((_, i) => !others[i]))];
  if (missing.length) throw new Error(`it needs ${missing.join(", ")}. Drop them together.`);
  // Before any of them is read. Three bytes are four letters.
  if (others.reduce((sum, other) => sum + (other!.size * 4) / 3, file.size) > LARGEST_FILE) throw new Error(TOO_LARGE);
  for (const [i, one] of outside.entries()) one.uri = await toData(others[i]!);
  return new File([JSON.stringify(gltf)], file.name);
}

/** `null` when it is not even JSON. The engine says best what is wrong with a glTF. */
function parse(text: string): { buffers?: unknown; images?: unknown } | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** What of a list is in files of its own. Somebody else wrote the list, so anything can be in it. */
const outsideOf = (list: unknown): Outside[] =>
  Array.isArray(list) ? list.filter((one): one is Outside => typeof one?.uri === "string" && one.uri !== "" && !one.uri.startsWith("data:")) : [];

/** Whoever drops files drops no folders. */
function nameIn(uri: string): string {
  const name = uri.split(/[\\/]/).at(-1)!;
  try {
    return decodeURIComponent(name).normalize("NFC");
  } catch {
    return name;
  }
}

async function toData(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const parts: string[] = [];
  // A function takes only so many arguments, and three bytes are four letters.
  for (let at = 0; at < bytes.length; at += 0x6000) parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + 0x6000))));
  return `data:${TYPES[file.name.split(".").at(-1)!.toLowerCase()] ?? "application/octet-stream"};base64,${parts.join("")}`;
}
