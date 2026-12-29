/**
 * Makes a picture that somebody has ready for a model: small enough for each way to connect, and
 * drawn anew, so that nothing goes along that the camera wrote into the file, such as the place.
 */
import type { Reference } from "../agent/reference.ts";
import type { Picture } from "../engine/types.ts";
import { SHARED } from "../trial/limits.ts";

const TYPES = ["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"];
export const PICTURES = TYPES.join();
/** The browser gives no type to a kind that it does not know. */
const HEIC = /\.hei[cf]$/i;
export const isPicture = ({ type, name }: File): boolean => TYPES.includes(type) || HEIC.test(name);

const MOST_BYTES = 60_000_000;
/** Four bytes each while it is open. The largest that phones make by default have 50 million. */
const MOST_POINTS = 100_000_000;
/** A model makes a larger one smaller before it looks. */
const SIDE = 1568;
const FULL_BYTES = 250_000;
/** What to give up, in this order, until a picture is light enough. Shapes need points more than they need clean ones. */
const TRIES = [[SIDE, 0.85], [SIDE, 0.7], [1280, 0.7], [1024, 0.7], [1024, 0.55], [768, 0.6], [768, 0.45], [640, 0.45], [512, 0.45], [384, 0.4], [256, 0.4]] as const;

/** Fails in words for a person. */
export async function toReference(file: File): Promise<Reference> {
  if (!isPicture(file)) throw new Error(`${file.name} is no picture. Use a PNG, a JPEG or a WebP.`);
  if (file.size > MOST_BYTES) throw new Error(`${file.name} is too large. A picture can have ${MOST_BYTES / 1e6} MB.`);
  const image = await open(file);
  if (image.naturalWidth * image.naturalHeight > MOST_POINTS) throw new Error(`${file.name} is too large: ${image.naturalWidth} × ${image.naturalHeight} points.`);
  const lighter = await scaled(image);
  const shares = [];
  for (let count = 1; count <= SHARED.pictures; count++) shares.push(await lighter(SHARED.bytes / count));
  return { full: await lighter(FULL_BYTES), shares };
}

async function open(file: File): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    return image;
  } catch {
    const isHeic = file.type.startsWith("image/hei") || HEIC.test(file.name);
    throw new Error(isHeic ? `This browser cannot open HEIC. Save ${file.name} as a JPEG and add that.` : `${file.name} cannot be opened. The file may be damaged.`);
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

/** Gives the best picture under a number of bytes. */
async function scaled(image: HTMLImageElement): Promise<(most: number) => Promise<Picture>> {
  const { naturalWidth: width, naturalHeight: height } = image;
  const made = new Map<string, Promise<Blob>>();
  // Not every browser can write WebP, and one that cannot answers with PNG.
  const type = (await new OffscreenCanvas(1, 1).convertToBlob({ type: "image/webp" }).catch(() => null))?.type === "image/webp" ? "image/webp" : "image/jpeg";
  const make = (side: number, quality: number) => {
    const scale = Math.min(1, side / Math.max(width, height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const paper = canvas.getContext("2d")!;
    // A JPEG has black where nothing is.
    paper.fillStyle = "#fff";
    paper.fillRect(0, 0, canvas.width, canvas.height);
    paper.imageSmoothingQuality = "high";
    paper.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.convertToBlob({ type, quality });
  };
  return async (most) => {
    let blob: Blob;
    for (const [side, quality] of TRIES) {
      const key = `${side} ${quality}`;
      made.set(key, made.get(key) ?? make(side, quality));
      blob = await made.get(key)!;
      if (blob.size <= most) break;
    }
    return { type, bytes: new Uint8Array(await blob!.arrayBuffer()) };
  };
}
