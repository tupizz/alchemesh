/** A link that carries the whole script after `#`, a part of the address that browsers never send. */
import type { Pose, Shading } from "../viewer/viewer.ts";

const PREFIX = "#s=";
/** Comes after the script, so a link without it is one of before, or of another program. */
const VIEW = "&view=";
/** Far more than a script, and far less than a file made to fill the memory. */
const LONGEST = 400_000;
/** Straight above or below. */
const STEEPEST = Math.PI / 2;
/** What five digits can add to it: a link says 1.5708. */
const ROUNDING = 5e-5;

/** How a scene was on the screen of whoever made the link. */
export interface Seen {
  /** `null` shows all of the scene. */
  pose: Pose | null;
  shading: Shading;
  hidden: string[];
}

export const isLink = (hash: string): boolean => hash.startsWith(PREFIX);

export async function toLink(script: string, page: string, seen?: Seen): Promise<string> {
  // Five digits are finer than a screen, and keep the link short.
  const view = seen && JSON.stringify(seen, (_, value) => (typeof value === "number" ? Number(value.toPrecision(5)) : value));
  return `${page.split("#")[0]}${PREFIX}${await pack(script)}${view ? `${VIEW}${await pack(view)}` : ""}`;
}

/** `null` when the address carries no script. Fails when it carries one that cannot be read. */
export async function fromHash(hash: string): Promise<{ script: string; seen: Seen | null } | null> {
  if (!isLink(hash)) return null;
  const [script, view] = hash.slice(PREFIX.length).split(VIEW);
  // Without its view the scene is still the scene.
  return { script: await unpack(script), seen: view ? await unpack(view).then(toSeen).catch(() => null) : null };
}

const SHADINGS: readonly Shading[] = ["material", "solid", "wire"];

/** Anybody can make a link, so nothing in it is taken for granted. */
function toSeen(text: string): Seen | null {
  const said = JSON.parse(text);
  if (typeof said !== "object" || !said) return null;
  return {
    pose: toPose(said.pose),
    shading: SHADINGS.includes(said.shading) ? said.shading : "material",
    hidden: Array.isArray(said.hidden) ? said.hidden.filter((part: unknown) => typeof part === "string") : [],
  };
}

function toPose(said: Partial<Pose> | null | undefined): Pose | null {
  const { yaw, pitch, distance, target, isOrthographic } = said ?? {};
  const numbers = [yaw, pitch, distance, ...(Array.isArray(target) ? target : [])];
  if (numbers.length !== 6 || !numbers.every(Number.isFinite) || distance! <= 0 || Math.abs(pitch!) > STEEPEST + ROUNDING) return null;
  return { yaw: yaw!, pitch: Math.max(-STEEPEST, Math.min(STEEPEST, pitch!)), distance: distance!, target: target!, isOrthographic: isOrthographic === true };
}

async function pack(text: string): Promise<string> {
  const packed = await pipe(new TextEncoder().encode(text), new CompressionStream("deflate-raw"));
  const base64 = btoa(Array.from(packed, (byte) => String.fromCharCode(byte)).join(""));
  return base64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function unpack(text: string): Promise<string> {
  const packed = Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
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
