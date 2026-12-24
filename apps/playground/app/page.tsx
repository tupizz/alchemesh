import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readRows } from "../src/language/operations.ts";
import { Editor } from "../src/studio/Editor.tsx";

/** What the reference says about each operation goes into the page when it is built. */
const reference = (name: string) => readFile(join(process.cwd(), "../../docs/reference", `${name}.md`), "utf8");

export default async function Page() {
  return <Editor operations={readRows(await reference("operations"), await reference("language-and-formats"))} />;
}
