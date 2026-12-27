/** The scripts of the objects on the page, and the files that the engine makes from them. Only the build reads this. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { toLink } from "../studio/share.ts";

export const readScript = (id: string) => readFile(join(process.cwd(), "src/about/objects", `${id}.alchemesh`), "utf8");

/** A link that opens the script in the editor. */
export const editorLink = async (id: string) => toLink(await readScript(id), "/");

export async function build(id: string): Promise<Uint8Array<ArrayBuffer>> {
  const engine = await loadAlchemesh(await readFile(join(process.cwd(), "../../wasm/alchemesh.wasm")));
  const session = engine.createSession();
  try {
    session.eval(await readScript(id), { strict: true });
    return new Uint8Array(session.exportSceneBytes("glb"));
  } finally {
    session.free();
  }
}
