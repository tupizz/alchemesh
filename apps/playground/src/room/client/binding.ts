/** Keeps the editor and the shared script the same. */
import { ChangeSet, type ChangeSpec } from "@codemirror/state";
import { createAbsolutePositionFromRelativePosition, createRelativePositionFromJSON, createRelativePositionFromTypeIndex, type Doc, getState, type YTextEvent } from "yjs";
import { type Difference, difference, piecesOf } from "../../language/replace.ts";
import type { Presence } from "../person.ts";
import type { Person } from "./connection.ts";
import { scriptOf } from "../script.ts";
import { Values } from "./values.ts";

/** The editor, as far as the room is concerned. */
export interface SharedEditor {
  readonly text: string;
  /** Changes of other people. They are not steps to undo here. */
  receive(changes: ChangeSpec[]): void;
}

const HERE = Symbol("here");

export class Binding {
  readonly #doc: Doc;
  readonly #editor: SharedEditor;
  readonly #values: Values;
  readonly #stop: () => void;

  /**
   * `received` gets the place in the text where the last change ended. Everyone starts with the text
   * of the room, but whoever made it. They sent that text, and may have written more since then. Nobody
   * else has the link yet, so what differs is theirs alone.
   */
  constructor(doc: Doc, editor: SharedEditor, received: (at: number) => void, isMaker = false) {
    this.#doc = doc;
    this.#editor = editor;
    this.#values = new Values(doc);
    const script = scriptOf(doc);
    const text = script.toString();
    if (text !== editor.text) {
      if (isMaker) this.#write(difference(text, editor.text));
      else editor.receive([{ from: 0, to: editor.text.length, insert: text }]);
    }
    const observer = ({ delta, transaction }: YTextEvent) => {
      if (transaction.origin === HERE) return;
      const changes: ChangeSpec[] = [];
      let old = 0;
      let at = 0;
      let last = 0;
      for (const { insert, delete: removed = 0, retain = 0 } of delta) {
        const added = typeof insert === "string" ? insert : "";
        if (added || removed) changes.push({ from: old, to: old + removed, insert: added });
        old += removed + retain;
        at += added.length + retain;
        if (added || removed) last = at;
      }
      const all = ChangeSet.of(changes, editor.text.length);
      const extra = ChangeSet.of(this.#values.extra(), all.newLength);
      if (!extra.empty) this.#send(extra);
      // Each value that takes the place of another is one piece.
      editor.receive(piecesOf(all.compose(extra)));
      received(extra.mapPos(last));
    };
    script.observe(observer);
    this.#stop = () => script.unobserve(observer);
  }

  /** The person, their hand or their model changed the text of the editor. */
  send(changes: ChangeSet): void {
    this.#send(changes);
  }

  /** Where the next letter of this person counts from. */
  get next(): number {
    return getState(this.#doc.store, this.#doc.clientID);
  }

  /** Whoever has something of these places in the hand. */
  holder(places: readonly Difference[], people: readonly Pick<Person, "id" | "holds">[]): number | null {
    return this.#values.holder(places, people);
  }

  #send(changes: ChangeSet): void {
    this.#doc.transact(() => this.#values.write(changes), HERE);
  }

  #write({ from, to, insert }: Difference): void {
    const script = scriptOf(this.#doc);
    this.#doc.transact(() => {
      script.delete(from, to - from);
      script.insert(from, insert);
    }, HERE);
  }

  /** A place in the text that stays right while others write. */
  toCursor(anchor: number, head: number): Presence["cursor"] {
    const script = scriptOf(this.#doc);
    return { anchor: createRelativePositionFromTypeIndex(script, anchor), head: createRelativePositionFromTypeIndex(script, head) };
  }

  fromCursor(cursor: NonNullable<Presence["cursor"]>): { anchor: number; head: number } | null {
    try {
      const [anchor, head] = [cursor.anchor, cursor.head].map((position) => createAbsolutePositionFromRelativePosition(createRelativePositionFromJSON(position), this.#doc)?.index);
      return anchor === undefined || head === undefined ? null : { anchor: Math.min(anchor, this.#editor.text.length), head: Math.min(head, this.#editor.text.length) };
    } catch {
      return null;
    }
  }

  end(): void {
    this.#stop();
  }
}
