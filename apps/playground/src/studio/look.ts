/** What a model gets when it looks at the scene. */
import type { Engine } from "../engine/engine.ts";
import { toPicture } from "../engine/picture.ts";
import type { Part, Picture, Sight, View } from "../engine/types.ts";
import type { Viewer } from "../viewer/viewer.ts";

export interface Stage {
  viewer: Viewer | null;
  engine: Engine;
  parts: readonly Part[];
  /** The parts are what the script makes as it is now. */
  isCurrent: boolean;
  /** The scene has a motion. */
  moves: boolean;
}

export const COPIES = " copies";
export const EARLIER = "This is an earlier scene: the script as it is now has an error, or still runs.";

/** An empty name stands for the whole scene. */
export async function look({ viewer, engine, parts, isCurrent, moves }: Stage, view: View, name: string): Promise<Sight> {
  const part = name ? find(parts, name) : null;
  if (part === undefined) throw new Error(`There is no part named ${name}. The parts are: ${parts.map(({ name }) => name).join(", ")}.`);
  const words = isCurrent ? [] : [EARLIER];
  if (moves) words.push("The scene moves, and this is its first moment.");
  const photo = viewer?.photograph(view, part?.name ?? null);
  let picture: Picture;
  if (photo) {
    picture = await toPicture(photo.canvas);
    if (part?.name.endsWith(COPIES)) words.push(`This shows all ${part.matrices.length} copies of ${part.name.slice(0, -COPIES.length)}.`);
    if (photo.isAlone) words.push(`Other parts hide ${name} from here, so it is shown alone.`);
  } else {
    picture = await engine.look(view, part ? engineName(part, name) : "");
    words.push("The page cannot draw now, so this is a plain preview from the engine. The light and some colours are not what the person sees.");
  }
  return { picture, words: words.join(" ") };
}

/** The engine gives a name to each copy, and the page has all of them as one part. */
function find(parts: readonly Part[], name: string): Part | undefined {
  const [, base, number] = /^(.+)_(0|[1-9]\d*)$/.exec(name) ?? [];
  const known = (name: string) => parts.find((part) => part.name === name);
  const all = base === undefined ? undefined : known(base + COPIES);
  return known(name) ?? known(name + COPIES) ?? (all && Number(number) < all.matrices.length ? all : undefined);
}

/** It can only show one of the copies. */
function engineName({ name }: Part, asked: string): string {
  if (!name.endsWith(COPIES)) return name;
  const base = name.slice(0, -COPIES.length);
  return asked === base || asked === name ? `${base}_0` : asked;
}
