/**
 * alchemesh/letters - The letters of `text3d(..., font="round")` and `font="plain"`.
 *
 * The engine knows the names and not the fonts, so a page asks for a file with the first script that names one.
 */
import { bytesOf } from "./person.mjs";

/** The names to attach the fonts of this package with. */
const NAMES = ["letters:round", "letters:plain"];

/** Whole addresses, because bundlers and the host of the service follow no other kind. */
const own = (name) => (name === "letters:round" ? new URL("../assets/letters/round.ttf", import.meta.url) : new URL("../assets/letters/plain.ttf", import.meta.url));

/** The bytes to attach with `session.insertAsset(name, bytes)`. Without `file` it is the one of this package. */
export async function loadLetters(name, file) {
  if (!NAMES.includes(name)) throw new Error(`There are no letters '${name}'. The names are ${NAMES.join(" and ")}`);
  return bytesOf(file ?? own(name), "of the letters");
}

/** The name of the file that an error of the engine asks for, when it has letters. */
export function lettersIn(error) {
  return /attach '(letters:[^']*)'/.exec(error?.message ?? error)?.[1] ?? null;
}
