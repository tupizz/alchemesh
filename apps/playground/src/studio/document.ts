/** The script, in CodeMirror. It holds the text and the undo history for the whole page. */
import { defaultKeymap, historyField, historyKeymap, indentWithTab, redoDepth, undoDepth } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { Annotation, ChangeSet, type ChangeSpec, Compartment, EditorState, type Extension, RangeSetBuilder, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { callAround } from "../language/change.ts";
import { differences } from "../language/diff.ts";
import type { Box } from "./place.ts";
import { type Held, steps, travel, turn, under } from "./steps.ts";

const KEYWORDS = /^(?:def|for|in|if|else|assert|and|or|not|true|false)\b/;

const language = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^#.*/)) return "comment";
    if (stream.match(/^"[^"]*"?/) || stream.match(/^'[^']*'?/)) return "string";
    if (stream.match(/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/)) return "number";
    if (stream.match(KEYWORDS)) return "keyword";
    if (stream.match(/^[A-Za-z_]\w*(?=\s*\()/)) return "function";
    if (stream.match(/^[A-Za-z_]\w*(?=\s*=(?!=))/)) return stream.string.slice(0, stream.start).trim() ? "property" : "definition";
    if (stream.match(/^[A-Za-z_]\w*/)) return "variable";
    if (stream.eat("|")) return "operator";
    stream.next();
    return null;
  },
  tokenTable: { function: tags.function(tags.variableName), definition: tags.definition(tags.variableName), property: tags.propertyName },
  languageData: { commentTokens: { line: "#" } },
});

const colors = HighlightStyle.define([
  { tag: tags.comment, color: "var(--code-comment)" },
  { tag: tags.string, color: "var(--code-string)" },
  { tag: tags.number, color: "var(--code-number)" },
  { tag: tags.keyword, color: "var(--code-keyword)" },
  { tag: tags.function(tags.variableName), class: "code-call" },
  { tag: tags.definition(tags.variableName), color: "var(--code-name)", fontWeight: "600" },
  { tag: tags.propertyName, color: "var(--code-property)" },
  { tag: tags.operator, color: "var(--code-operator)" },
]);

interface Range {
  from: number;
  to: number;
}
const reveal = (at: number) => EditorView.scrollIntoView(at, { y: "nearest", yMargin: 64, xMargin: 16 });
const setMarks = StateEffect.define<{ error?: number | null; parts?: Range[] }>();
const errorLine = Decoration.line({ class: "code-error" });
const partLine = Decoration.line({ class: "code-part" });

const marks = StateField.define<{ error: DecorationSet; part: DecorationSet }>({
  create: () => ({ error: Decoration.none, part: Decoration.none }),
  update(value, transaction) {
    let { error, part } = value;
    if (transaction.docChanged) {
      error = error.map(transaction.changes);
      part = part.map(transaction.changes);
    }
    const { doc } = transaction.state;
    for (const effect of transaction.effects) {
      if (!effect.is(setMarks)) continue;
      const { value: next } = effect;
      if (next.error !== undefined) error = next.error && next.error <= doc.lines ? Decoration.set(errorLine.range(doc.line(next.error).from)) : Decoration.none;
      if (next.parts) {
        const lines = new Set<number>();
        for (const { from, to } of next.parts) for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) lines.add(doc.line(n).from);
        part = Decoration.set([...lines].map((from) => partLine.range(from)), true);
      }
    }
    return { error, part };
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.part),
    EditorView.decorations.from(field, (value) => value.error),
  ],
});

/** Where another person is in the text. */
export interface Cursor {
  id: number;
  name: string;
  color: string;
  anchor: number;
  head: number;
}

/** A bar at the place of someone else, or their name. It stands after the line, where it covers no text. */
class Caret extends WidgetType {
  readonly #cursor: Cursor;
  readonly #kind: "caret" | "caret-name";
  constructor(cursor: Cursor, kind: "caret" | "caret-name") {
    super();
    this.#cursor = cursor;
    this.#kind = kind;
  }
  override eq(caret: Caret): boolean {
    const other = caret.#cursor;
    return caret.#kind === this.#kind && other.id === this.#cursor.id && other.name === this.#cursor.name && other.color === this.#cursor.color;
  }
  toDOM(): HTMLElement {
    const caret = document.createElement("span");
    caret.className = this.#kind;
    caret.style.setProperty("--person", this.#cursor.color);
    caret.dataset.name = this.#cursor.name;
    caret.ariaHidden = "true";
    return caret;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const setCursors = StateEffect.define<Cursor[]>();
const cursors = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, { changes, effects, state }) {
    let next = value.map(changes);
    for (const effect of effects) {
      if (!effect.is(setCursors)) continue;
      const { length } = state.doc;
      const ranges = effect.value.flatMap((cursor) => {
        const [from, to] = [cursor.anchor, cursor.head].map((at) => Math.min(at, length)).sort((a, b) => a - b);
        const head = Math.min(cursor.head, length);
        const caret = Decoration.widget({ widget: new Caret(cursor, "caret"), side: 1 }).range(head);
        const name = Decoration.widget({ widget: new Caret(cursor, "caret-name"), side: 2 }).range(state.doc.lineAt(head).to);
        if (from === to) return [caret, name];
        return [caret, name, Decoration.mark({ class: "others-selection", attributes: { style: `--person: ${cursor.color}` } }).range(from, to)];
      });
      next = Decoration.set(ranges, true);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const HANG = 4;
const hang = (view: EditorView): DecorationSet => {
  const lines = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (let at = from; at <= to; ) {
      const line = view.state.doc.lineAt(at);
      const indent = line.text.search(/\S|$/);
      lines.add(line.from, line.from, Decoration.line({ attributes: { style: `--hang:${indent + HANG}ch` } }));
      at = line.to + 1;
    }
  }
  return lines.finish();
};
/** Tells each line how far its second row goes in. */
const hangingLines = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = hang(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) this.decorations = hang(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Text of a gesture that did not end yet. It is not a step to undo. */
const passing = Annotation.define<true>();
/** Someone else wrote it. */
const received = Annotation.define<true>();
const TYPING_PAUSE_MS = 500;

/** Whether nothing of the old text is left. */
function replacesAll({ changes, startState }: Transaction): boolean {
  let isAll = false;
  changes.iterChangedRanges((from, to) => {
    isAll ||= from === 0 && to === startState.doc.length;
  });
  return isAll;
}

export interface DocumentEvents {
  /** The person changed the text, or all of it in one go. Changes made through `write` do not call this. */
  typed: (isAll: boolean) => void;
  /** Undo and redo, wherever the change came from. */
  restored: (isAll: boolean) => void;
  /** The key for undo, before the history has it. True when that took something back that is not in the history. */
  undoes: () => boolean;
  /** The person moved the cursor. */
  cursor: (at: number) => void;
  /** Every change that was made here, also the ones that pass. */
  changed: (changes: ChangeSet) => void;
  /** A gesture took something in the hand, or let go of all of it. The last text of it was in `changed` before. */
  held: (isHeld: boolean) => void;
  /** Where the person is in the text. `null` when they are somewhere else. */
  focused: (range: { anchor: number; head: number } | null) => void;
}

export class ScriptDocument {
  readonly view: EditorView;
  #locked = new Compartment();
  #past = new Compartment();
  #history: Extension;
  /** What a gesture that did not end yet will go back to, and the change that leads there. */
  #held: Held | null = null;
  /** The last text that `write` put here, and how to take it back. */
  #written: { text: string; past: EditorState; back: ChangeSet } | null = null;
  /** Where the last of the marked parts starts. */
  #marked: number | null = null;
  #lastTurn = 0;
  #lastChange = 0;

  readonly #events: DocumentEvents;

  constructor(script: string, events: DocumentEvents) {
    this.#events = events;
    this.#history = steps((_, isAdjacent) => this.#lastTurn === 0 && isAdjacent && performance.now() - this.#lastChange < TYPING_PAUSE_MS);
    this.view = new EditorView({
      state: EditorState.create({
        doc: script,
        extensions: [
          lineNumbers(),
          EditorView.lineWrapping,
          hangingLines,
          highlightActiveLine(),
          highlightActiveLineGutter(),
          drawSelection(),
          bracketMatching(),
          language,
          syntaxHighlighting(colors),
          marks,
          cursors,
          EditorView.domEventHandlers({
            beforeinput: (event) => {
              const way = event.inputType === "historyUndo" ? "undo" : event.inputType === "historyRedo" ? "redo" : null;
              if (!way) return false;
              event.preventDefault();
              return this.#travel(way);
            },
          }),
          this.#past.of(this.#history),
          keymap.of([
            { key: "Mod-z", run: () => events.undoes() || this.#travel("undo"), preventDefault: true },
            { key: "Mod-y", mac: "Mod-Shift-z", run: () => this.#travel("redo"), preventDefault: true },
            { linux: "Ctrl-Shift-z", run: () => this.#travel("redo"), preventDefault: true },
            ...historyKeymap, ...defaultKeymap, indentWithTab]),
          this.#locked.of([]),
          EditorView.contentAttributes.of({ "aria-label": "Script", "aria-description": "Esc, then Tab, leaves it", autocapitalize: "off", autocorrect: "off", spellcheck: "false" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(received))) events.changed(update.changes);
            if (update.docChanged || update.selectionSet || update.focusChanged) events.focused(update.view.hasFocus ? update.state.selection.main : null);
            if (update.docChanged) {
              const change = update.transactions.find((transaction) => transaction.docChanged)!;
              if (change.annotation(passing) || change.annotation(received)) return;
              this.#lastTurn = change.annotation(turn) ?? 0;
              this.#lastChange = performance.now();
              const isAll = replacesAll(change);
              if (change.isUserEvent("undo") || change.isUserEvent("redo")) events.restored(isAll);
              else if (!this.#lastTurn) events.typed(isAll);
            } else if (update.selectionSet && update.transactions.some((transaction) => transaction.isUserEvent("select"))) {
              events.cursor(update.state.selection.main.head);
            }
          }),
        ],
      }),
    });
  }

  get text(): string {
    return this.view.state.doc.toString();
  }

  /** The name of the call that the cursor is in. */
  get callAtCursor(): string | null {
    return callAround(this.text, this.view.state.selection.main.head)?.name ?? null;
  }

  /** Where that name is on the screen. */
  boxOfCall(): Box | null {
    const call = callAround(this.text, this.view.state.selection.main.head);
    const [start, end] = call ? [this.view.coordsAtPos(call.from, 1), this.view.coordsAtPos(call.from + call.name.length, -1)] : [];
    return start && end ? { left: start.left, top: start.top, width: end.right - start.left, height: end.bottom - start.top } : null;
  }

  get canUndo(): boolean {
    return undoDepth(this.view.state) > 0;
  }
  get canRedo(): boolean {
    return redoDepth(this.view.state) > 0;
  }

  /** The text without the gesture that did not end yet. */
  get settled(): string {
    return this.#held?.state.doc.toString() ?? this.text;
  }

  /**
   * Shows text that may still change or be taken back. The history waits outside until then: it
   * would follow every change that passes, and an old step would lose the text that it replaces.
   */
  preview(text: string, follow = false): void {
    if (!this.#held) {
      this.#events.held(true);
      this.#held = { state: this.view.state, back: ChangeSet.empty(this.view.state.doc.length) };
      this.view.dispatch({ effects: this.#past.reconfigure(EditorState.readOnly.of(true)) });
    }
    const { doc } = this.view.state;
    const changes = this.#replace(text, [passing.of(true)], follow);
    if (changes) this.#held.back = changes.invert(doc).compose(this.#held.back);
  }

  /** Takes back what `preview` showed. Returns false when there is nothing to take back. */
  restore(): boolean {
    const isBack = this.#restore();
    if (isBack) this.#events.held(false);
    return isBack;
  }

  #restore(): boolean {
    if (!this.#held) return false;
    const { state, back } = this.#held;
    this.#held = null;
    this.#goBack(back, state);
    return true;
  }

  /** Goes back to before the last `write`, which leaves no step to undo or redo. Returns false when the text is another one now. */
  takeBack(): boolean {
    if (this.#held || this.text !== this.#written?.text) return false;
    const { back, past } = this.#written;
    this.#written = null;
    this.view.dispatch({ effects: this.#past.reconfigure(EditorState.readOnly.of(true)) });
    this.#goBack(back, past);
    return true;
  }

  #goBack(back: ChangeSet, before: EditorState): void {
    if (!back.empty) this.view.dispatch({ changes: back, annotations: passing.of(true) });
    const past = before.field(historyField);
    this.view.dispatch({ effects: this.#past.reconfigure([this.#history, historyField.init(() => past)]) });
  }

  /**
   * Takes in what someone else wrote. It is not a step to undo here, and the steps that are go on
   * working around it. A gesture that did not end yet keeps its text, and so does what it goes back to.
   * What they wrote over a value in the hand is theirs, until the hand gives that value again.
   */
  receive(specs: ChangeSpec[]): void {
    const changes = ChangeSet.of(specs, this.view.state.doc.length);
    if (changes.empty) return;
    const annotations = [received.of(true), Transaction.addToHistory.of(false)];
    if (this.#held) this.#held = under(this.#held, this.view.state.doc, changes, annotations);
    this.view.dispatch({ changes, annotations });
  }

  showCursors(all: Cursor[]): void {
    this.view.dispatch({ effects: setCursors.of(all) });
  }

  /** Replaces the text. One `id` is one step to undo. */
  write(text: string, id: number, follow = false): void {
    const isHeld = this.#restore();
    const past = this.view.state;
    const changes = this.#replace(text, [turn.of(id)], follow);
    this.#written = changes && { text, past, back: changes.invert(past.doc) };
    if (isHeld) this.#events.held(false);
  }

  /** Touches only what differs, so that the cursor and the marks stay, and what others write between two changes. */
  #replace(text: string, annotations: Annotation<unknown>[], follow: boolean): ChangeSet | null {
    const old = this.text;
    if (text === old) return null;
    const pieces = differences(old, text);
    const changes = this.view.state.changes(pieces);
    const last = pieces.at(-1)!;
    // The start of the line: following its end would push the names of the parts out of sight.
    const line = text.lastIndexOf("\n", changes.mapPos(last.to, 1) - 1) + 1;
    this.view.dispatch({
      changes,
      annotations,
      effects: follow ? EditorView.scrollIntoView(line, { y: "nearest", yMargin: 48 }) : [],
    });
    return changes;
  }

  /** While Claude writes, the person can read and select but not type. */
  lock(locked: boolean): void {
    this.view.dispatch({ effects: this.#locked.reconfigure(locked ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []) });
  }

  markError(line: number | null): void {
    this.view.dispatch({ effects: setMarks.of({ error: line }) });
  }

  /** Marks the lines of the selected parts, and can bring the last of them into sight. */
  markParts(parts: Range[], isRevealed: boolean): void {
    const effects: StateEffect<unknown>[] = [setMarks.of({ parts })];
    const last = parts.at(-1);
    this.#marked = last?.from ?? null;
    if (last && isRevealed) effects.push(reveal(last.from));
    this.view.dispatch({ effects });
  }

  /** Brings the last of the marked parts into sight again, after the panel got another size. */
  revealParts(): void {
    if (this.#marked !== null) this.view.dispatch({ effects: reveal(Math.min(this.#marked, this.view.state.doc.length)) });
  }

  goTo(line: number): void {
    const { from } = this.view.state.doc.line(Math.min(line, this.view.state.doc.lines));
    this.view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center", xMargin: 16 }) });
    this.view.focus();
  }

  #travel(way: "undo" | "redo"): boolean {
    const made = travel(this.view.state, way);
    if (made.length) this.view.dispatch(made);
    return made.length > 0;
  }

  undo(): void {
    this.restore();
    this.#travel("undo");
  }

  redo(): void {
    this.restore();
    this.#travel("redo");
  }
}
