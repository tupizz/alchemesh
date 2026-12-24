/** What a visitor may send to the free trial: a conversation, and nothing that costs more than one. */
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

/**
 * The text of a conversation in bytes, which is never less than its tokens, and its images. With the
 * instructions, they stay under the 100,000 tokens where the price is five times as high.
 */
export const MOST_TEXT = 55_000;
export const MOST_IMAGES = 5;
const MOST_BYTES = 200_000;

const text = z.object({ type: z.literal("text"), text: z.string() });
const image = z.object({
  type: z.literal("image"),
  source: z.object({ type: z.literal("base64"), media_type: z.enum(["image/webp", "image/jpeg", "image/png"]), data: z.base64() }),
});
const result = z.object({
  type: z.literal("tool_result"),
  tool_use_id: z.string(),
  is_error: z.boolean().optional(),
  content: z.union([z.string(), z.array(z.union([text, image]))]).optional(),
});
const answer = z.union([
  text,
  z.object({ type: z.literal("thinking"), thinking: z.string(), signature: z.string() }),
  z.object({ type: z.literal("redacted_thinking"), data: z.string() }),
  z.object({ type: z.literal("tool_use"), id: z.string(), name: z.string(), input: z.unknown() }),
]);
const conversation = z.object({
  messages: z
    .array(
      z.union([
        z.object({ role: z.literal("user"), content: z.union([z.string(), z.array(z.union([text, image, result]))]) }),
        z.object({ role: z.literal("assistant"), content: z.union([z.string(), z.array(answer)]) }),
      ]),
    )
    .min(1),
});

export type Read = { messages: Anthropic.MessageParam[] } | { refused: "size" | "shape" };

export function readConversation(body: string): Read {
  const bytes = Buffer.byteLength(body);
  if (bytes > MOST_BYTES) return { refused: "size" };
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { refused: "shape" };
  }
  const read = conversation.safeParse(json);
  if (!read.success) return { refused: "shape" };
  const { messages } = read.data;
  let images = 0;
  const words = JSON.stringify(messages, (key, value) => {
    if (value?.type !== "image") return value;
    images++;
    return key;
  });
  if (images > MOST_IMAGES || Buffer.byteLength(words) > MOST_TEXT) return { refused: "size" };
  return { messages: messages as Anthropic.MessageParam[] };
}
