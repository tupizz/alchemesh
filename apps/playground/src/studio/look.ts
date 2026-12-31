/** What a model gets when it looks at the scene. */
import type { Engine } from "../engine/engine.ts";
import { toPicture } from "../engine/picture.ts";
import type { Part, Picture, Sight, View } from "../engine/types.ts";
import { baseOf, COPIES, indexOf, isSet, numberAt } from "../language/copies.ts";
import type { Photo } from "../viewer/photo.ts";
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

export const EARLIER = "This is an earlier scene: the script as it is now has an error, or still runs.";

/** An empty name stands for the whole scene. */
export async function look({ viewer, engine, parts, isCurrent, moves }: Stage, view: View, name: string): Promise<Sight> {
  const part = name ? find(parts, name) : null;
  if (part === undefined) throw new Error(`There is no part named ${name}. The parts are: ${parts.map(({ name }) => name).join(", ")}.`);
  const words = isCurrent ? [] : [EARLIER];
  if (moves) words.push("The scene moves, and this is its first moment.");
  const photo = viewer?.photograph(view, part?.name ?? null);
  let picture = photo && (await develop(viewer!, photo.canvas));
  if (photo && picture) {
    if (photo.name && isSet(photo.name)) words.push(`This shows all ${part!.matrices.length} copies of ${baseOf(photo.name)}.`);
    if (photo.unseenFrom.length) words.push(unseen(name, view, photo));
    if (photo.isAlone) words.push(`Other parts hide ${name} from here, so it is shown alone.`);
  } else {
    picture = await engine.look(view, part ? engineName(part, name) : "");
    words.push("The page cannot draw now, so this is a plain preview from the engine. The light and some colours are not what the person sees.");
    if (part && isSet(part.name)) words.push(`It shows one of the ${part.matrices.length} copies of ${baseOf(part.name)}.`);
  }
  return { picture, words: words.join(" ") };
}

/** `null` when the card was lost in the middle of the photo, which is black then. The page only hears of that after a pause. */
export async function develop(viewer: Viewer, photo: OffscreenCanvas): Promise<Picture | null> {
  const picture = await toPicture(photo);
  return viewer.canDraw ? picture : null;
}

function unseen(name: string, asked: View, { view, name: shown, unseenFrom }: Photo): string {
  const why = "(too thin or too small, or a sheet with one side)";
  if (shown === null) return `No view shows ${name} ${why}, so this is the whole scene.`;
  const [small, large] = asked === "quad" ? ["small ", "large "] : ["", ""];
  const views = `${new Intl.ListFormat("en").format(unseenFrom)} view${unseenFrom.length > 1 ? "s" : ""}`;
  return `${name} cannot be seen in the ${small}${views} ${why}${view === asked ? "" : `, so this is the ${large}${view} view`}.`;
}

/** The engine gives a name to each copy, and the page has all of them as one part. */
function find(parts: readonly Part[], name: string): Part | undefined {
  const [, base, number] = /^(.+)_(0|[1-9]\d*)$/.exec(name) ?? [];
  const known = (name: string) => parts.find((part) => part.name === name);
  const all = base === undefined ? undefined : known(base + COPIES);
  return known(name) ?? known(name + COPIES) ?? (all && indexOf(all, Number(number)) >= 0 ? all : undefined);
}

/** It can only show one of the copies. */
function engineName(part: Part, asked: string): string {
  const { name } = part;
  if (!isSet(name)) return name;
  const base = baseOf(name);
  return asked === base || asked === name ? `${base}_${numberAt(part, 0)}` : asked;
}
