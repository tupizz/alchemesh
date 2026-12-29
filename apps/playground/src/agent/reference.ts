/** The pictures that a person sends to say what they want. */
import type Anthropic from "@anthropic-ai/sdk";
import type { Picture } from "../engine/types.ts";
import { base64 } from "./base64.ts";
import { SHARED } from "../trial/limits.ts";

/** One picture, ready in each size that somebody takes, so that a message never waits for it. */
export interface Reference {
  full: Picture;
  /** For the free trial: the first is for a picture alone, the next for one of two, and so on. */
  shares: readonly Picture[];
}

/** What a model gets of them. */
export interface Taken {
  /** The last ones stay. */
  most: number;
  of: (reference: Reference, count: number) => Picture;
}

/** With 250,000 bytes for each, half of a long conversation is left for the work. */
export const ALL_REFERENCES: Taken = { most: 8, of: ({ full }) => full };
export const TRIAL_REFERENCES: Taken = { most: SHARED.pictures, of: ({ shares }, count) => shares[count - 1] };

/** The instructions stand beside the pictures, so a conversation without any has none of them. */
const ABOUT = `<reference>
What the person wants it to be like: match the proportions, shapes and colours of what they ask for. It is no file, so it cannot be a texture. If they want it on a part, tell them to drop it there.
</reference>`;

export function toBlocks(references: readonly Reference[], { of }: Taken, count = references.length): (Anthropic.TextBlockParam | Anthropic.ImageBlockParam)[] {
  if (!references.length) return [];
  const images = references.map((reference) => {
    const { type, bytes } = of(reference, count);
    return { type: "image" as const, source: { type: "base64" as const, media_type: type, data: base64(bytes) } };
  });
  return [{ type: "text", text: ABOUT }, ...images];
}
