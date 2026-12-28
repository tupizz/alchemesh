"use client";
import { useState } from "react";
import setups from "../../../../docs/assistants.json";
import { type Assistant, pasteOf } from "../../../../docs/assistants.mjs";
import { Tabs } from "./Tabs.tsx";
import styles from "./tabs.module.css";

const ALL: Assistant[] = setups.assistants;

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

  return (
    <section className={styles.part} aria-labelledby="assistants">
      <h2 id="assistants">Use it from your assistant.</h2>
      <div className={styles.both}>
        <Tabs all={ALL} now={now} pick={setNow} label="assistants" panelOf={() => "assistant"} />
        <div className={styles.one} id="assistant" role="tabpanel" aria-labelledby={`assistants-${now.id}`}>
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
