import { Doc, encodeStateAsUpdate, type Text } from "yjs";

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
