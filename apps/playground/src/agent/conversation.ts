/**
 * The messages that go to a model. They only grow, because a changed beginning is read again at full
 * price, and thinking is only valid after the words that led to it. When they get too long they start
 * again, with what still matters: what was said, the pictures that the person sent, the script as it
 * is, and the last picture of it.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { type Said, userMessage } from "./prompt.ts";
import { ALL_REFERENCES, type Reference, type Taken, toBlocks } from "./reference.ts";
import { fits, type Size, sizeOf } from "./size.ts";

/** A new message of the person needs room for the work that it starts. */
const FULL = 0.5;

interface Page {
  script: string;
  selected: readonly string[];
}

export interface Scene {
  script: string;
  /** The parts, each with what tells whether it changed. */
  parts: ReadonlyMap<string, string>;
}

/** What a new conversation knows of the one before it. */
export interface Before {
  said?: readonly Said[];
  /** The parts that it was about. */
  about?: readonly string[];
  references?: readonly Reference[];
}

export class Conversation {
  #messages: Anthropic.MessageParam[] = [];
  #said: readonly Said[];
  /** The parts that the person selected last, for as long as nothing else can be meant. */
  #about: readonly string[];
  /** Those of them that went away, as they were. Another part with the same name is not the one of before. */
  #gone: ReadonlyMap<string, string | undefined> = new Map();
  /** The last one that ran. A project that opens can have a message before its first one. */
  #scene: Scene | null = null;
  /** The one that the last work started from. */
  #start: Scene | null = null;
  #isSelected = false;
  /** The script as the model last saw it. */
  #seen: string | null = null;
  /** The last picture that it saw, with what was asked and said about it. */
  #sight: (Anthropic.TextBlockParam | Anthropic.ImageBlockParam)[] = [];
  /** What the person showed. A model has them for as long as the conversation goes on. */
  #references: readonly Reference[];
  #taken: Taken = ALL_REFERENCES;
  /** How the last answer ended, until the model reads it. */
  #ending: string | null = null;
  /** The model used its tools for the last message of the person. */
  #hasBegun = false;
  /** The last words of a tool since then. */
  #report: string | null = null;

  constructor({ said = [], about = [], references = [] }: Before = {}) {
    this.#said = said;
    this.#references = references;
    this.#about = about;
  }

  /** The words of both, without the work between them. */
  get said(): readonly Said[] {
    return this.#said;
  }

  get about(): readonly string[] {
    return this.#about.filter((part) => !this.#gone.has(part));
  }

  get references(): readonly Reference[] {
    return this.#references;
  }

  get messages(): Anthropic.MessageParam[] {
    return this.#messages;
  }

  /** Nothing would be left to let go. */
  get isFresh(): boolean {
    return this.#messages.length === 1;
  }

  /** Returns a way to take the message back, for when nobody answers it. */
  ask(text: string, page: Page, limits: Size, pictures: readonly Reference[] = [], taken = ALL_REFERENCES): () => void {
    const before = [this.#messages, this.#said, this.#seen, this.#about, this.#gone, this.#ending, this.#references] as const;
    const isFirst = !this.#messages.length;
    this.#said = [...this.#said, { who: "person", text, ...(page.selected.length && { about: page.selected }), ...(pictures.length && { pictures: pictures.length }) }];
    const earlier = this.#references;
    this.#references = [...earlier, ...pictures].slice(-taken.most);
    this.#taken = taken;
    this.#hasBegun = false;
    this.#report = null;
    this.#start = this.#scene;
    this.#isSelected = page.selected.length > 0;
    if (this.#isSelected) [this.#about, this.#gone] = [page.selected, new Map()];
    else if (this.#scene && namesAnother(text, this.#about, this.#scene.parts)) this.#about = [];
    const { length } = this.#references;
    this.#add("user", [...toBlocks(pictures.slice(-taken.most), taken, length), ...userMessage({ text, ending: this.#ending, script: page.script === this.#seen ? null : page.script, selected: page.selected, before: isFirst ? this.about : [] })]);
    this.#seen = page.script;
    this.#ending = null;
    // More of them can mean that the ones of before get smaller, or that the first one goes.
    const isOther = pictures.length > 0 && (earlier.length + pictures.length > length || earlier.some((one) => taken.of(one, earlier.length) !== taken.of(one, length)));
    if (isOther || (isFirst && this.#said.length > 1) || !this.#hasRoom(limits)) this.startAgain(page);
    return () => ([this.#messages, this.#said, this.#seen, this.#about, this.#gone, this.#ending, this.#references] = before);
  }

  answer(content: Anthropic.ContentBlock[]): void {
    // A text without words, or a turn with neither words nor a tool, can make the API refuse every message after it.
    const turn = content.filter((block) => block.type !== "text" || block.text.trim());
    if (turn.some(({ type }) => type === "text" || type === "tool_use")) this.#add("assistant", turn);
    const text = turn.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
    if (text) this.#said = [...this.#said, { who: "model", text }];
  }

  /** The answer did not reach its end, and the person read these words about it. */
  end(words: string): void {
    this.#said = [...this.#said, { who: "page", text: words }];
    this.#ending = words;
  }

  /** A scene that ran, also between two messages. */
  see(scene: Scene): void {
    const [before, { parts }] = [this.#scene, scene];
    this.#scene = scene;
    this.#start ??= scene;
    const isOther = before !== null && isAnotherScene(before, scene);
    const gone = new Map(this.#gone);
    for (const part of this.#about) {
      if (!gone.has(part)) {
        if (isOther || !parts.has(part)) gone.set(part, before?.parts.get(part));
        // An undo brings back the same one.
      } else if (parts.has(part) && parts.get(part) === gone.get(part)) gone.delete(part);
    }
    this.#gone = gone;
  }

  /** What the tools gave back. */
  report(results: Anthropic.ToolResultBlockParam[], page: Page, limits: Size): void {
    this.#add("user", results);
    this.#hasBegun = true;
    this.#seen = page.script;
    this.#noteChanged();
    for (const { content, tool_use_id } of results) {
      if (typeof content === "string") this.#report = content;
      else {
        const seen = (content ?? []).filter((block) => block.type === "text" || block.type === "image");
        this.#sight = [{ type: "text", text: `What you saw when you last looked, with ${JSON.stringify(this.#inputOf(tool_use_id))}:` }, ...seen];
      }
    }
    if (!fits(sizeOf(this.#messages), limits)) this.startAgain(page);
  }

  /** For the work of a new message, beside the pictures of the person, which stay whatever happens. */
  #hasRoom(limits: Size): boolean {
    const [all, theirs] = [sizeOf(this.#messages), sizeOf([{ role: "user", content: toBlocks(this.#references, this.#taken) }])];
    const without = ({ text, images, bytes }: Size) => ({ text, images: images - theirs.images, bytes: bytes - theirs.bytes });
    return fits(without(all), without(limits), FULL);
  }

  startAgain({ script, selected }: Page): void {
    const asked = this.#said.findLastIndex(({ who }) => who === "person");
    const { text } = this.#said[asked];
    const said = this.#said.slice(0, asked);
    const lost = this.#said.reduce((sum, { pictures = 0 }) => sum + pictures, 0) - this.#references.length;
    if (lost > 0) said.push({ who: "page", text: `You no longer have ${lost === 1 ? "one" : lost} of the pictures.` });
    const content = [...toBlocks(this.#references, this.#taken), ...this.#sight, ...userMessage({ text, script, selected, before: this.about, said, hasBegun: this.#hasBegun, report: this.#report })];
    this.#messages = [{ role: "user", content }];
    this.#seen = script;
  }

  /**
   * Work on another part leaves two that "a bit more" can mean, so none of them is named. What the
   * person selected for this message stays, unless everything around it is new.
   */
  #noteChanged(): void {
    if (!this.#start || !this.#scene) return;
    const [before, after] = [this.#start.parts, this.#scene.parts];
    this.#start = this.#scene;
    const others = [...new Set([...before.keys(), ...after.keys()])].filter((part) => !this.#about.includes(part));
    const changed = others.filter((part) => before.get(part) !== after.get(part));
    if (this.#isSelected ? others.length > 0 && changed.length === others.length : changed.length > 0) this.#about = [];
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

/** All parts are new, and most lines too. One number can change all parts, and leaves the lines around it. */
function isAnotherScene(before: Scene, after: Scene): boolean {
  const parts = [...new Set([...before.parts.keys(), ...after.parts.keys()])];
  if (parts.length < 2 || parts.some((part) => before.parts.get(part) === after.parts.get(part))) return false;
  const lines = new Set(after.script.split("\n"));
  const old = before.script.split("\n").filter((line) => line.trim());
  return old.filter((line) => lines.has(line)).length < old.length / 2;
}

function namesAnother(text: string, about: readonly string[], parts: ReadonlyMap<string, string>): boolean {
  const words = new Set(text.toLowerCase().match(/[\p{L}\p{N}_]+/gu));
  return [...parts.keys()].some((part) => !about.includes(part) && words.has(part.toLowerCase()));
}
