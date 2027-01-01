/** The images of the materials, on their way from a file to the card. */
import { ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, MirroredRepeatWrapping, RepeatWrapping, SRGBColorSpace, Texture } from "three";
import type { Image, MaterialImage } from "../engine/types.ts";

/** More points than this along a side make the page stop while they go to the card, and nobody sees them. */
const MOST = 4096;
const WRAPS = new Map([
  [33071, ClampToEdgeWrapping],
  [33648, MirroredRepeatWrapping],
] as const);
const wrapOf = (number: number) => WRAPS.get(number as 33071) ?? RepeatWrapping;

interface Kept {
  bitmap: ImageBitmap | null;
  /** One for each combination of wrap mode and colour space. */
  textures: Map<string, Texture>;
}

export class Images {
  #kept = new Map<string, Kept>();
  #arrives: () => void;
  #isOver = false;

  /** `arrives` hears that an image can be drawn now. */
  constructor(arrives: () => void) {
    this.#arrives = arrives;
  }

  /** The browser reads them beside the page, which goes on. */
  take(images: readonly Image[]): void {
    for (const { id, type, bytes } of images) {
      const kept: Kept = { bitmap: null, textures: new Map() };
      this.#kept.get(id)?.bitmap?.close();
      this.#kept.set(id, kept);
      void read(new Blob([bytes], { type })).then(
        (bitmap) => {
          if (this.#isOver || this.#kept.get(id) !== kept) return bitmap.close();
          kept.bitmap = bitmap;
          this.#arrives();
        },
        // It stays grey, as one that the page does not have.
        () => {},
      );
    }
  }

  /** `null` until it can be drawn. */
  get({ id, wrap }: MaterialImage, space: string = SRGBColorSpace): Texture | null {
    const kept = this.#kept.get(id);
    if (!kept?.bitmap) return null;
    const key = wrap.join() + space;
    let texture = kept.textures.get(key);
    if (!texture) {
      texture = new Texture(kept.bitmap, undefined, wrapOf(wrap[0]), wrapOf(wrap[1]), LinearFilter, LinearMipmapLinearFilter);
      // The coordinates start at the top, as the points of the image do.
      texture.flipY = false;
      texture.colorSpace = space;
      texture.anisotropy = 8;
      texture.needsUpdate = true;
      kept.textures.set(key, texture);
    }
    return texture;
  }

  /** Lets go of all but these. */
  keep(used: ReadonlySet<string>): void {
    for (const [id, kept] of this.#kept) {
      if (used.has(id)) continue;
      for (const texture of kept.textures.values()) texture.dispose();
      kept.bitmap?.close();
      this.#kept.delete(id);
    }
  }

  dispose(): void {
    this.#isOver = true;
    this.keep(new Set());
  }
}

async function read(file: Blob): Promise<ImageBitmap> {
  const options = { colorSpaceConversion: "none", premultiplyAlpha: "none" } as const;
  const bitmap = await createImageBitmap(file, options);
  const { width, height } = bitmap;
  const by = MOST / Math.max(width, height);
  if (by >= 1) return bitmap;
  bitmap.close();
  return createImageBitmap(file, { ...options, resizeWidth: Math.round(width * by), resizeHeight: Math.round(height * by), resizeQuality: "high" });
}
