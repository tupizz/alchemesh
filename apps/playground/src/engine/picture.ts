import type { Picture } from "./types.ts";

/** The free trial takes 180,000 bytes for a whole conversation, so no picture may be too heavy. */
const HEAVY = 45_000;
/** What to give up, in this order, until a picture is light enough. */
const TRIES = [
  { quality: 0.85, scale: 1 },
  { quality: 0.6, scale: 1 },
  { quality: 0.6, scale: 0.7 },
  { quality: 0.5, scale: 0.5 },
];
/** Smallest first. A browser that cannot write a type answers with PNG. */
const TYPES = ["image/webp", "image/jpeg"] as const;

/** A model reads the same in a picture that weighs a fraction of the engine's PNG. */
export async function lighten(png: Uint8Array<ArrayBuffer>): Promise<Picture> {
  const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return toPicture(canvas);
}

/** A picture that no model gets may weigh what it needs. */
export async function toPicture(canvas: OffscreenCanvas, most = HEAVY): Promise<Picture> {
  const made = async (type: Picture["type"], blob: Blob) => ({ type, bytes: new Uint8Array(await blob.arrayBuffer()) });
  for (const type of TYPES) {
    for (const { quality, scale } of TRIES) {
      const blob = await resized(canvas, scale).convertToBlob({ type, quality });
      if (blob.type !== type) break;
      if (blob.size <= most || scale === TRIES.at(-1)!.scale) return made(type, blob);
    }
  }
  return made("image/png", await canvas.convertToBlob());
}

function resized(canvas: OffscreenCanvas, scale: number): OffscreenCanvas {
  if (scale === 1) return canvas;
  const small = new OffscreenCanvas(canvas.width * scale, canvas.height * scale);
  small.getContext("2d")!.drawImage(canvas, 0, 0, small.width, small.height);
  return small;
}
