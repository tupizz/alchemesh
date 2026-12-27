import { useEffect, useRef } from "react";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

export function Code({ studio, state }: { studio: Studio | null; state: State }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!studio || !container.current) return;
    container.current.append(studio.document.view.dom);
  }, [studio]);

  const { error, warnings, absent, absentWhy } = state;
  const isGrey = !error && absent.length > 0;
  const warning = error || isGrey ? null : warnings[0];
  return (
    <section className="area code" aria-label="Script" data-writing={state.busy}>
      <div className="editor" ref={container} />
      {error && (
        <button type="button" className="message error" role="alert" onClick={() => (error.file ? studio?.pickFiles() : error.line && studio?.document.goTo(error.line))}>
          {error.line && <b>Line {error.line}</b>}
          <span>{readable(error.message)}</span>
        </button>
      )}
      {isGrey && (
        <div className="message warning" role="status">
          <button type="button" onClick={() => studio?.pickFiles()}>
            {absentWhy && `${absentWhy} `}This page does not have {absent.join(", ")}, so {absent.length > 1 ? "they are" : "it is"} grey. Drop {absent.length > 1 ? "them" : "it"}, or choose {absent.length > 1 ? "them" : "it"} here.
          </button>
        </div>
      )}
      {warning && (
        <p className="message warning">
          <span>{warning}</span>
        </p>
      )}
    </section>
  );
}

/** The engine lists every accepted name, which helps an agent and hides the point from a person. */
const readable = (message: string) => message.replace(/; accepted: .*$/s, "").replace(/ \(valid: [^)]*\)/, "");
