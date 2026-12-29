import { useState } from "react";
import { Cross } from "./icons.tsx";
import { greyIn, plain } from "./plain.ts";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

/** What is wrong with the scene, for somebody who does not have the script in sight. */
export function Said({ studio, state }: { studio: Studio | null; state: State }) {
  const [closed, setClosed] = useState<string | null>(null);
  const { error, warnings, absent, busy, work, trouble, opening } = state;
  // The model corrects its own errors, and the scene has its own words while it is not there.
  if (!studio || busy || work || trouble || opening) return null;
  if (error)
    return (
      <div className="waits said" role="alert">
        <span>{error.file ? error.message : error.line ? `The script has an error in line ${error.line}` : "The script has an error"}</span>
        <button type="button" onClick={() => (error.file ? studio.pickFiles() : studio.showScript(error.line))}>
          {error.file ? "Choose file" : "Show"}
        </button>
      </div>
    );
  const isGrey = absent.length > 0;
  const all = [...new Set([...(isGrey ? [greyIn(state)] : []), ...warnings.flatMap(plain)])];
  const words = all.join("\n");
  if (!words || words === closed) return null;
  return (
    <div className="waits said" role="status" aria-label="About the scene">
      <span className="told">{words}</span>
      {isGrey && (
        <button type="button" onClick={() => studio.pickFiles()}>
          {absent.length > 1 ? "Choose files" : "Choose file"}
        </button>
      )}
      <button type="button" className="icon" aria-label="Close" data-tip onClick={() => setClosed(words)}>
        <Cross />
      </button>
    </div>
  );
}
