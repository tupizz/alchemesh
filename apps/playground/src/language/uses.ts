/** What a script does with a part besides showing it. */
import { callAround } from "./change.ts";
import { usesOf } from "./parts.ts";
import { call, closing } from "./reading.ts";
import { statements } from "./statements.ts";

const CUTS = new Set(["cut", "sub", "diff", "smooth_cut", "scut"]);
/** They read the part, and make nothing from it. */
const MEASURES = /^(?:size_[xyz]|volume|section(?:_\w+)?|clearance|height_at|features|grounded|connected)$/;

/** The statements that the part cuts something for, by their names. Empty when the script needs it for anything else too. */
export function onlyCuts(script: string, part: string): string[] {
  const all = statements(script);
  const cuts = new Set<string>();
  for (const use of usesOf(script, part)) {
    const { name, from } = all.find(({ from, to }) => from <= use.from && use.to <= to)!;
    const around = callAround(script, use.from);
    if (name === part || (around && MEASURES.test(around.name))) continue;
    if (name === null || use.isText || !around || !CUTS.has(around.name)) return [];
    const { args } = call(script, { from: around.from, to: closing(script, around.from + around.name.length + 1, script.length) + 1 });
    // `cut(body, tool)` has what it cuts before the tool, and `body | cut(tool)` has it outside.
    const tool = args[/\|\s*$/.test(script.slice(from, around.from)) ? 0 : 1];
    if (!tool || use.from < tool.from || use.to > tool.to) return [];
    cuts.add(name);
  }
  return [...cuts];
}
