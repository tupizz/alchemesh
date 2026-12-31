import { decodeSnapshot, Doc, encodeStateAsUpdate, equalSnapshots, snapshot, type Text } from "yjs";

/** The script of a shared scene. */
export const scriptOf = (doc: Doc): Text => doc.getText("script");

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
