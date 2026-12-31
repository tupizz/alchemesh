import { decodeSnapshot, Doc, encodeStateAsUpdate, equalSnapshots, snapshot, type Map as YMap, type Text } from "yjs";

/** The script of a shared scene. */
export const scriptOf = (doc: Doc): Text => doc.getText("script");

/** From which of their letters on somebody has which turn. */
export type Turn = [from: number, turn: number];
/** Only values that come at the same moment are compared. */
export const MOST_TURNS = 20;
export const isTurn = (value: unknown): value is Turn => Array.isArray(value) && value.length === 2 && value.every((one) => Number.isSafeInteger(one) && one >= 0);

/** Whether a page writes this for the person with this number. */
export const isTurnsOf = (person: string, value: unknown): boolean => /^\d{1,10}$/.test(person) && Array.isArray(value) && value.length <= MOST_TURNS && value.every(isTurn);

/** The turns of each person, by their number. Whoever can edit can write anything here. */
export const turnsOf = (doc: Doc): YMap<unknown> => doc.getMap("turns");

/** A new room starts with this. */
export function firstState(script: string): Uint8Array {
  const doc = new Doc();
  scriptOf(doc).insert(0, script);
  const state = encodeStateAsUpdate(doc);
  doc.destroy();
  return state;
}

/**
 * The document, or `null` when that snapshot of the store has all of it. A part would not do: whoever brings it
 * back could not tell whether the room has other letters under the same numbers by then.
 */
export function missingFrom(state: Uint8Array, doc: Doc): Uint8Array | null {
  return equalSnapshots(decodeSnapshot(state), snapshot(doc)) ? null : encodeStateAsUpdate(doc);
}
