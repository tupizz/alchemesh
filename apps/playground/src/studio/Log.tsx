import { useEffect, useMemo, useRef, useState } from "react";
import { isEdit, type ToolName } from "../agent/tools.ts";
import { diff, shorten } from "../language/diff.ts";
import { Ways } from "./Connect.tsx";
import { Check, Chevron, Cross, Part } from "./icons.tsx";
import { blocksOf, type List } from "./lists.ts";
import { lost } from "./problems.ts";
import { Picture } from "./Picture.tsx";
import type { Entry, Scene, State } from "./state.ts";
import { fold, type Outcome, type StepEntry, weigh } from "./weigh.ts";
import type { Studio } from "./studio.ts";

/** The conversation: what was said, and each step of the work. */
export function Log({ studio, state }: { studio: Studio | null; state: State }) {
  const end = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const { log, busy } = state;

  const wasBusy = useRef(false);
  useEffect(() => {
    const hasEnded = wasBusy.current && !busy;
    wasBusy.current = busy;
    const last = log.at(-1)?.kind;
    // Who sends a message wants to see what comes of it, wherever they were.
    if (last === "work") pinned.current = true;
    if (!log.length || !pinned.current) return;
    end.current?.scrollIntoView({ block: "end" });
    // The picture under a long answer would push its first words away.
    if (!hasEnded || (last !== "answer" && last !== "result")) return;
    const answer = [...list.current!.querySelectorAll(".answer")].at(-1);
    if (answer && answer.getBoundingClientRect().top < list.current!.getBoundingClientRect().top) answer.scrollIntoView({ block: "start" });
  }, [log, busy]);
  useEffect(() => {
    // A long message makes the log shorter.
    const observer = new ResizeObserver(() => pinned.current && end.current?.scrollIntoView({ block: "end" }));
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, []);

  const { outcomes, joined, folded } = useMemo(() => {
    const weighed = weigh(log);
    return { ...weighed, folded: fold(log, weighed) };
  }, [log]);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const hidden = new Set(folded.flatMap(({ id, hides }) => (opened.has(id) ? [] : [...hides])));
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
      {log.map((entry) => {
        if (joined.has(entry.id)) return null;
        if (entry.kind !== "work") return <Item key={entry.id} entry={entry} studio={studio} state={state} outcome={outcomes.get(entry.id)} isHidden={hidden.has(entry.id)} />;
        const work = folded.find(({ id }) => id === entry.id);
        if (!work) return null;
        return (
          <button key={entry.id} type="button" className="line" aria-expanded={opened.has(entry.id)} onClick={() => setOpened(new Set(opened.has(entry.id) ? [...opened].filter((id) => id !== entry.id) : [...opened, entry.id]))}>
            {`Worked for ${duration(entry.seconds!)}, ${count(work.steps, "step", true)}`}
            <Chevron />
          </button>
        );
      })}
      {state.demoMissing ? (
        <div className="problem" role="alert">{lost("Alchemesh").text}</div>
      ) : waits && (
        <p className="waiting" role="status">
          <i />
          <span>{(last?.kind === "thinking" && last.seconds === null && nowOn(last.text)) || "Thinking"}</span>
          <Clock since={state.since} />
        </p>
      )}
      <div ref={end} />
    </div>
  );
}

/** What the model thinks about now, in the words of its last title, or of the last whole sentence of a summary. */
const nowOn = (thinking: string) => thinking.split(/(?<=[.!?])\s+|\n/).slice(0, -1).findLast((piece) => piece.trim())?.replace(/\.$/, "");

const duration = (seconds: number) => (seconds < 60 ? `${seconds} s` : [`${Math.floor(seconds / 60)} min`, seconds % 60 && `${seconds % 60} s`].filter(Boolean).join(" "));

/** The seconds that passed, for whoever looks. A screen reader finds them, and does not read each one aloud. */
function Clock({ since }: { since: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    // Four times a second, because a timer comes a little early or late, and a second must not be missed.
    const tick = () => setSeconds(Math.floor((performance.now() - since) / 1000));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [since]);
  return (
    <span className="clock" role="timer" aria-live="off">
      {seconds > 0 && duration(seconds)}
    </span>
  );
}

const STEPS: Record<ToolName, Record<"running" | "done" | "failed" | "unfinished", string>> = {
  write_script: { running: "Writing the script", done: "Wrote the script", failed: "Wrote a script with an error", unfinished: "Did not finish the script" },
  edit_script: { running: "Editing the script", done: "Edited the script", failed: "An edit did not work", unfinished: "Did not finish an edit" },
  look: { running: "Looking at", done: "Looked at", failed: "Could not see", unfinished: "Did not look at" },
  check: { running: "Measuring", done: "Measured", failed: "Could not measure", unfinished: "Did not measure" },
};
const OUTCOMES: Record<Outcome, string> = { fixed: ", fixed later", blind: ", and could not check it" };

function Item({ entry, studio, state, outcome, isHidden }: { entry: Exclude<Entry, { kind: "work" }>; studio: Studio | null; state: State; outcome: Outcome | undefined; isHidden: boolean }) {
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
      return <Answer text={entry.text} />;
    case "thinking":
      if (entry.seconds === null) return null;
      return <Fold isHidden={isHidden} open={entry.text && <p className="thought">{entry.text}</p>}>{`Thought for ${duration(entry.seconds)}`}</Fold>;
    case "step":
      return <Step entry={entry} outcome={outcome} isHidden={isHidden} since={entry.state === "running" && entry === state.log.at(-1) ? state.since : null} />;
    case "result":
      if (!entry.beside) return <Picture src={entry.image} name="The scene after this answer" className="result" hasTools />;
      return (
        <div className="beside">
          <Picture src={entry.beside} name="Your picture" className="result" />
          <Picture src={entry.image} name="The scene after this answer" className="result" />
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

/** `since` is for the step that goes on now. */
function Step({ entry: { tool, input, state, image, before, after, by, isUndo }, outcome, isHidden, since }: { entry: StepEntry; outcome: Outcome | undefined; isHidden: boolean; since: number | null }) {
  const { part = "" } = input as { part?: string };
  const about = part || (tool === "look" ? "the scene" : "");
  // One without a result was cut or stopped.
  const ending = state === "failed" && !after ? "unfinished" : state;
  const change = useMemo(() => (after && isEdit(tool) ? compare(before, state === "failed" ? { ...after, parts: before.parts } : after) : null), [tool, before, after, state]);
  return (
    <div className="step" data-state={outcome === "fixed" ? outcome : state} hidden={isHidden}>
      <Fold open={change && <Lines before={before.script} after={after!.script} />}>
        {state === "running" ? <i /> : state === "done" || outcome === "fixed" ? <Check /> : <Cross />}
        <span>
          {by ? `${by} ${isUndo ? "took back a change" : "edited the script"}` : STEPS[tool][ending]}
          {about && ` ${about}`}
          {outcome && OUTCOMES[outcome]}
        </span>
        {change && <small>{change}</small>}
        {since !== null && <Clock since={since} />}
      </Fold>
      {image && <Picture src={image} name="The scene at this step" className="picture" />}
    </div>
  );
}

/** One line that opens, when there is something to see in it. */
function Fold({ open, isHidden, children }: { open: React.ReactNode; isHidden?: boolean; children: React.ReactNode }) {
  if (!open) return <p className="line" hidden={isHidden}>{children}</p>;
  return (
    <details hidden={isHidden} onToggle={({ currentTarget }) => currentTarget.open && currentTarget.scrollIntoView({ block: "nearest" })}>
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

function Answer({ text }: { text: string }) {
  const blocks = useMemo(() => blocksOf(text), [text]);
  return <div className="answer">{blocks.map((block, i) => (typeof block === "string" ? <p key={i}>{prose(block)}</p> : <Points key={i} list={block} />))}</div>;
}

function Points({ list: { start, items } }: { list: List }) {
  const points = items.map(({ text, lists }, i) => (
    <li key={i}>
      {prose(text)}
      {lists.map((list, i) => (
        <Points key={i} list={list} />
      ))}
    </li>
  ));
  return start === null ? <ul>{points}</ul> : <ol start={start}>{points}</ol>;
}

/** The short answers of a model use lists, bold and code, and nothing else from Markdown. */
function prose(text: string) {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((piece, i) => {
    if (piece.length > 2 && piece.startsWith("`") && piece.endsWith("`")) return <code key={i}>{piece.slice(1, -1)}</code>;
    if (piece.length > 4 && piece.startsWith("**") && piece.endsWith("**")) return <b key={i}>{piece.slice(2, -2)}</b>;
    return piece;
  });
}
