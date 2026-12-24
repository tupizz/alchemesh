import { useState } from "react";
import { FORMATS } from "../engine/types.ts";
import { Check, Download, GitHub, Link, Logo, Redo, Undo } from "./icons.tsx";
import { People } from "./People.tsx";
import type { State, Studio } from "./studio.ts";

export function TopBar({ studio, state }: { studio: Studio | null; state: State }) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    await studio?.share();
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  const empty = state.parts.length === 0;
  return (
    <header>
      <h1>
        <Logo />
        Alchemesh
      </h1>
      <div className="actions">
        <People studio={studio} state={state} />
        <button type="button" aria-label="Undo" title="Undo" disabled={!state.canUndo || state.busy} onClick={() => studio?.document.undo()}>
          <Undo />
        </button>
        <button type="button" aria-label="Redo" title="Redo" disabled={!state.canRedo || state.busy} onClick={() => studio?.document.redo()}>
          <Redo />
        </button>
        {!state.room && (
          <button type="button" className="wide" aria-label={copied ? "Copied" : "Copy link"} disabled={state.busy} onClick={() => void share()}>
            {copied ? <Check /> : <Link />}
            <span>{copied ? "Copied" : "Copy link"}</span>
          </button>
        )}
        <button type="button" className="wide" aria-label="Download" popoverTarget="formats" disabled={empty}>
          <Download />
          <span>Download</span>
        </button>
        <div id="formats" popover="auto" role="menu" aria-label="Download">
          {FORMATS.map((format) => (
            <button key={format} type="button" role="menuitem" popoverTarget="formats" onClick={() => void studio?.download(format)}>
              .{format}
            </button>
          ))}
        </div>
        <a href="https://github.com/tupizz/alchemesh" target="_blank" rel="noreferrer" aria-label="Alchemesh on GitHub">
          <GitHub />
        </a>
      </div>
    </header>
  );
}
