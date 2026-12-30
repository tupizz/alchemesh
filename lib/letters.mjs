/**
 * alchemesh/letters - The letters of `text3d(..., font="round")` and `font="plain"`.
 *
 * The engine knows the names and not the fonts, so a page asks for a file with the first script that names one.
 */
import { bytesOf } from "./person.mjs";

/** The fonts of this package, by the name to attach them with. Bundlers follow these addresses. */
const FILES = {
  "letters:round": () => new URL("../assets/letters/round.ttf", import.meta.url),
  "letters:plain": () => new URL("../assets/letters/plain.ttf", import.meta.url),
};

/** The bytes to attach with `session.insertAsset(name, bytes)`. Without `file` it is the one of this package. */
export async function loadLetters(name, file) {
  if (!Object.hasOwn(FILES, name)) throw new Error(`There are no letters '${name}'. The names are ${Object.keys(FILES).join(" and ")}`);
  return bytesOf(file ?? FILES[name](), "of the letters");
}

/** The name of the file that an error of the engine asks for, when it has letters. */
export function lettersIn(error) {
  return /attach '(letters:[^']*)'/.exec(error?.message ?? error)?.[1] ?? null;
}
