import { useEffect, useRef } from "react";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

export function Code({ studio, state }: { studio: Studio | null; state: State }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!studio || !container.current) return;
    container.current.append(studio.document.view.dom);
  }, [studio]);

  const { error, warnings } = state;
  const warning = error ? null : warnings[0];
  return (
    <section className="area code" aria-label="Script" data-writing={state.busy}>
      <div className="editor" ref={container} />
      {error && (
        <button type="button" className="message error" role="alert" onClick={() => (error.file ? studio?.pickFiles() : error.line && studio?.document.goTo(error.line))}>
          {error.line && <b>Line {error.line}</b>}
          <span>{readable(error.message)}</span>
        </button>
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
