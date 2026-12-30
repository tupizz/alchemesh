/**
 * The steps to undo of what a hand or a model wrote. Each knows what it left in the text, and where that
 * is now. What somebody else changed since then is theirs: undo leaves it, and takes back the rest.
 */
import { history, invertedEffects, redo, undo } from "@codemirror/commands";
import { Annotation, type ChangeDesc, ChangeSet, type EditorState, type Extension, StateEffect, type Text, Transaction } from "@codemirror/state";
import { differences } from "../language/diff.ts";
import type { Range } from "../language/reading.ts";
import { isSameStep } from "../language/values.ts";

/** One place that was changed: what is there, and what was there before. */
interface Place {
  from: number;
  to: number;
  /** `null` once somebody else wrote over this and the place beside it in one go. */
  text: string | null;
  old: string;
}

/** Changes with the same number undo together. */
export const turn = Annotation.define<number>();
/** Long answers of a model arrive in many pieces, and each of them is one of these. */
const MOST_STEPS = 500;

/** The places of changes, in the text after them. */
function placesOf(changes: ChangeSet, before: Text, after: Text): Place[] {
  const places: Place[] = [];
  changes.iterChanges((fromOld, toOld, from, to) => void places.push({ from, to, text: after.sliceString(from, to), old: before.sliceString(fromOld, toOld) }));
  return places;
}

/** Where an end of a place is after the changes. What was changed there is in the place, and what was only put beside it when `takes` says so. */
type Mapped = (at: number, end: "from" | "to", takes: boolean) => number;
/** For as many places as there are: `mapPos` goes through all the changes for each of them. */
function mappedBy(changes: ChangeDesc): Mapped {
  const all: [from: number, to: number, newFrom: number, newTo: number][] = [];
  changes.iterChangedRanges((...range) => void all.push(range));
  return (at, end, takes) => {
    let [low, high] = [0, all.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (all[middle][0] <= at) low = middle + 1;
      else high = middle;
    }
    if (!low) return at;
    const [from, to, newFrom, newTo] = all[low - 1];
    if (from === to && at === from) return (end === "from") === takes ? newFrom : newTo;
    if (at >= to) return newTo + at - to;
    return at === from || end === "from" ? newFrom : newTo;
  };
}

/** A place that somebody else writes over is the one of their words. What they write beside it is not in it. */
function moved(place: Place, mapped: Mapped): Place {
  const [a, b] = [mapped(place.from, "from", false), mapped(place.to, "to", false)];
  return { ...place, from: Math.min(a, b), to: Math.max(a, b) };
}

/** Where the place is, or `null` when what is there now is of somebody else. */
function own(place: Place, text: Text): Place | null {
  const now = text.sliceString(place.from, place.to);
  if (now === place.text) return place;
  // Where something was taken away, others can write. Only another step of the same kind takes its place.
  return place.text === "" && !isSameStep(place.old, now) ? { ...place, from: place.to } : null;
}

const step = StateEffect.define<{ turn: number; places: Place[] }>({
  map: ({ turn, places }, changes) => {
    const mapped = mappedBy(changes);
    const all: Place[] = [];
    for (const place of places) {
      const next = moved(place, mapped);
      const last = all.at(-1);
      if (last && next.from < last.to) all[all.length - 1] = { from: last.from, to: Math.max(last.to, next.to), text: null, old: "" };
      else all.push(next);
    }
    return { turn, places: all };
  },
});
const stepOf = (transaction: Transaction) => transaction.effects.find((effect) => effect.is(step))?.value;

/** What undo leaves at a place, and where. The history puts old text beside that of somebody else, and one of the two is too much. */
function back(place: Place, mapped: Mapped, { startState, newDoc }: Transaction): { from: number; to: number; insert: string } {
  const [from, to] = [mapped(place.from, "from", true), mapped(place.to, "to", true)];
  if (!own(place, startState.doc)) return { from, to, insert: startState.doc.sliceString(place.from, place.to) };
  if (place.text) return { from, to, insert: place.old };
  // It comes back beside what others wrote there since.
  const { length } = place.old;
  const at = [from, to - length].find((at) => at >= from && at + length <= to && newDoc.sliceString(at, at + length) === place.old);
  return { from: at ?? to, to: at === undefined ? to : at + length, insert: place.old };
}

/** `joins` says whether something typed goes on with the step before it. */
export const steps = (joins: (typed: Transaction, isAdjacent: boolean) => boolean): Extension => [
  history({ minDepth: MOST_STEPS, newGroupDelay: Number.MAX_SAFE_INTEGER, joinToEvent: (transaction, isAdjacent) => !transaction.annotation(turn) && joins(transaction, isAdjacent) }),
  invertedEffects.of((transaction) => {
    const { changes, startState, newDoc } = transaction;
    const id = transaction.annotation(turn);
    if (id) return changes.empty ? [] : [step.of({ turn: id, places: placesOf(changes, startState.doc, newDoc) })];
    const last = stepOf(transaction);
    if (!last) return [];
    const mapped = mappedBy(changes);
    const places = last.places.map((place) => {
      const { from, to } = back(place, mapped, transaction);
      return { from, to, text: place.text === null ? null : place.old, old: place.text ?? "" };
    });
    return [step.of({ turn: last.turn, places })];
  }),
];

/** Goes one step back or forward, past those that have nothing left to change. The transactions belong together. */
export function travel(state: EditorState, way: "undo" | "redo"): Transaction[] {
  const made: Transaction[] = [];
  const { doc } = state;
  let last: number | undefined;
  for (;;) {
    let next: Transaction | undefined;
    (way === "undo" ? undo : redo)({ state, dispatch: (transaction) => (next = transaction) });
    if (!next) return made;
    const { places, turn } = stepOf(next) ?? { places: [] };
    if (!state.doc.eq(doc) && (turn === undefined || turn !== last)) return made;
    last = turn;
    made.push(next);
    const { newDoc } = next;
    const mapped = mappedBy(next.changes);
    const repairs = places.map((place) => back(place, mapped, next!)).filter(({ from, to, insert }) => newDoc.sliceString(from, to) !== insert);
    if (repairs.length) made.push(next.state.update({ changes: repairs, annotations: Transaction.addToHistory.of(false) }));
    ({ state } = made.at(-1)!);
  }
}

/** A gesture that did not end yet: the text and the steps without it, and the changes that lead there. */
export interface Held {
  state: EditorState;
  back: ChangeSet;
}

/**
 * What is left of a place, in the text of before, once somebody else took away the rest of its line. They had not heard of the last move of the
 * hand, so they could not take that away too, and it is no word of theirs.
 */
function leftovers({ from, to }: Range, text: Text, gone: readonly Range[]): Range[] {
  const isGone = (from: number, to: number) => from < to && gone.some((range) => range.from <= from && to <= range.to);
  const kept: Range[] = [];
  let last = from;
  for (const range of gone) {
    if (range.from >= to) break;
    if (range.from > last) kept.push({ from: last, to: range.from });
    last = Math.max(last, range.to);
  }
  if (last < to) kept.push({ from: last, to });
  return kept.filter((piece) => {
    const line = text.lineAt(piece.from);
    // More than one line is no rest of a line.
    if (piece.to > line.to || !isGone(line.from, piece.from)) return false;
    return piece.to === text.length || isGone(piece.to, Math.min(line.to + 1, text.length));
  });
}

/** The same after somebody else changed `text`, which has the gesture. What they wrote over it stays when the hand gives up. */
export function under({ state, back }: Held, text: Text, changes: ChangeSet, annotations: Annotation<unknown>[]): Held {
  const now = changes.apply(text);
  const left: Place[] = [];
  const mapped = mappedBy(changes);
  const gone: Range[] = [];
  changes.iterChangedRanges((from, to) => void gone.push({ from, to }));
  let isWhole = true;
  back.iterChanges((from, to, _from, _to, old) => {
    const rests = leftovers({ from, to }, text, gone);
    const place = own(moved({ from, to, text: text.sliceString(from, to), old: old.toString() }, mapped), now);
    if (rests.length) left.push(...rests.map(({ from, to }) => ({ from: mapped(from, "from", false), to: mapped(to, "to", false), text: null, old: "" })));
    else if (place) left.push(place);
    if (rests.length || !place) isWhole = false;
  });
  if (isWhole) return { state: state.update({ changes: changes.map(back), annotations }).state, back: back.map(changes, true) };
  const rest = ChangeSet.of(left.map(({ from, to, old }) => ({ from, to, insert: old })), now.length);
  return { state: state.update({ changes: differences(state.doc.toString(), rest.apply(now).toString()), annotations }).state, back: rest };
}
