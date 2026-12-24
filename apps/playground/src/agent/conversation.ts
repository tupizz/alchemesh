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
  selected: string | null;
}

export class Conversation {
  #messages: Anthropic.MessageParam[] = [];
  #said: Said[] = [];
  /** The script as the model last saw it. */
  #seen: string | null = null;
  /** Whose thinking the messages carry. */
  #maker: string | null = null;
  #picture: Anthropic.ImageBlockParam | null = null;
  /** The last words of a tool in the turn that goes on. */
  #report: string | null = null;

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
    this.#said = [...this.#said, { who: "person", text }];
    this.#report = null;
    this.#add("user", userMessage({ text, script: page.script === this.#seen ? null : page.script, selected: page.selected }));
    this.#seen = page.script;
    // Nobody can read the thinking of another maker, and it comes back signed by them.
    const isAnother = this.#maker !== null && this.#maker !== maker;
    this.#maker = maker;
    if (isAnother || !fits(sizeOf(this.#messages), limits, FULL)) this.startAgain(page);
    return () => ([this.#messages, this.#said, this.#seen, this.#maker] = before);
  }

  answer(content: Anthropic.ContentBlock[]): void {
    this.#add("assistant", content);
    const text = content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
    if (text) this.#said = [...this.#said, { who: "model", text }];
  }

  /** What the tools gave back. */
  report(results: Anthropic.ToolResultBlockParam[], page: Page, limits: Size): void {
    this.#add("user", results);
    this.#seen = page.script;
    for (const { content } of results) {
      if (typeof content === "string") this.#report = content;
      else this.#picture = content?.find((block) => block.type === "image") ?? this.#picture;
    }
    if (!fits(sizeOf(this.#messages), limits)) this.startAgain(page);
  }

  startAgain({ script, selected }: Page): void {
    const asked = this.#said.findLastIndex(({ who }) => who === "person");
    const { text } = this.#said[asked];
    const content = userMessage({ text, script, selected, said: this.#said.slice(0, asked), picture: this.#picture, report: this.#report });
    this.#messages = [{ role: "user", content }];
    this.#seen = script;
  }

  #add(role: "user" | "assistant", content: Anthropic.MessageParam["content"]): void {
    this.#messages = [...this.#messages, { role, content }];
  }
}
