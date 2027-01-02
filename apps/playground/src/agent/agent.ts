/** The conversation with a model: requests, tools and cost. It knows nothing about the page. */
import type Anthropic from "@anthropic-ai/sdk";
import { unlessStopped } from "../arrival.ts";
import type { Effects, Picture, Sight, View } from "../engine/types.ts";
import { arrivingText } from "./arriving.ts";
import { base64 } from "./base64.ts";
import { cost, type ModelId, type Usage } from "./models.ts";
import { type Before, Conversation, type Scene } from "./conversation.ts";
import { type Said, systemPrompt } from "./prompt.ts";
import type { Line } from "./providers.ts";
import type { Reference } from "./reference.ts";
import { MAX_REQUESTS, messageRequest, TITLES } from "./request.ts";
import { type Size, sizeOf } from "./size.ts";
import { isEdit, isTool, type ToolInput, type ToolName, TOOLS } from "./tools.ts";

/** What the agent can do to the page. */
export interface Workspace {
  script: () => string;
  selected: () => readonly string[];
  reference: () => Promise<string>;
  /** Text that is still arriving. */
  writing: (script: string) => void;
  editing: (oldText: string, newText: string) => void;
  /** Complete text. Resolves with the report of the engine; `ok` is false when the script fails. */
  write: (script: string) => Promise<{ ok: boolean; report: string }>;
  edit: (oldText: string, newText: string) => Promise<{ ok: boolean; report: string }>;
  /** The text stopped before its end. */
  interrupted: () => void;
  /** An empty name stands for the whole scene. */
  look: (view: View, part: string) => Promise<Sight>;
  check: (part: string | undefined, expected: readonly string[] | undefined) => Promise<string>;
  /** What the changes since the message did to the scene, what nothing holds and the model did not hear yet, and which pieces of a part stayed beside it. */
  effects: () => Promise<Effects>;
}

export type AgentEvent =
  | { kind: "text"; delta: string }
  | { kind: "thinking"; text: string; done: boolean }
  /** Comes when the model begins it, and again when it runs. */
  | { kind: "tool"; id: string; name: ToolName; input: unknown }
  /** What the model wrote for it, also when that stopped before its end. */
  | { kind: "written"; id: string; json: string }
  /** `words` is what the model reads about it. */
  | { kind: "result"; id: string; ok: boolean; words: string; image?: Picture }
  /** A request leaves. Each of them ends with one of the next two. */
  | { kind: "asks"; sent: Size & { messages: number } }
  | { kind: "answered"; stop: string | null; usage: Usage; dollars: number }
  | { kind: "lost"; error: unknown };

/** `script` means that the answer ended, and its last script does not run. */
export class AgentError extends Error {
  readonly reason: "refusal" | "length" | "steps" | "input" | "script";
  constructor(reason: AgentError["reason"]) {
    super(reason);
    this.reason = reason;
  }
}

const MAX_BROKEN_INPUTS = 2;

export class Agent {
  #conversation: Conversation;
  #system: string | null = null;
  #workspace: Workspace;
  #emit: (event: AgentEvent) => void;
  /** The conversation has the last message, because an answer to it began. */
  #isHeard = false;
  /** Whether this account gets titles for the thinking. `null` until a request with them had an answer. */
  #getsTitles: boolean | null = null;

  constructor(workspace: Workspace, emit: (event: AgentEvent) => void, before?: Before) {
    this.#workspace = workspace;
    this.#emit = emit;
    this.#conversation = new Conversation(before);
  }

  get said(): readonly Said[] {
    return this.#conversation.said;
  }

  get about(): readonly string[] {
    return this.#conversation.about;
  }

  get references(): readonly Reference[] {
    return this.#conversation.references;
  }

  /** A scene ran, for the person or for the work. */
  see(scene: Scene): void {
    this.#conversation.see(scene);
  }

  /** What the person read about an answer that did not reach its end. The model reads it with the next message. */
  told(words: string): void {
    if (this.#isHeard) this.#conversation.end(words);
  }

  /** Another account or another company gets another agent, because the messages carry thinking that only the first one can read. */
  async send(line: Line, model: ModelId, text: string, signal: AbortSignal, pictures: readonly Reference[] = []): Promise<void> {
    const { limits, references } = line;
    const page = () => ({ script: this.#workspace.script(), selected: this.#workspace.selected() });
    this.#system ??= systemPrompt(await unlessStopped(this.#workspace.reference(), signal));
    const takeBack = this.#conversation.ask(text, page(), limits, pictures, references);

    this.#isHeard = false;
    let isAnswered = false;
    let told = { changes: "", leftovers: "" };
    for (let request = 0; request < MAX_REQUESTS; request++) {
      let message: Anthropic.Message;
      try {
        message = await this.#request(line, model, signal, isAnswered);
        isAnswered = true;
        if (message.stop_reason === "refusal") throw new AgentError("refusal");
        if (message.stop_reason === "max_tokens") throw new AgentError("length");
      } catch (error) {
        if (isTooLong(error) && !this.#conversation.isFresh) {
          this.#conversation.startAgain(page());
          continue;
        }
        // The next message must not bring along one that nobody answered, that is too long, or that the model declined.
        const isDeclined = request === 0 && error instanceof AgentError && error.reason === "refusal";
        if (isDeclined || isTooLong(error)) this.#isHeard = false;
        if (!this.#isHeard) takeBack();
        throw error;
      }
      this.#conversation.answer(message.content);
      if (message.stop_reason !== "tool_use") return;

      const results: Anthropic.ToolResultBlockParam[] = [];
      const uses = message.content.filter((block) => block.type === "tool_use");
      for (const block of uses) results.push(await this.#use(block, signal));
      // Claude can stop for a tool and name none. A message without content is refused, with every one after it.
      if (!results.length) return;
      // Several edits in one answer are one change, and the scene between them means nothing.
      const last = results.findLast((_, i) => isEdit(uses[i].name));
      if (last && !last.is_error) {
        const [changes, inTheAir, leftovers] = await unlessStopped(this.#workspace.effects(), signal).catch((): Effects => ["", "", ""]);
        last.content = [last.content, changes !== told.changes && changes, inTheAir, leftovers !== told.leftovers && leftovers].filter(Boolean).join("\n");
        told = { changes: changes || told.changes, leftovers };
      }
      // The results go in even after a stop: the history must stay complete.
      this.#conversation.report(results, page(), limits);
      signal.throwIfAborted();
    }
    throw new AgentError("steps");
  }

  async #request({ client, name, goesOn, hasTitles = false }: Line, model: ModelId, signal: AbortSignal, isAnswered: boolean): Promise<Anthropic.Message> {
    for (let attempt = 0; ; attempt++) {
      let tool: { id: string; name: ToolName } | null = null;
      let json = "";
      let writes = false;
      let thought: string | null = null;
      const written = () => {
        if (tool) this.#emit({ kind: "written", id: tool.id, json });
        tool = null;
      };
      const { messages } = this.#conversation;
      const wantsTitles = hasTitles && this.#getsTitles !== false;
      this.#emit({ kind: "asks", sent: { messages: messages.length, ...sizeOf(messages) } });
      try {
        const stream = client.messages.stream(
          messageRequest(name(model), this.#system!, messages, 64_000, wantsTitles ? "titles" : "summarized"),
          // An answer that could not be read was one too.
          { signal, headers: { ...((isAnswered || attempt) && goesOn), ...(wantsTitles && TITLES) } },
        );
        stream.on("text", (delta) => this.#emit({ kind: "text", delta }));
        stream.on("thinking", (_, text) => this.#emit({ kind: "thinking", text: (thought = text), done: false }));
        stream.on("streamEvent", (event) => {
          if (event.type === "content_block_stop" && thought !== null) {
            this.#emit({ kind: "thinking", text: thought, done: true });
            thought = null;
          }
          if (event.type === "content_block_stop") written();
          if (event.type !== "content_block_start") return;
          if (wantsTitles) this.#getsTitles = true;
          this.#isHeard = true;
          if (event.content_block.type === "thinking") this.#emit({ kind: "thinking", text: (thought = ""), done: false });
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
        const { stop_reason: stop, usage } = message;
        this.#emit({ kind: "answered", stop, usage, dollars: cost(model, usage) });
        if (writes && stop !== "tool_use") this.#workspace.interrupted();
        return message;
      } catch (error) {
        written();
        this.#emit({ kind: "lost", error });
        if (writes) this.#workspace.interrupted();
        // Some organizations may not use a beta, and nothing else is wrong with their request.
        if (wantsTitles && this.#getsTitles === null && (error as { status?: number }).status === 400 && !signal.aborted) {
          this.#getsTitles = false;
          attempt--;
          continue;
        }
        // The client reads the input of a tool, and fails when it is not JSON. The turn never entered the history, so ask again.
        const isBrokenInput = error instanceof Error && error.cause instanceof SyntaxError;
        if (signal.aborted || !isBrokenInput) throw error;
        if (attempt >= MAX_BROKEN_INPUTS) throw new AgentError("input");
      }
    }
  }

  async #use(block: Anthropic.ToolUseBlock, signal: AbortSignal): Promise<Anthropic.ToolResultBlockParam> {
    const answer = (content: Anthropic.ToolResultBlockParam["content"], ok: boolean, image?: Picture) => {
      const words = typeof content === "string" ? content : (content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
      this.#emit({ kind: "result", id: block.id, ok, words, image });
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
          const { ok, report } = await unlessStopped(this.#workspace.write((parsed.data as ToolInput<"write_script">).script), signal);
          return answer(report, ok);
        }
        case "edit_script": {
          const { old_text, new_text } = parsed.data as ToolInput<"edit_script">;
          const { ok, report } = await unlessStopped(this.#workspace.edit(old_text, new_text), signal);
          return answer(report, ok);
        }
        case "look": {
          const { view, part = "" } = parsed.data as ToolInput<"look">;
          const { picture, words } = await unlessStopped(this.#workspace.look(view, part), signal);
          const source = { type: "base64" as const, media_type: picture.type, data: base64(picture.bytes) };
          const said = words ? [{ type: "text" as const, text: words }] : [];
          return answer([...said, { type: "image", source }], true, picture);
        }
        case "check": {
          const { part, expect } = parsed.data as ToolInput<"check">;
          return answer(await unlessStopped(this.#workspace.check(part, expect), signal), true);
        }
      }
    } catch (error) {
      return answer(signal.aborted ? "The person stopped this." : error instanceof Error ? error.message : String(error), false);
    }
  }
}

/** Every service says it with this number, and each one with other words. */
const isTooLong = (error: unknown) => (error as { status?: number } | null)?.status === 413;
