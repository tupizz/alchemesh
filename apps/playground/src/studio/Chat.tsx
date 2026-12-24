import { type FormEvent, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MODELS, type ModelId } from "../agent/models.ts";
import type { ToolName } from "../agent/tools.ts";
import { DEMO, DEMO_REQUEST } from "../demo/headphone-stand.ts";
import { PROMPTS } from "../demo/scenes.ts";
import { Check, Cross, Key, Play, Send, Stop } from "./icons.tsx";
import type { Entry, State, Studio } from "./studio.ts";

export function Chat({ studio, state }: { studio: Studio | null; state: State }) {
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);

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

  return (
    <section className="area chat" aria-label="Claude">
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
          <button type="button" className="prompt demo" onClick={() => void studio?.play(DEMO_REQUEST, DEMO)}>
            <Play />
            Watch a scripted demo
          </button>
        </div>
      )}
      {state.asksForKey ? (
        <KeyForm studio={studio!} back={(text) => text && setDraft(text)} />
      ) : (
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            send(draft);
          }}
        >
          <textarea ref={field} rows={1} value={draft} placeholder="What should Claude build?" aria-label="Message to Claude" onChange={(event) => setDraft(event.target.value)} onKeyDown={enter} />
          <div className="controls">
            {!(state.scripted && state.busy) && (
              <select aria-label="Model" value={state.model} disabled={state.busy} onChange={(event) => studio?.chooseModel(event.target.value as ModelId)}>
                {MODELS.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
            {state.hasKey && (
              <button type="button" className="icon" aria-label="API key" title="API key" onClick={() => studio?.askForKey()}>
                <Key />
              </button>
            )}
            {state.dollars > 0 && <output title="Approximate cost of this conversation">≈ ${state.dollars.toFixed(state.dollars < 0.1 ? 3 : 2)}</output>}
            {state.busy ? (
              <button type="button" className="send" aria-label="Stop" onClick={() => studio?.stop()}>
                <Stop />
              </button>
            ) : (
              <button type="submit" className="send" aria-label="Send" disabled={!draft.trim()}>
                <Send />
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

function Log({ studio, state }: { studio: Studio | null; state: State }) {
  const end = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const { log, busy } = state;

  useEffect(() => {
    if (log.length && pinned.current) end.current?.scrollIntoView({ block: "end" });
  }, [log]);
  useEffect(() => {
    // The key form and a long message make the log shorter.
    const observer = new ResizeObserver(() => pinned.current && end.current?.scrollIntoView({ block: "end" }));
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, []);

  const last = log.at(-1);
  const waits = busy && last?.kind !== "claude" && !(last?.kind === "step" && last.state === "running");
  return (
    <div
      className="log"
      ref={list}
      role="log"
      onScroll={({ currentTarget: at }) => {
        pinned.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40;
      }}
    >
      {log.map((entry) => (
        <Item key={entry.id} entry={entry} studio={studio} busy={busy} />
      ))}
      {waits && (
        <p className="waiting" role="status">
          <i />
          {(last?.kind === "thinking" && last.text) || "Thinking"}
        </p>
      )}
      <div ref={end} />
    </div>
  );
}

const STEPS: Record<ToolName, [doing: string, done: string]> = {
  write_script: ["Writing the script", "Wrote the script"],
  edit_script: ["Editing the script", "Edited the script"],
  look: ["Looking at the scene", "Looked at the scene"],
  check: ["Measuring", "Measured"],
};

function Item({ entry, studio, busy }: { entry: Entry; studio: Studio | null; busy: boolean }) {
  switch (entry.kind) {
    case "person":
      return <p className="person">{entry.text}</p>;
    case "claude":
      return <p className="claude">{prose(entry.text)}</p>;
    case "thinking":
      return null;
    case "step": {
      const [doing, done] = STEPS[entry.tool];
      const part = entry.tool === "check" ? (entry.input as { part?: string }).part : "";
      return (
        <div className="step" data-state={entry.state}>
          <p>
            {entry.state === "running" ? <i /> : entry.state === "done" ? <Check /> : <Cross />}
            {entry.state === "running" ? doing : done}
            {part && ` ${part}`}
          </p>
          {entry.image && <img src={entry.image} alt="The scene, as Claude saw it" width={640} height={640} />}
        </div>
      );
    }
    case "problem":
      return (
        <div className="problem" role="alert">
          <p>{entry.text}</p>
          {entry.fix && !busy && (
            <button type="button" onClick={() => studio?.retry(entry.fix === "key")}>
              {entry.fix === "key" ? "Change key" : "Try again"}
            </button>
          )}
        </div>
      );
  }
}

/** Claude's short answers use bold and code, and nothing else from Markdown. */
function prose(text: string) {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((piece, i) => {
    if (piece.length > 2 && piece.startsWith("`") && piece.endsWith("`")) return <code key={i}>{piece.slice(1, -1)}</code>;
    if (piece.length > 4 && piece.startsWith("**") && piece.endsWith("**")) return <b key={i}>{piece.slice(2, -2)}</b>;
    return piece;
  });
}

function KeyForm({ studio, back }: { studio: Studio; back: (text: string | null) => void }) {
  const [key, setKey] = useState("");
  const [keep, setKeep] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (key.trim()) studio.useKey(key.trim(), keep);
  };
  return (
    <form className="composer key" onSubmit={submit} onKeyDown={(event) => event.key === "Escape" && back(studio.cancelKey())}>
      <label htmlFor="api-key">
        Anthropic API key
        <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">
          Get one
        </a>
      </label>
      <input id="api-key" type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-..." value={key} ref={(input) => input?.focus()} onChange={(event) => setKey(event.target.value)} />
      <p>Your browser sends it to Anthropic and nowhere else. Use a key with a spend limit.</p>
      <div className="controls">
        <label className="keep">
          <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
          Keep in this browser
        </label>
        {studio.state.hasKey && (
          <button type="button" className="quiet" onClick={() => studio.removeKey()}>
            Remove key
          </button>
        )}
        <button type="button" className="quiet" onClick={() => back(studio.cancelKey())}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!key.trim()}>
          Use key
        </button>
      </div>
    </form>
  );
}
