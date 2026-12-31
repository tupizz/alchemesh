import { decodeSnapshot, Doc, encodeStateAsUpdate, encodeStateVector, equalSnapshots, snapshot, type Text } from "yjs";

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

/** What is in the document and not in that snapshot of the store, or `null` when the store has all of it. */
export function missingFrom(state: Uint8Array, doc: Doc): Uint8Array | null {
  const stored = decodeSnapshot(state);
  return equalSnapshots(stored, snapshot(doc)) ? null : encodeStateAsUpdate(doc, encodeStateVector(stored.sv));
}
