import type Anthropic from "@anthropic-ai/sdk";
import { TOOL_DEFINITIONS } from "./tools.ts";

/** Requests that one message may cause. It stops a loop that would spend without end. */
export const MAX_REQUESTS = 24;

/**
 * What a request needs to get short titles while the model thinks, in the place of a summary. Opus 5.6 and
 * Sonnet 5.6 send a summary only when the thinking is over. Read on 2026-12-29 at
 * https://platform.claude.com/docs/en/build-with-claude/thinking/titles.
 */
export const TITLES = { "anthropic-beta": "thinking-display-titles-2026-12-01" };

/** What every request has in common, from the page and from the free trial. */
export const messageRequest = (model: string, system: string, messages: Anthropic.MessageParam[], max_tokens: number, display: "summarized" | "titles" = "summarized") =>
  ({
    model,
    max_tokens,
    // The system prompt and the tools have their own entry, so a new conversation can reuse it.
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    cache_control: { type: "ephemeral" },
    // Only the beta half of the client has a type for titles, and the messages here have those of the other half.
    thinking: { type: "adaptive", display: display as "summarized" },
    output_config: { effort: "medium" },
    tools: TOOL_DEFINITIONS,
    messages,
  }) satisfies Anthropic.MessageCreateParams;
