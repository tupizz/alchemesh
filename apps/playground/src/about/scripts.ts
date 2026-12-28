/** The scripts of the objects on the page, and the files that the engine makes from them. Only the build reads this. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { TO_EDITOR } from "../addresses.ts";
import { toLink } from "../studio/share.ts";
import { pack } from "./pack.ts";
import { STATIONS } from "./stations.ts";
import { LAMP, TABLE } from "./table.ts";

/** Every object on the page, by the name of its script. */
export const FILES = [...new Set([LAMP, ...TABLE, ...STATIONS].map(({ id }) => id))];

export const readScript = (id: string) => readFile(join(process.cwd(), "src/about/objects", `${id}.alchemesh`), "utf8");

/** A link that opens the script in the editor. */
export const editorLink = async (id: string) => toLink(await readScript(id), TO_EDITOR);

const shipped = (path: string) => readFile(join(process.cwd(), "../..", path));

export async function build(id: string): Promise<Uint8Array<ArrayBuffer>> {
  const [engine, people, script] = await Promise.all([
    shipped("wasm/alchemesh.wasm").then(loadAlchemesh),
    loadPeople({ module: shipped("wasm/alchemesh-person.wasm"), body: shipped("assets/person/person.bin") }),
    readScript(id),
  ]);
  const session = engine.createSession();
  try {
    people.during(session, () => session.eval(script, { strict: true }));
    return await pack(session.exportSceneBytes("glb"));
  } finally {
    session.free();
  }
}
