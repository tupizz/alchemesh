import { type FormEvent, useEffect, useRef, useState } from "react";
import { PROVIDERS } from "../agent/providers.ts";
import { TakeAlong } from "./Conversation.tsx";
import { localEditor } from "./local-mcp.ts";
import { Cross } from "./icons.tsx";
import { openWindow } from "./openrouter.ts";
import { PrivacyLink } from "./PrivacyLink.tsx";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

/** Where the person brings their own account. `back` gets the message that was waiting. */
export function Connect({ studio, state, back }: { studio: Studio; state: State; back: (text: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { connecting, connection, connectProblem } = state;
  const open = connecting !== null;
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  const leave = () => {
    const text = studio.cancelConnect();
    if (text) back(text);
  };

  return (
    <dialog ref={dialog} className="connect" aria-labelledby="connect-title" onCancel={leave} onClick={(event) => event.target === event.currentTarget && leave()}>
      {open && (
        <div className="sheet">
          <div className="title">
            <h2 id="connect-title">{connecting === "key" ? "Anthropic API key" : "Connect"}</h2>
            <button type="button" className="icon" aria-label="Close" data-tip data-keys="Escape" onClick={leave}>
              <Cross />
            </button>
          </div>
          {connecting === "key" && state.spoken && <TakeAlong studio={studio} state={state} to="anthropic" />}
          {connecting === "key" ? <KeyForm studio={studio} /> : <Ways studio={studio} state={state} />}
          {connectProblem && <p role="alert">{connectProblem}</p>}
          {connecting === "ways" && connection && (
            <button type="button" className="quiet" onClick={() => studio.disconnect()}>
              Disconnect {PROVIDERS[connection].name}
            </button>
          )}
          <PrivacyLink />
        </div>
      )}
    </dialog>
  );
}

export function Ways({ studio, state }: { studio: Studio; state: State }) {
  const { openRouter } = state;
  const link = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!openRouter) void studio.offerOpenRouter();
  }, [studio, openRouter]);
  return (
    <div className="ways">
      {/* A real link, for the browsers that do not let a page open a window. */}
      <a className="way" href={openRouter ?? undefined} target="_blank" rel="noreferrer" onClick={(event) => openRouter && openWindow(openRouter) && event.preventDefault()}>
        Continue with OpenRouter
      </a>
      {state.spoken && <TakeAlong studio={studio} state={state} to="openrouter" />}
      <button type="button" className="way" onClick={() => studio.askToConnect("key")}>
        Anthropic API key
      </button>
      {localEditor() && !state.linked && studio.canConnectMcp && (
        <>
          <button type="button" className="way" onClick={() => link.current?.click()}>Connect project to MCP</button>
          <input type="file" ref={link} hidden accept=".alchemesh-link" onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void studio.connectMcp(file);
            event.target.value = "";
          }} />
        </>
      )}
    </div>
  );
}

function KeyForm({ studio }: { studio: Studio }) {
  const [key, setKey] = useState("");
  const [keep, setKeep] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (key.trim()) studio.useKey(key.trim(), keep);
  };
  return (
    <form className="key" onSubmit={submit}>
      <input type="password" aria-label="Anthropic API key" autoComplete="off" spellCheck={false} placeholder="sk-ant-..." value={key} autoFocus onChange={(event) => setKey(event.target.value)} />
      <p>
        Your browser sends it to Anthropic and nowhere else. Use a key with a spend limit.{" "}
        <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">
          Get one
        </a>
      </p>
      <div className="controls">
        <label className="keep">
          <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
          Keep in this browser
        </label>
        <button type="submit" className="primary" disabled={!key.trim()}>
          Use key
        </button>
      </div>
    </form>
  );
}
