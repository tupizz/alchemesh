import type Anthropic from "@anthropic-ai/sdk";
import { TOOL_DEFINITIONS } from "./tools.ts";

/** Requests that one message may cause. It stops a loop that would spend without end. */
export const MAX_REQUESTS = 24;

/** What every request has in common, from the page and from the free trial. */
export const messageRequest = (model: string, system: string, messages: Anthropic.MessageParam[], max_tokens: number) =>
  ({
    model,
    max_tokens,
    // The system prompt and the tools have their own entry, so a new conversation can reuse it.
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    cache_control: { type: "ephemeral" },
    thinking: { type: "adaptive", display: "summarized" },
    output_config: { effort: "medium" },
    tools: TOOL_DEFINITIONS,
    messages,
  }) satisfies Anthropic.MessageCreateParams;
