import { useEffect, useRef } from "react";
import { modelOf } from "../agent/models.ts";
import { MOST_SAID } from "../agent/prompt.ts";
import { type ProviderId, PROVIDERS } from "../agent/providers.ts";
import { Cross } from "./icons.tsx";
import { PrivacyLink } from "./PrivacyLink.tsx";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

/** Whether this browser keeps the conversation, and the ways to have it as a file and to clear it. */
export function Conversation({ studio, state, isOpen, leave }: { studio: Studio; state: State; isOpen: boolean; leave: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { project, log, busy } = state;
  useEffect(() => {
    if (isOpen) dialog.current?.showModal();
    else dialog.current?.close();
  }, [isOpen]);

  return (
    <dialog ref={dialog} className="connect" aria-labelledby="conversation-title" onCancel={leave} onClick={(event) => event.target === event.currentTarget && leave()}>
      {isOpen && (
        <div className="sheet">
          <div className="title">
            <h2 id="conversation-title">Conversation</h2>
            <button type="button" className="icon" aria-label="Close" data-tip data-keys="Escape" onClick={leave}>
              <Cross />
            </button>
          </div>
          {project && (
            <>
              <label className="keep">
                <input type="checkbox" checked={project.remembers} aria-describedby="conversation-kept" onChange={(event) => studio.remember(event.target.checked)} />
                Remember in this browser
              </label>
              <p id="conversation-kept">
                Keeps the last messages and answers of this project, up to {MOST_SAID.toLocaleString("en")} characters, and the parts they were about. When you come back, they go to the model with your next message. Pictures are not kept. Links, shared scenes and copies never have any of it.
              </p>
            </>
          )}
          <button type="button" className="way" aria-describedby="conversation-file" disabled={!log.length} onClick={() => studio.perform("download-conversation")}>
            Download the conversation
          </button>
          <p id="conversation-file">The file has the messages, scripts and pictures, how each step went and your browser version, and never a key.</p>
          <button
            type="button"
            className="way"
            disabled={busy || !log.length}
            onClick={() => {
              studio.perform("clear-conversation");
              leave();
            }}
          >
            Clear the conversation
          </button>
          <PrivacyLink />
        </div>
      )}
    </dialog>
  );
}

/** The messages of before only go to somebody else when the person says so, and names who. */
export function TakeAlong({ studio, state: { along, connection, model }, to }: { studio: Studio; state: State; to: "here" | ProviderId }) {
  const provider = to === "here" ? connection : to;
  const name = provider === null ? "the free messages" : provider === "openrouter" ? `${modelOf(model).maker} at OpenRouter` : PROVIDERS[provider].name;
  return (
    <label className="keep">
      <input type="checkbox" checked={along === to} onChange={(event) => studio.takeAlong(event.target.checked ? to : null)} />
      Also send the earlier messages to {name}
    </label>
  );
}
