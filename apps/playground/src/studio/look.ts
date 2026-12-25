/** What a model gets when it looks at the scene. */
import type { Engine } from "../engine/engine.ts";
import { toPicture } from "../engine/picture.ts";
import type { Sight, View } from "../engine/types.ts";
import type { Viewer } from "../viewer/viewer.ts";

/** An empty name stands for the whole scene. */
export async function look(viewer: Viewer | null, engine: Engine, view: View, part: string): Promise<Sight> {
  const photo = viewer?.photograph(view, part);
  if (photo) return { picture: await toPicture(photo.canvas), words: photo.isCut ? `What stands in front of ${part} is cut away in this picture.` : "" };
  return {
    picture: await engine.look(view, part),
    words: "The page cannot draw now, so this is a plain preview from the engine. The light and some colours are not what the person sees.",
  };
}
