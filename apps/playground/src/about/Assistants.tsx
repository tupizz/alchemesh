"use client";
import { type KeyboardEvent, useState } from "react";
import setups from "../../../../docs/assistants.json";
import { type Assistant, pasteOf } from "../../../../docs/assistants.mjs";
import styles from "./assistants.module.css";

const ALL: Assistant[] = setups.assistants;
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** What to paste, with its button. */
function Paste({ text, label, what = "" }: { text: string; label: string; what?: string }) {
  const [isCopied, setCopied] = useState(false);
  const said = isCopied ? "Copied" : "Copy";
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(true), () => {});
  return (
    <div className={styles.paste}>
      <pre tabIndex={0} aria-label={label}>{text}</pre>
      <button type="button" aria-label={said + what} onClick={() => void copy()} onBlur={() => setCopied(false)}>
        {said}
      </button>
    </div>
  );
}

/** `code` between backticks, as in the pages that show the same words. */
const words = (text: string) => text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

/** One paste for the assistant that the person has. The same words are in docs/how-to/connect-ai-agents.md. */
export function Assistants() {
  const [now, setNow] = useState(ALL[0]);
  const { remote } = now;

  const move = (event: KeyboardEvent) => {
    const at = ALL.indexOf(now);
    const next = event.key === "Home" ? 0 : event.key === "End" ? ALL.length - 1 : event.key in STEPS ? (at + STEPS[event.key] + ALL.length) % ALL.length : at;
    if (next === at) return;
    event.preventDefault();
    setNow(ALL[next]);
    document.getElementById(`assistant-${ALL[next].id}`)?.focus();
  };

  return (
    <section className={styles.assistants} aria-labelledby="assistants">
      <h2 id="assistants">Use it from your assistant.</h2>
      <div className={styles.both}>
        <div className={styles.names} role="tablist" aria-labelledby="assistants" onKeyDown={move}>
          {ALL.map((one) => (
            <button key={one.id} id={`assistant-${one.id}`} type="button" role="tab" aria-selected={one === now} aria-controls="assistant" tabIndex={one === now ? 0 : -1} onClick={() => setNow(one)}>
              {one.name}
            </button>
          ))}
        </div>
        <div className={styles.one} id="assistant" role="tabpanel" aria-labelledby={`assistant-${now.id}`}>
          <Paste key={now.id} text={pasteOf(setups, now)} label="Paste this" />
          <dl>
            <dt>Paste it</dt>
            <dd>{words(now.where)}</dd>
            <dt>It works when</dt>
            <dd>{words(now.works.replace(/^The /, "the "))}</dd>
            {!now.ask && (
              <>
                <dt>Then ask</dt>
                <dd>{setups.ask}</dd>
              </>
            )}
          </dl>
          {remote && (
            <section className={styles.remote} aria-labelledby="remote">
              <h3 id="remote">{remote.name}</h3>
              <Paste key={now.id} text={pasteOf(setups, remote)} label="The line with the address" what=" the line with the address" />
              <p>{setups.limit}</p>
            </section>
          )}
        </div>
      </div>
    </section>
  );
}
