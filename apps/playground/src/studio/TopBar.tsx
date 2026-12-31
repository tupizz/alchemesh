import { Mark } from "../brand/Mark.tsx";
import { wholeOf } from "../engine/chosen.ts";
import type { Format } from "../engine/types.ts";
import { CommandButton } from "./CommandButton.tsx";
import { type CommandId, COMMANDS } from "./commands.ts";
import { Check, Code, Cross, Download, GitHub, Link, Projects, Redo, Search, Undo } from "./icons.tsx";
import { People } from "./People.tsx";
import type { NotKept } from "../projects/shelf.ts";
import type { Outcome, State } from "./state.ts";
import type { Studio } from "./studio.ts";

const SHARE = { waiting: COMMANDS.share.name, done: "Copied", failed: "Not copied" };
const NOT_KEPT: Record<NotKept, string> = { full: "Not saved: no space left", newer: "Not saved: reload the page", lost: "Not saved" };
/** The files of the scene, and the ending of each one. */
const FILES = { "download-glb": "glb", "download-flat": "3mf", "download-3mf": "3mf", "download-stl": "stl", "download-step": "step" } satisfies Partial<Record<CommandId, Format>>;
const purpose = (id: keyof typeof FILES) => COMMANDS[id].name.replace("Download for ", "");
const DOWNLOAD = { waiting: "Download", done: "Saved", failed: "Failed" };

/** What a file does not get, while a part is hidden. */
function leftOut({ parts: shown, hidden }: State): string | null {
  const parts = wholeOf(shown);
  const out = parts.filter(({ name }) => hidden.has(name)).length;
  if (out === 0) return null;
  if (out === parts.length) return "Every part is hidden";
  return `${parts.length - out} of ${parts.length} parts, without the ${out === 1 ? "hidden one" : `${out} hidden ones`}`;
}

export function TopBar({ studio, state }: { studio: Studio | null; state: State }) {
  const { outcome } = state;
  const shared = outcome?.id === "share" ? outcome.state : null;
  const downloaded = outcome?.id.startsWith("download") ? outcome.state : null;
  const left = leftOut(state);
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
          {left && <p role="note">{left}</p>}
          {(Object.keys(FILES) as (keyof typeof FILES)[]).map((id) => (
            <CommandButton key={id} id={id} studio={studio} state={state} role="menuitem" popoverTarget="formats" label={`${purpose(id)} .${FILES[id]}`}>
              <span>{purpose(id)}</span>
              <small>.{FILES[id]}</small>
            </CommandButton>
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
