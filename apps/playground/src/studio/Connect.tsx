import { type FormEvent, useEffect, useRef, useState } from "react";
import { PROVIDERS } from "../agent/providers.ts";
import { TakeAlong } from "./Conversation.tsx";
import { isForToday } from "../pairing/words.ts";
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
            <h2 id="connect-title">{connecting === "key" ? "Anthropic API key" : connecting === "agent" ? "Connect your agent" : "Connect"}</h2>
            <button type="button" className="icon" aria-label="Close" data-tip data-keys="Escape" onClick={leave}>
              <Cross />
            </button>
          </div>
          {connecting === "key" && state.spoken && <TakeAlong studio={studio} state={state} to="anthropic" />}
          {connecting === "key" ? <KeyForm studio={studio} /> : connecting === "ways" && <Ways studio={studio} state={state} />}
          {connectProblem && <p role="alert">{connectProblem}</p>}
          {connecting === "agent" && <AgentForm studio={studio} state={state} />}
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
      {studio.canPair && !state.linked && (
        <button type="button" className="way" onClick={() => void studio.offerAgent()}>
          Claude Code, Codex or another agent
        </button>
      )}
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

function AgentForm({ studio, state: { agentLine, isAgentDue, connectProblem } }: { studio: Studio; state: State }) {
  const [copied, setCopied] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Whoever types the line by hand leaves this window for that.
    const take = () => studio.takeAgentLine();
    addEventListener("blur", take);
    return () => removeEventListener("blur", take);
  }, [studio]);
  if (connectProblem)
    return isForToday(connectProblem) ? null : (
      <div className="key">
        <div className="controls">
          <button type="button" className="primary" onClick={() => void studio.offerAgent()}>
            Try again
          </button>
        </div>
      </div>
    );
  const copy = async () => {
    studio.takeAgentLine();
    // A browser that refuses leaves the text selected, to copy by hand.
    field.current?.select();
    await navigator.clipboard.writeText(agentLine!).then(() => setCopied(agentLine), () => {});
  };
  return (
    <div className="key">
      <input ref={field} readOnly aria-label="Message for your agent" value={agentLine ?? ""} onFocus={(event) => event.target.select()} onCopy={() => studio.takeAgentLine()} />
      <p>
        Paste this to an agent that has the{" "}
        <a href="https://github.com/tupizz/alchemesh/blob/main/docs/how-to/connect-ai-agents.md" target="_blank" rel="noreferrer">
          Alchemesh tools
        </a>
        . It can read and change this scene until you disconnect it. The code works once, in the next 10 minutes.
      </p>
      <div className="controls">
        <span className="keep" role="status">{isAgentDue ? "Waiting for your agent" : !agentLine && "Making a code"}</span>
        <button type="button" className="primary" disabled={!agentLine} onClick={() => void copy()}>
          {agentLine && copied === agentLine ? "Copied" : "Copy"}
        </button>
      </div>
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
