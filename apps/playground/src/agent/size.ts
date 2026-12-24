import type Anthropic from "@anthropic-ai/sdk";

/** What a conversation weighs. */
export interface Size {
  /** Bytes of everything but the images. */
  text: number;
  images: number;
  /** Bytes of everything. */
  bytes: number;
}

const encoder = new TextEncoder();
const bytes = (value: string) => encoder.encode(value).length;

export function sizeOf(messages: Anthropic.MessageParam[]): Size {
  let images = 0;
  const text = JSON.stringify(messages, (key, value) => {
    if (value?.type !== "image") return value;
    images++;
    return key;
  });
  return { text: bytes(text), images, bytes: bytes(JSON.stringify(messages)) };
}

export const fits = (size: Size, limits: Size, share = 1): boolean => (Object.keys(limits) as (keyof Size)[]).every((name) => size[name] <= limits[name] * share);
