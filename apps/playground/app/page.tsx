import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readRows } from "../src/language/operations.ts";
import { Editor } from "../src/studio/Editor.tsx";

/** What the reference says about each operation goes into the page when it is built. */
const reference = (name: string) => readFile(join(process.cwd(), "../../docs/reference", `${name}.md`), "utf8");

/** A name for this build of the engine. Another one may make another shape from the same script. */
const engine = async () => createHash("sha256").update(await readFile(join(process.cwd(), "../../wasm/alchemesh.wasm"))).digest("hex").slice(0, 12);

export default async function Page() {
  return <Editor operations={readRows(await reference("operations"), await reference("language-and-formats"))} engine={await engine()} />;
}
