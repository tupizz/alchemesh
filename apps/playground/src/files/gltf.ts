/** A glTF can have its numbers and pictures in files beside it. The engine reads one file, so they go into it. */

/** A glTF that came without some of its files. */
export interface Lost {
  name: string;
  needs: string[];
}

interface Outside {
  uri?: string;
}

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

/** Puts what belongs together into one file each. What belongs to no glTF comes back as it is. */
export async function whole(files: readonly File[]): Promise<{ files: File[]; lost: Lost[] }> {
  const named = new Map(files.map((file) => [file.name.normalize("NFC"), file]));
  const inside = new Set<File>();
  const lost: Lost[] = [];
  const done = await Promise.all(
    files.map(async (file) => {
      if (!/\.gltf$/i.test(file.name)) return file;
      const gltf = parse(await file.text());
      const outside = [...(gltf?.buffers ?? []), ...(gltf?.images ?? [])].filter(({ uri }) => uri && !uri.startsWith("data:"));
      if (!outside.length) return file;
      const needs = outside.map(({ uri }) => nameIn(uri!));
      const missing = [...new Set(needs.filter((name) => !named.has(name)))];
      if (missing.length) {
        lost.push({ name: file.name, needs: missing });
        return null;
      }
      for (const [i, one] of outside.entries()) {
        const other = named.get(needs[i])!;
        inside.add(other);
        one.uri = await toData(other);
      }
      return new File([JSON.stringify(gltf)], file.name);
    }),
  );
  return { files: done.filter((file, i) => file !== null && !inside.has(files[i])) as File[], lost };
}

/** `null` when it is no glTF, which the engine says better. */
function parse(text: string): { buffers?: Outside[]; images?: Outside[] } | null {
  try {
    const gltf = JSON.parse(text);
    return Array.isArray(gltf?.buffers ?? []) && Array.isArray(gltf?.images ?? []) ? gltf : null;
  } catch {
    return null;
  }
}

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
