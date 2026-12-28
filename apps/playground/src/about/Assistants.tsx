"use client";
import { type KeyboardEvent, useState } from "react";
import setups from "../../../../docs/assistants.json";
import { type Assistant, pasteOf } from "../../../../docs/assistants.mjs";
import styles from "./assistants.module.css";

const ALL: Assistant[] = setups.assistants;
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** `code` between backticks, as in the pages that show the same words. */
const words = (text: string) => text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

/** One paste for the assistant that the person has. The same words are in docs/how-to/connect-ai-agents.md. */
export function Assistants() {
  const [now, setNow] = useState(ALL[0]);
  const [isCopied, setCopied] = useState(false);
  const paste = pasteOf(setups, now);

  const pick = (one: Assistant) => {
    setNow(one);
    setCopied(false);
  };
  const move = (event: KeyboardEvent) => {
    const at = ALL.indexOf(now);
    const next = event.key === "Home" ? 0 : event.key === "End" ? ALL.length - 1 : event.key in STEPS ? (at + STEPS[event.key] + ALL.length) % ALL.length : at;
    if (next === at) return;
    event.preventDefault();
    pick(ALL[next]);
    document.getElementById(`assistant-${ALL[next].id}`)?.focus();
  };
  const copy = () => navigator.clipboard.writeText(paste).then(() => setCopied(true), () => {});

  return (
    <section className={styles.assistants} aria-labelledby="assistants">
      <h2 id="assistants">Use it from your assistant.</h2>
      <div className={styles.both}>
        <div className={styles.names} role="tablist" aria-labelledby="assistants" onKeyDown={move}>
          {ALL.map((one) => (
            <button key={one.id} id={`assistant-${one.id}`} type="button" role="tab" aria-selected={one === now} aria-controls="assistant" tabIndex={one === now ? 0 : -1} onClick={() => pick(one)}>
              {one.name}
            </button>
          ))}
        </div>
        <div className={styles.one} id="assistant" role="tabpanel" aria-labelledby={`assistant-${now.id}`}>
          <div className={styles.paste}>
            <pre tabIndex={0} aria-label="Paste this">{paste}</pre>
            <button type="button" onClick={() => void copy()} onBlur={() => setCopied(false)}>
              {isCopied ? "Copied" : "Copy"}
            </button>
          </div>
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
        </div>
      </div>
    </section>
  );
}
