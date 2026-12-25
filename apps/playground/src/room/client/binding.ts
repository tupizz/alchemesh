/** Keeps the editor and the shared script the same. */
import type { ChangeSet, ChangeSpec } from "@codemirror/state";
import { createAbsolutePositionFromRelativePosition, createRelativePositionFromJSON, createRelativePositionFromTypeIndex, type Doc, type YTextEvent } from "yjs";
import type { Presence } from "../person.ts";
import { scriptOf } from "../script.ts";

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
  readonly #stop: () => void;

  /**
   * `received` gets the place in the text where the last change ended. Whoever made the room may
   * have written more since then, so their text wins. Everyone else starts with the text of the room.
   */
  constructor(doc: Doc, editor: SharedEditor, received: (at: number) => void, isMaker = false) {
    this.#doc = doc;
    this.#editor = editor;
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
      editor.receive(changes);
      received(last);
    };
    script.observe(observer);
    this.#stop = () => script.unobserve(observer);
  }

  /** The person, their hand or their model changed the text of the editor. */
  send(changes: ChangeSet): void {
    const script = scriptOf(this.#doc);
    this.#doc.transact(() => {
      let moved = 0;
      changes.iterChanges((from, to, _from, _to, insert) => {
        if (to > from) script.delete(from + moved, to - from);
        if (insert.length) script.insert(from + moved, insert.toString());
        moved += insert.length - (to - from);
      });
    }, HERE);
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

interface Difference {
  from: number;
  to: number;
  insert: string;
}

/** The one piece to replace in `before` to get `after`. */
function difference(before: string, after: string): Difference {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start++;
  // Half of a character is none.
  if (/[\uD800-\uDBFF]/.test(before[start - 1] ?? "")) start--;
  let end = 0;
  while (end < shorter - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  if (end && /[\uDC00-\uDFFF]/.test(before.at(-end)!)) end--;
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
}
