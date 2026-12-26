/**
 * The messages that go to a model. They only grow, because a changed beginning is read again at full
 * price, and thinking is only valid after the words that led to it. When they get too long they start
 * again, with what still matters: what was said, the script as it is, and the last picture of it.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { type Said, userMessage } from "./prompt.ts";
import { fits, type Size, sizeOf } from "./size.ts";

/** A new message of the person needs room for the work that it starts. */
const FULL = 0.5;

interface Page {
  script: string;
  selected: readonly string[];
  /** The parts that the scene has. */
  parts: readonly string[];
}

/** What a new conversation knows of the one before it. */
export interface Before {
  said?: readonly Said[];
  /** What its last message was about, when nothing else of it may go along. */
  about?: readonly string[];
}

export class Conversation {
  #messages: Anthropic.MessageParam[] = [];
  #said: readonly Said[];
  #about: readonly string[];
  /** The script as the model last saw it. */
  #seen: string | null = null;
  /** Whose thinking the messages carry. */
  #maker: string | null = null;
  /** The last picture that it saw, with what was asked and said about it. */
  #sight: (Anthropic.TextBlockParam | Anthropic.ImageBlockParam)[] = [];
  /** The model used its tools for the last message of the person. */
  #hasBegun = false;
  /** The last words of a tool since then. */
  #report: string | null = null;

  constructor({ said = [], about = [] }: Before = {}) {
    this.#said = said;
    this.#about = about;
  }

  /** The words of both, without the work between them. */
  get said(): readonly Said[] {
    return this.#said;
  }

  get messages(): Anthropic.MessageParam[] {
    return this.#messages;
  }

  /** Nothing would be left to let go. */
  get isFresh(): boolean {
    return this.#messages.length === 1;
  }

  /** Returns a way to take the message back, for when nobody answers it. */
  ask(text: string, page: Page, maker: string, limits: Size): () => void {
    const before = [this.#messages, this.#said, this.#seen, this.#maker] as const;
    const isFirst = !this.#messages.length;
    this.#said = [...this.#said, { who: "person", text, ...(page.selected.length && { about: page.selected }) }];
    this.#hasBegun = false;
    this.#report = null;
    this.#add("user", userMessage({ text, script: page.script === this.#seen ? null : page.script, selected: page.selected, before: isFirst ? this.#about.filter((part) => page.parts.includes(part)) : [] }));
    this.#seen = page.script;
    // Nobody can read the thinking of another maker, and it comes back signed by them.
    const isAnother = this.#maker !== null && this.#maker !== maker;
    this.#maker = maker;
    if (isAnother || (isFirst && this.#said.length > 1) || !fits(sizeOf(this.#messages), limits, FULL)) this.startAgain(page);
    return () => ([this.#messages, this.#said, this.#seen, this.#maker] = before);
  }

  answer(content: Anthropic.ContentBlock[]): void {
    // A text without words, or a turn with neither words nor a tool, can make the API refuse every message after it.
    const turn = content.filter((block) => block.type !== "text" || block.text.trim());
    if (turn.some(({ type }) => type === "text" || type === "tool_use")) this.#add("assistant", turn);
    const text = turn.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
    if (text) this.#said = [...this.#said, { who: "model", text }];
  }

  /** What the tools gave back. */
  report(results: Anthropic.ToolResultBlockParam[], page: Page, limits: Size): void {
    this.#add("user", results);
    this.#hasBegun = true;
    this.#seen = page.script;
    for (const { content, tool_use_id } of results) {
      if (typeof content === "string") this.#report = content;
      else {
        const seen = (content ?? []).filter((block) => block.type === "text" || block.type === "image");
        this.#sight = [{ type: "text", text: `What you saw when you last looked, with ${JSON.stringify(this.#inputOf(tool_use_id))}:` }, ...seen];
      }
    }
    if (!fits(sizeOf(this.#messages), limits)) this.startAgain(page);
  }

  startAgain({ script, selected }: Page): void {
    const asked = this.#said.findLastIndex(({ who }) => who === "person");
    const { text } = this.#said[asked];
    const content = [...this.#sight, ...userMessage({ text, script, selected, said: this.#said.slice(0, asked), hasBegun: this.#hasBegun, report: this.#report })];
    this.#messages = [{ role: "user", content }];
    this.#seen = script;
  }

  #inputOf(id: string): unknown {
    for (const { content } of this.#messages) {
      for (const block of typeof content === "string" ? [] : content) if (block.type === "tool_use" && block.id === id) return block.input;
    }
  }

  #add(role: "user" | "assistant", content: Anthropic.MessageParam["content"]): void {
    this.#messages = [...this.#messages, { role, content }];
  }
}
