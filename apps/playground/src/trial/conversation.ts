/** What a visitor may send to the free trial: a conversation, and nothing that costs more than one. */
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { fits, type Size, sizeOf } from "../agent/size.ts";
import { LIMITS } from "./limits.ts";

/** The page sends its own instructions along, which the server does not read. */
const MOST_BODY = LIMITS.bytes + 40_000;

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

/** The conversation, or its size when it is too long. */
export type Read = { messages: Anthropic.MessageParam[] } | { size: Partial<Size> } | "not a conversation";

export function readConversation(body: string): Read {
  const bytes = Buffer.byteLength(body);
  if (bytes > MOST_BODY) return { size: { bytes } };
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return "not a conversation";
  }
  const read = conversation.safeParse(json);
  if (!read.success) return "not a conversation";
  const messages = read.data.messages as Anthropic.MessageParam[];
  const size = sizeOf(messages);
  return fits(size, LIMITS) ? { messages } : { size };
}
