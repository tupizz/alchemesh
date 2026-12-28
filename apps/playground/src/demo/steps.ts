/** The scripts of a demo without playing it, for the tests and the pictures. */
import { replaceOnce } from "../language/replace.ts";
import type { Demo, Reply } from "./demo.ts";

/** The script after each change of the reply. */
export function* scriptsOf({ answers }: Reply, before: string): Generator<string> {
  let script = before;
  for (const { blocks } of answers) {
    for (const block of blocks) {
      if (!("tool" in block) || !block.tool.endsWith("_script")) continue;
      const { script: whole, old_text, new_text } = block.input as Record<string, string>;
      const next = whole === undefined ? replaceOnce(script, old_text, new_text) : { script: whole };
      if ("error" in next) throw new Error(`${next.error} It was: ${old_text}`);
      yield (script = next.script);
    }
  }
}

/** The script of the scene on its card. */
export function cardScript({ card, first, then }: Demo): string {
  let script = "";
  for (const reply of card === "first" ? [first] : [first, ...then]) for (const next of scriptsOf(reply, script)) script = next;
  return script;
}
