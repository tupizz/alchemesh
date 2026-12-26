import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import { type ModelId, modelOf } from "../agent/models.ts";
import { PROVIDERS } from "../agent/providers.ts";
import { takeDraft } from "../arrival.ts";
import { DEMO, DEMO_REQUEST } from "../demo/headphone-stand.ts";
import { PROMPTS } from "../demo/scenes.ts";
import { Connect } from "./Connect.tsx";
import { Conversation, TakeAlong } from "./Conversation.tsx";
import { Cross, Key, Part, Play, Send, Stop, Talk } from "./icons.tsx";
import { Log } from "./Log.tsx";
import { PrivacyLink } from "./PrivacyLink.tsx";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

export function Chat({ studio, state }: { studio: Studio | null; state: State }) {
  const [draft, setDraft] = useState("");
  const [isAboutConversation, setIsAboutConversation] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  // The field is there before the page is awake, and somebody may have written in it.
  useLayoutEffect(() => {
    const kept = takeDraft();
    setDraft((draft) => field.current?.value || kept || draft);
  }, []);

  useLayoutEffect(() => {
    if (!field.current) return;
    field.current.style.height = "0";
    field.current.style.height = `${field.current.scrollHeight}px`;
  }, [draft]);

  const send = (text: string) => {
    if (!text.trim() || state.busy || !studio) return;
    setDraft("");
    void studio.ask(text.trim());
  };
  const enter = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send(draft);
  };

  if (state.room && !state.room.canEdit) {
    return (
      <section className="area chat looks" aria-label="Chat">
        <button type="button" className="way" disabled={!studio} onClick={() => studio?.leaveRoom()}>
          Edit a copy
        </button>
      </section>
    );
  }
  return (
    <section className="area chat" aria-label="Chat">
      {state.scripted && <p className="scripted">Scripted demo, not written by Claude</p>}
      {state.log.length > 0 ? (
        <Log studio={studio} state={state} />
      ) : (
        <div className="start">
          {PROMPTS.map((prompt) => (
            <button key={prompt} type="button" className="prompt" onClick={() => send(prompt)}>
              {prompt}
            </button>
          ))}
          {!state.room && (
            <button type="button" className="prompt demo" onClick={() => void studio?.play(DEMO_REQUEST, DEMO)}>
              <Play />
              Watch a scripted demo
            </button>
          )}
          <PrivacyLink />
        </div>
      )}
      <form
        className="composer"
        aria-label="Message"
        onSubmit={(event) => {
          event.preventDefault();
          send(draft);
        }}
      >
        {state.selected && (
          <p className="about">
            <Part />
            <span>{state.selection.join(", ")}</span>
            <button
              type="button"
              data-tip
              aria-label={`Leave out ${state.selection.join(", ")}`}
              onClick={() => {
                studio?.select(null, false);
                field.current?.focus();
              }}
            >
              <Cross />
            </button>
          </p>
        )}
        {studio && state.moves && !state.busy && <TakeAlong studio={studio} state={state} to="here" />}
        <textarea ref={field} rows={1} value={draft} placeholder="What do you want to build?" aria-label="Message" onChange={(event) => setDraft(event.target.value)} onKeyDown={enter} />
        <div className="controls">
          {state.connection ? (
            <>
              <select aria-label="Model" value={state.model} disabled={state.busy} onChange={(event) => studio?.chooseModel(event.target.value as ModelId)}>
                {PROVIDERS[state.connection].models.map((id) => (
                  <option key={id} value={id}>
                    {modelOf(id).name}
                  </option>
                ))}
              </select>
              <button type="button" className="icon" aria-label="Connection" data-tip disabled={state.busy} onClick={() => studio?.askToConnect("ways")}>
                <Key />
              </button>
            </>
          ) : (
            <button type="button" className="quiet" disabled={state.busy || !studio} onClick={() => studio?.askToConnect("ways")}>
              Connect
            </button>
          )}
          {state.linked && <button type="button" className="quiet" aria-label="Disconnect MCP" onClick={() => studio?.disconnectMcp()}>MCP ×</button>}
          {(state.project || state.log.length > 0) && (
            <button type="button" className="icon" aria-label="Conversation" data-tip aria-haspopup="dialog" data-on={state.project?.remembers || undefined} onClick={() => setIsAboutConversation(true)}>
              <Talk />
            </button>
          )}
          {state.dollars > 0 && <output data-tip aria-label="Approximate cost of this conversation">≈ ${state.dollars.toFixed(state.dollars < 0.1 ? 3 : 2)}</output>}
          {state.busy ? (
            <button type="button" className="send" aria-label="Stop" data-tip onClick={() => studio?.stop()}>
              <Stop />
            </button>
          ) : (
            <button type="submit" className="send" aria-label="Send" data-tip data-keys="Enter" disabled={!draft.trim()}>
              <Send />
            </button>
          )}
        </div>
      </form>
      {studio && <Conversation studio={studio} state={state} isOpen={isAboutConversation} leave={() => setIsAboutConversation(false)} />}
      {studio && <Connect studio={studio} state={state} back={setDraft} />}
    </section>
  );
}
