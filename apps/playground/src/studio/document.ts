/** The script, in CodeMirror. It holds the text and the undo history for the whole page. */
import { defaultKeymap, history, historyField, historyKeymap, indentWithTab, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { Annotation, Compartment, EditorState, type Extension, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { tags } from "@lezer/highlight";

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
  { tag: tags.function(tags.variableName), color: "var(--code-call)" },
  { tag: tags.definition(tags.variableName), color: "var(--code-name)", fontWeight: "600" },
  { tag: tags.propertyName, color: "var(--code-property)" },
  { tag: tags.operator, color: "var(--code-operator)" },
]);

const setMarks = StateEffect.define<{ error?: number | null; part?: { from: number; to: number } | null }>();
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
      if (next.part !== undefined) {
        const lines = [];
        if (next.part) for (let n = doc.lineAt(next.part.from).number; n <= doc.lineAt(next.part.to).number; n++) lines.push(partLine.range(doc.line(n).from));
        part = Decoration.set(lines);
      }
    }
    return { error, part };
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.part),
    EditorView.decorations.from(field, (value) => value.error),
  ],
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

/** Changes with the same number undo together. */
const turn = Annotation.define<number>();
/** Text of a gesture that did not end yet. It is not a step to undo. */
const passing = Annotation.define<true>();
const TYPING_PAUSE_MS = 500;

export interface DocumentEvents {
  /** The person changed the text. Changes made through `write` do not call this. */
  typed: () => void;
  /** Undo and redo, wherever the change came from. */
  restored: () => void;
  /** The person moved the cursor. */
  cursor: (at: number) => void;
}

export class ScriptDocument {
  readonly view: EditorView;
  #locked = new Compartment();
  #past = new Compartment();
  #history: Extension;
  /** What a gesture that did not end yet will go back to. */
  #held: { text: string; history: unknown } | null = null;
  #lastTurn = 0;
  #lastChange = 0;

  constructor(script: string, events: DocumentEvents) {
    this.#history = history({
      newGroupDelay: Number.MAX_SAFE_INTEGER,
      joinToEvent: (transaction, adjacent) => {
        const id = transaction.annotation(turn) ?? 0;
        if (id !== this.#lastTurn) return false;
        return id > 0 || (adjacent && performance.now() - this.#lastChange < TYPING_PAUSE_MS);
      },
    });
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
          this.#past.of(this.#history),
          keymap.of([...historyKeymap, ...defaultKeymap, indentWithTab]),
          this.#locked.of([]),
          EditorView.contentAttributes.of({ "aria-label": "Script", autocapitalize: "off", autocorrect: "off", spellcheck: "false" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const change = update.transactions.find((transaction) => transaction.docChanged)!;
              if (change.annotation(passing)) return;
              this.#lastTurn = change.annotation(turn) ?? 0;
              this.#lastChange = performance.now();
              if (change.isUserEvent("undo") || change.isUserEvent("redo")) events.restored();
              else if (!this.#lastTurn) events.typed();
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

  get canUndo(): boolean {
    return undoDepth(this.view.state) > 0;
  }
  get canRedo(): boolean {
    return redoDepth(this.view.state) > 0;
  }

  /** The text without the gesture that did not end yet. */
  get settled(): string {
    return this.#held?.text ?? this.text;
  }

  /**
   * Shows text that may still change or be taken back. The history waits outside until then: it
   * would follow every change that passes, and an old step would lose the text that it replaces.
   */
  preview(text: string): void {
    if (!this.#held) {
      this.#held = { text: this.text, history: this.view.state.field(historyField) };
      this.view.dispatch({ effects: this.#past.reconfigure(EditorState.readOnly.of(true)) });
    }
    this.#replace(text, [passing.of(true)], false);
  }

  /** Takes back what `preview` showed. Returns false when there is nothing to take back. */
  restore(): boolean {
    if (!this.#held) return false;
    const { text, history } = this.#held;
    this.#held = null;
    this.#replace(text, [passing.of(true)], false);
    this.view.dispatch({ effects: this.#past.reconfigure([this.#history, historyField.init(() => history)]) });
    return true;
  }

  /** Replaces the text. One `id` is one step to undo. */
  write(text: string, id: number, follow = false): void {
    this.restore();
    this.#replace(text, [turn.of(id)], follow);
  }

  /** Touches only the part of the text that differs, so that the cursor and the marks stay. */
  #replace(text: string, annotations: Annotation<unknown>[], follow: boolean): void {
    const old = this.text;
    if (text === old) return;
    let from = 0;
    while (from < old.length && from < text.length && old[from] === text[from]) from++;
    let end = 0;
    while (end < old.length - from && end < text.length - from && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
    const insert = text.slice(from, text.length - end);
    // The start of the line: following its end would push the names of the parts out of sight.
    const line = text.lastIndexOf("\n", from + insert.length - 1) + 1;
    this.view.dispatch({
      changes: { from, to: old.length - end, insert },
      annotations,
      effects: follow ? EditorView.scrollIntoView(line, { y: "nearest", yMargin: 48 }) : [],
    });
  }

  /** While Claude writes, the person can read and select but not type. */
  lock(locked: boolean): void {
    this.view.dispatch({ effects: this.#locked.reconfigure(locked ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []) });
  }

  markError(line: number | null): void {
    this.view.dispatch({ effects: setMarks.of({ error: line }) });
  }

  markPart(range: { from: number; to: number } | null, reveal: boolean): void {
    const effects: StateEffect<unknown>[] = [setMarks.of({ part: range })];
    if (range && reveal) effects.push(EditorView.scrollIntoView(range.from, { y: "nearest", yMargin: 64, xMargin: 16 }));
    this.view.dispatch({ effects });
  }

  goTo(line: number): void {
    const { from } = this.view.state.doc.line(Math.min(line, this.view.state.doc.lines));
    this.view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center", xMargin: 16 }) });
    this.view.focus();
  }

  undo(): void {
    this.restore();
    undo(this.view);
  }

  redo(): void {
    this.restore();
    redo(this.view);
  }
}
