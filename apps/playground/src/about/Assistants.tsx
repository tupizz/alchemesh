"use client";
import { useState } from "react";
import setups from "../../../../docs/assistants.json";
import { type Assistant, pasteOf } from "../../../../docs/assistants.mjs";
import { Tabs } from "./Tabs.tsx";
import styles from "./tabs.module.css";

const ALL: Assistant[] = setups.assistants;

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
  const copy = () => navigator.clipboard.writeText(paste).then(() => setCopied(true), () => {});

  return (
    <section className={styles.part} aria-labelledby="assistants">
      <h2 id="assistants">Use it from your assistant.</h2>
      <div className={styles.both}>
        <Tabs all={ALL} now={now} pick={pick} label="assistants" panelOf={() => "assistant"} />
        <div className={styles.one} id="assistant" role="tabpanel" aria-labelledby={`assistants-${now.id}`}>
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
