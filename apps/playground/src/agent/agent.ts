/** The conversation with a model: requests, tools and cost. It knows nothing about the page. */
import type Anthropic from "@anthropic-ai/sdk";
import type { Picture, View } from "../engine/types.ts";
import { arrivingText } from "./arriving.ts";
import { cost, type ModelId, modelOf } from "./models.ts";
import { systemPrompt, userMessage } from "./prompt.ts";
import type { Line } from "./providers.ts";
import { messageRequest } from "./request.ts";
import { isTool, type ToolInput, type ToolName, TOOLS } from "./tools.ts";

/** What the agent can do to the page. */
export interface Workspace {
  script: () => string;
  selected: () => string | null;
  reference: () => Promise<string>;
  /** Text that is still arriving. */
  writing: (script: string) => void;
  editing: (oldText: string, newText: string) => void;
  /** Complete text. Resolves with the report of the engine; `ok` is false when the script fails. */
  write: (script: string) => Promise<{ ok: boolean; report: string }>;
  edit: (oldText: string, newText: string) => Promise<{ ok: boolean; report: string }>;
  /** The text stopped before its end. */
  interrupted: () => void;
  look: (view: View) => Promise<Picture>;
  check: (part: string) => Promise<string>;
}

export type AgentEvent =
  | { kind: "text"; delta: string }
  | { kind: "thinking"; text: string }
  | { kind: "tool"; id: string; name: ToolName; input: unknown }
  | { kind: "result"; id: string; ok: boolean; image?: Picture }
  | { kind: "cost"; dollars: number };

export class AgentError extends Error {
  readonly reason: "refusal" | "length" | "steps" | "input";
  constructor(reason: AgentError["reason"]) {
    super(reason);
    this.reason = reason;
  }
}

/** Requests that one message may cause. It stops a loop that would spend without end. */
const MAX_REQUESTS = 24;
const MAX_BROKEN_INPUTS = 2;

export class Agent {
  #messages: Anthropic.MessageParam[] = [];
  #system: string | null = null;
  /** The script as the model last saw it. */
  #seen = "";
  /** Whose thinking the conversation carries. */
  #maker: string | null = null;
  #workspace: Workspace;
  #emit: (event: AgentEvent) => void;

  constructor(workspace: Workspace, emit: (event: AgentEvent) => void) {
    this.#workspace = workspace;
    this.#emit = emit;
  }

  async send(line: Line, model: ModelId, text: string, signal: AbortSignal): Promise<void> {
    const { maker } = modelOf(model);
    // Nobody can read the thinking of another maker, and it comes back signed by them.
    if (this.#maker && this.#maker !== maker) this.#messages = withoutThinking(this.#messages);
    this.#maker = maker;
    this.#system ??= systemPrompt(await this.#workspace.reference());
    const script = this.#workspace.script();
    const seen = this.#seen;
    this.#messages.push({
      role: "user",
      content: userMessage(text, script === this.#seen ? null : script, this.#workspace.selected()),
    });
    this.#seen = script;

    for (let request = 0; request < MAX_REQUESTS; request++) {
      let message: Anthropic.Message;
      try {
        message = await this.#request(line, model, signal);
        this.#emit({ kind: "cost", dollars: cost(model, message.usage) });
        if (message.stop_reason === "refusal") throw new AgentError("refusal");
        if (message.stop_reason === "max_tokens") throw new AgentError("length");
      } catch (error) {
        // Nobody answered this message, so asking again must not send it twice.
        if (request === 0) {
          this.#messages.pop();
          this.#seen = seen;
        }
        throw error;
      }
      this.#messages.push({ role: "assistant", content: message.content });
      if (message.stop_reason !== "tool_use") return;

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of message.content) if (block.type === "tool_use") results.push(await this.#use(block));
      this.#seen = this.#workspace.script();
      // The results go in even after a stop: the history must stay complete.
      this.#messages.push({ role: "user", content: results });
      signal.throwIfAborted();
    }
    throw new AgentError("steps");
  }

  async #request({ client, name }: Line, model: ModelId, signal: AbortSignal): Promise<Anthropic.Message> {
    for (let attempt = 0; ; attempt++) {
      let tool: { id: string; name: ToolName } | null = null;
      let json = "";
      let writes = false;
      try {
        const stream = client.messages.stream(
          messageRequest(name(model), this.#system!, this.#messages, 64_000),
          { signal },
        );
        stream.on("text", (delta) => this.#emit({ kind: "text", delta }));
        stream.on("thinking", (_, text) => this.#emit({ kind: "thinking", text }));
        stream.on("streamEvent", (event) => {
          if (event.type !== "content_block_start") return;
          const block = event.content_block;
          json = "";
          tool = block.type === "tool_use" && isTool(block.name) ? { id: block.id, name: block.name } : null;
          if (tool) this.#emit({ kind: "tool", ...tool, input: {} });
        });
        stream.on("inputJson", (delta) => {
          json += delta;
          if (tool?.name !== "write_script" && tool?.name !== "edit_script") return;
          const { script, old_text, new_text } = arrivingText(json);
          if (tool.name === "write_script" && script !== undefined) {
            writes = true;
            this.#workspace.writing(script);
          } else if (tool.name === "edit_script" && old_text !== undefined && new_text !== undefined) {
            writes = true;
            this.#workspace.editing(old_text, new_text);
          }
        });
        const message = await stream.finalMessage();
        if (writes && message.stop_reason !== "tool_use") this.#workspace.interrupted();
        return message;
      } catch (error) {
        if (writes) this.#workspace.interrupted();
        const { APIError, APIUserAbortError } = await import("@anthropic-ai/sdk");
        if (signal.aborted || error instanceof APIError || error instanceof APIUserAbortError) throw error;
        // What is left is tool input that is not JSON. The turn never entered the history, so ask again.
        if (attempt >= MAX_BROKEN_INPUTS) throw new AgentError("input");
      }
    }
  }

  async #use(block: Anthropic.ToolUseBlock): Promise<Anthropic.ToolResultBlockParam> {
    const answer = (content: Anthropic.ToolResultBlockParam["content"], ok: boolean, image?: Picture) => {
      this.#emit({ kind: "result", id: block.id, ok, image });
      return { type: "tool_result" as const, tool_use_id: block.id, content, is_error: !ok };
    };
    if (!isTool(block.name)) return answer(`There is no tool named ${block.name}.`, false);
    const parsed = TOOLS[block.name].input.safeParse(block.input);
    if (!parsed.success) {
      this.#workspace.interrupted();
      return answer(JSON.stringify({ INVALID_INPUT: block.input, issues: parsed.error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`) }), false);
    }
    this.#emit({ kind: "tool", id: block.id, name: block.name, input: parsed.data });
    try {
      switch (block.name) {
        case "write_script": {
          const { ok, report } = await this.#workspace.write((parsed.data as ToolInput<"write_script">).script);
          return answer(report, ok);
        }
        case "edit_script": {
          const { old_text, new_text } = parsed.data as ToolInput<"edit_script">;
          const { ok, report } = await this.#workspace.edit(old_text, new_text);
          return answer(report, ok);
        }
        case "look": {
          const image = await this.#workspace.look((parsed.data as ToolInput<"look">).view);
          const source = { type: "base64" as const, media_type: image.type, data: base64(image.bytes) };
          return answer([{ type: "image", source }], true, image);
        }
        case "check":
          return answer(await this.#workspace.check((parsed.data as ToolInput<"check">).part), true);
      }
    } catch (error) {
      return answer(error instanceof Error ? error.message : String(error), false);
    }
  }
}

function withoutThinking(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  return messages.flatMap((message) => {
    if (typeof message.content === "string") return [message];
    const content = message.content.filter(({ type }) => type !== "thinking" && type !== "redacted_thinking");
    return content.length ? [{ ...message, content } as Anthropic.MessageParam] : [];
  });
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
