import type { Picture } from "./types.ts";

/** Smallest first. A browser that cannot write a type answers with PNG. */
const TYPES = ["image/webp", "image/jpeg"] as const;

/** A model reads the same in a picture that weighs a fraction of the engine's PNG. */
export async function lighten(png: Uint8Array<ArrayBuffer>): Promise<Picture> {
  const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  for (const type of TYPES) {
    const blob = await canvas.convertToBlob({ type, quality: 0.85 });
    if (blob.type === type) return { type, bytes: new Uint8Array(await blob.arrayBuffer()) };
  }
  return { type: "image/png", bytes: png };
}
