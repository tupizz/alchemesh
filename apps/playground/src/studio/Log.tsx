import { useEffect, useMemo, useRef } from "react";
import type { ToolName } from "../agent/tools.ts";
import { diff, shorten } from "../language/diff.ts";
import { Ways } from "./Connect.tsx";
import { Check, Chevron, Cross, Part } from "./icons.tsx";
import { Picture } from "./Picture.tsx";
import type { Entry, Scene, State } from "./state.ts";
import type { Studio } from "./studio.ts";

/** The conversation: what was said, and each step of the work. */
export function Log({ studio, state }: { studio: Studio | null; state: State }) {
  const end = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const { log, busy } = state;

  useEffect(() => {
    if (log.length && pinned.current) end.current?.scrollIntoView({ block: "end" });
  }, [log]);
  useEffect(() => {
    // A long message makes the log shorter.
    const observer = new ResizeObserver(() => pinned.current && end.current?.scrollIntoView({ block: "end" }));
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, []);

  const last = log.at(-1);
  const waits = busy && last?.kind !== "answer" && !(last?.kind === "step" && last.state === "running");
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
        <Item key={entry.id} entry={entry} studio={studio} state={state} />
      ))}
      {waits && (
        <p className="waiting" role="status">
          <i />
          {(last?.kind === "thinking" && last.seconds === null && last.text) || "Thinking"}
        </p>
      )}
      <div ref={end} />
    </div>
  );
}

const STEPS: Record<ToolName, Record<"running" | "done" | "failed" | "unfinished", string>> = {
  write_script: { running: "Writing the script", done: "Wrote the script", failed: "Wrote a script with an error", unfinished: "Did not finish the script" },
  edit_script: { running: "Editing the script", done: "Edited the script", failed: "An edit did not work", unfinished: "Did not finish an edit" },
  look: { running: "Looking at", done: "Looked at", failed: "Could not see", unfinished: "Did not look at" },
  check: { running: "Measuring", done: "Measured", failed: "Could not measure", unfinished: "Did not measure" },
};

function Item({ entry, studio, state }: { entry: Entry; studio: Studio | null; state: State }) {
  switch (entry.kind) {
    case "person":
      return (
        <div className="person">
          {entry.startsAnew && <p className="anew">Sent without the messages above</p>}
          {entry.about && (
            <p className="about">
              <Part />
              <span>{entry.about}</span>
            </p>
          )}
          {!!entry.pictures?.length && (
            <div className="shots">
              {entry.pictures.map(({ id, url }) => (
                <Picture key={id} src={url} name="Your picture" className="shot" />
              ))}
            </div>
          )}
          {!!entry.lost && <p className="anew">{entry.lost === 1 ? "1 picture" : `${entry.lost} pictures`}, not kept</p>}
          {entry.text}
        </div>
      );
    case "answer":
      return <p className="answer">{prose(entry.text)}</p>;
    case "thinking":
      if (entry.seconds === null) return null;
      return <Fold open={entry.text && <p className="thought">{entry.text}</p>}>{`Thought for ${entry.seconds} s`}</Fold>;
    case "step":
      return <Step entry={entry} />;
    case "result":
      if (!entry.beside) return <Picture src={entry.image} name="The scene after this answer" className="result" hasTools />;
      return (
        <div className="beside">
          <Picture src={entry.beside} name="Your picture" className="result" />
          <Picture src={entry.image} name="The scene after this answer" className="result" hasTools />
        </div>
      );
    case "notice":
      return <p className="notice">{entry.text}</p>;
    case "problem":
      return (
        <div className="problem" role="alert">
          <p>{entry.text}</p>
          {studio && !state.busy && entry === state.log.at(-1) && entry.fix === "retry" && (
            <button type="button" onClick={() => studio.retry()}>
              Try again
            </button>
          )}
          {studio && !state.busy && entry === state.log.at(-1) && entry.fix === "connect" && <Ways studio={studio} state={state} />}
        </div>
      );
  }
}

function Step({ entry: { tool, input, state, image, before, after } }: { entry: Extract<Entry, { kind: "step" }> }) {
  const { part = "" } = input as { part?: string };
  const about = part || (tool === "look" ? "the scene" : "");
  // One without a result was cut or stopped.
  const ending = state === "failed" && !after ? "unfinished" : state;
  const change = useMemo(() => (after ? compare(before, state === "failed" ? { ...after, parts: before.parts } : after) : null), [before, after, state]);
  return (
    <div className="step" data-state={state}>
      <Fold open={change && <Lines before={before.script} after={after!.script} />}>
        {state === "running" ? <i /> : state === "done" ? <Check /> : <Cross />}
        <span>
          {STEPS[tool][ending]}
          {about && ` ${about}`}
        </span>
        {change && <small>{change}</small>}
      </Fold>
      {image && <Picture src={image} name="The scene at this step" className="picture" />}
    </div>
  );
}

/** One line that opens, when there is something to see in it. */
function Fold({ open, children }: { open: React.ReactNode; children: React.ReactNode }) {
  if (!open) return <p className="line">{children}</p>;
  return (
    <details onToggle={({ currentTarget }) => currentTarget.open && currentTarget.scrollIntoView({ block: "nearest" })}>
      <summary className="line">
        {children}
        <Chevron />
      </summary>
      {open}
    </details>
  );
}

/** What a step did, in numbers. `null` when the script is the same. A step that failed changed no part. */
function compare(before: Scene, after: Scene): string | null {
  if (before.script === after.script) return null;
  const missing = (from: Scene, to: Scene) => from.parts.filter((name) => !to.parts.includes(name)).length;
  const [added, removed] = [missing(after, before), missing(before, after)];
  const parts = [added && `+${added}`, removed && `\u2212${removed}`].filter(Boolean);
  const rows = diff(before.script, after.script);
  const lines = Math.max(rows.filter(({ kind }) => kind === "added").length, rows.filter(({ kind }) => kind === "removed").length);
  return [parts.length && `${parts.join(" ")} ${count(Math.max(added, removed), "part")}`, count(lines, "line", true)].filter(Boolean).join(", ");
}

const count = (n: number, thing: string, number = false) => `${number ? `${n} ` : ""}${thing}${n === 1 ? "" : "s"}`;

function Lines({ before, after }: { before: string; after: string }) {
  const rows = useMemo(() => shorten(diff(before, after)), [before, after]);
  return (
    <pre className="lines">
      {rows.map((row, i) => {
        if (!row) return <hr key={i} />;
        const Line = ({ same: "span", added: "ins", removed: "del" } as const)[row.kind];
        return <Line key={i}>{row.text}</Line>;
      })}
    </pre>
  );
}

/** The short answers of a model use bold and code, and nothing else from Markdown. */
function prose(text: string) {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((piece, i) => {
    if (piece.length > 2 && piece.startsWith("`") && piece.endsWith("`")) return <code key={i}>{piece.slice(1, -1)}</code>;
    if (piece.length > 4 && piece.startsWith("**") && piece.endsWith("**")) return <b key={i}>{piece.slice(2, -2)}</b>;
    return piece;
  });
}
