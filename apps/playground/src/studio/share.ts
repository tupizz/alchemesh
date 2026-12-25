/** A link that carries the whole script after `#`, a part of the address that browsers never send. */
const PREFIX = "#s=";
/** Far more than a script, and far less than a file made to fill the memory. */
const LONGEST = 400_000;

export const isLink = (hash: string): boolean => hash.startsWith(PREFIX);

export async function toLink(script: string, page: string): Promise<string> {
  const packed = await pipe(new TextEncoder().encode(script), new CompressionStream("deflate-raw"));
  const base64 = btoa(Array.from(packed, (byte) => String.fromCharCode(byte)).join(""));
  return `${page.split("#")[0]}${PREFIX}${base64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
}

/** `null` when the address carries no script. Fails when it carries one that cannot be read. */
export async function fromHash(hash: string): Promise<string | null> {
  if (!isLink(hash)) return null;
  const base64 = hash.slice(PREFIX.length).replaceAll("-", "+").replaceAll("_", "/");
  const packed = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(await pipe(packed, new DecompressionStream("deflate-raw")));
}

async function pipe(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const chunks: number[] = [];
  const reader = new Blob([bytes]).stream().pipeThrough(through).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return Uint8Array.from(chunks);
    if (chunks.length + value.length > LONGEST) throw new Error("The script is too long for a link.");
    for (const byte of value) chunks.push(byte);
  }
}
