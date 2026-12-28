import { Mark } from "../brand/Mark.tsx";
import { FORMATS } from "../engine/types.ts";
import { CommandButton } from "./CommandButton.tsx";
import { COMMANDS } from "./commands.ts";
import { Check, Code, Cross, Download, GitHub, Link, Projects, Redo, Search, Undo } from "./icons.tsx";
import { People } from "./People.tsx";
import type { NotKept } from "../projects/shelf.ts";
import type { Outcome, State } from "./state.ts";
import type { Studio } from "./studio.ts";

const SHARE = { waiting: COMMANDS.share.name, done: "Copied", failed: "Not copied" };
const NOT_KEPT: Record<NotKept, string> = { full: "Not saved: no space left", newer: "Not saved: reload the page", lost: "Not saved" };
const DOWNLOAD = { waiting: "Download", done: "Saved", failed: "Failed" };

export function TopBar({ studio, state }: { studio: Studio | null; state: State }) {
  const { outcome } = state;
  const shared = outcome?.id === "share" ? outcome.state : null;
  const downloaded = outcome?.id.startsWith("download") ? outcome.state : null;
  return (
    <header>
      <h1>
        <Mark size={18} />
        Alchemesh
      </h1>
      {state.project && (
        <CommandButton id="projects" studio={studio} state={state} className="project" label={`Projects: ${state.project.name}`}>
          <Projects />
          <span>{state.project.name}</span>
        </CommandButton>
      )}
      <CommandButton id="script" studio={studio} state={state} className="script-button" isPressed={state.showsScript}>
        <Code />
        <span>Script</span>
      </CommandButton>
      <p className="not-kept" role="status" aria-label="Project">
        {state.notKept && NOT_KEPT[state.notKept]}
      </p>
      <div className="actions">
        <People studio={studio} state={state} />
        <CommandButton id="search" studio={studio} state={state}>
          <Search />
        </CommandButton>
        <CommandButton id="undo" studio={studio} state={state}>
          <Undo />
        </CommandButton>
        <CommandButton id="redo" studio={studio} state={state}>
          <Redo />
        </CommandButton>
        {!state.room && (
          <CommandButton id="share" studio={studio} state={state} className="wide" label={shared ? SHARE[shared] : undefined}>
            <Result state={shared} icon={<Link />} names={SHARE} />
          </CommandButton>
        )}
        <button type="button" className="wide" aria-label={downloaded ? DOWNLOAD[downloaded] : "Download"} data-tip popoverTarget="formats" disabled={state.parts.length === 0}>
          <Result state={downloaded} icon={<Download />} names={DOWNLOAD} />
        </button>
        <div id="formats" popover="auto" role="menu" aria-label="Download">
          {FORMATS.map((format) => (
            <button key={format} type="button" role="menuitem" popoverTarget="formats" onClick={() => studio?.perform(`download-${format}`)}>
              <span>{COMMANDS[`download-${format}`].name.replace("Download for ", "")}</span>
              <small>.{format}</small>
            </button>
          ))}
          <CommandButton id="download-video" studio={studio} state={state} role="menuitem" popoverTarget="formats" label="Video">
            <span>Video</span>
            <small>.mp4</small>
          </CommandButton>
        </div>
        <a className="github" href="https://github.com/tupizz/alchemesh" target="_blank" rel="noreferrer" aria-label={COMMANDS.github.name} data-tip>
          <GitHub />
        </a>
      </div>
    </header>
  );
}

/** An icon and a name that change with how the action went. The longest name keeps the place for all. */
function Result({ state, icon, names }: { state: Outcome["state"] | null; icon: React.ReactNode; names: Record<Outcome["state"], string> }) {
  return (
    <>
      <span className="swap" data-icons>
        <i data-shown={state === null}>{icon}</i>
        <i data-shown={state === "waiting"} className="spinner" />
        <i data-shown={state === "done"}>
          <Check />
        </i>
        <i data-shown={state === "failed"}>
          <Cross />
        </i>
      </span>
      <span className="swap">
        {Object.entries(names).map(([when, text]) => (
          <span key={when} data-shown={(state ?? "waiting") === when}>
            {text}
          </span>
        ))}
      </span>
    </>
  );
}
