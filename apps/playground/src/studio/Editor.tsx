"use client";

import { type CSSProperties, type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { prepareEngine } from "../engine/engine.ts";
import type { Material } from "../engine/types.ts";
import type { Row } from "../language/operations.ts";
import { HOME } from "../addresses.ts";
import { taker } from "../handover/take.ts";
import { keepAwake } from "./awake.ts";
import { whyNotKept } from "../projects/shelf.ts";
import { addressOf, start, type Wanted } from "../projects/start.ts";
import { isKeptOpen } from "./aside.ts";
import { Chat } from "./Chat.tsx";
import { Code } from "./Code.tsx";
import { Dropping } from "./Dropping.tsx";
import { press } from "./commands.ts";
import { useRoomAboveKeyboard } from "./keyboard.ts";
import { Palette } from "./Palette.tsx";
import { LinkedBeside } from "./LinkedAgent.tsx";
import { Parts } from "./Parts.tsx";
import { Projects } from "./Projects.tsx";
import { INITIAL, type Panel, PANELS, type State } from "./state.ts";
import { Sheet } from "./sheet/Sheet.tsx";
import { Studio } from "./studio.ts";
import { Tips } from "./Tips.tsx";
import { TopBar } from "./TopBar.tsx";
import { VideoPanel } from "./VideoPanel.tsx";
import { Viewport } from "./Viewport.tsx";

const nothing = () => () => {};

/** `engine` is the build that the scenes of this page come from. */
export function Editor({ operations, engine }: { operations: Row[]; engine: string }) {
  const [studio, setStudio] = useState<Studio | null>(null);
  const [opened, setOpened] = useState<{ wanted: Wanted; before: Studio | null }>({ wanted: null, before: null });
  useEffect(() => {
    prepareEngine();
    let made: Studio | null = null;
    let left = false;
    const { wanted, before } = opened;
    void start(wanted, engine).then((first) => {
      if (left) return void first.project?.leave();
      // After a reload a demo must not play again over what the person made of it.
      if (before || first.invited || first.demo) history.replaceState(null, "", addressOf(first.invited));
      made = new Studio(first, operations, (wanted) => setOpened({ wanted, before: made }), before);
      setStudio(made);
    });
    return () => {
      left = true;
      setStudio(null);
      made?.dispose();
    };
  }, [opened]);
  useEffect(() => keepAwake(), []);
  useEffect(() => {
    if (!studio) return;
    const keys = (event: KeyboardEvent) => {
      // An open menu has the keys to itself.
      if (document.querySelector("[popover=auto]:popover-open, dialog[open]")) return;
      const target = event.target as Element | null;
      // The space bar presses a button and turns the pages of a text.
      if (event.key === " " && target?.closest("button, a, summary, [role=log]")) return;
      const writes = target?.closest("input, textarea, select, [contenteditable=true]");
      if (!event.defaultPrevented && press(studio, event, !!writes)) event.preventDefault();
    };
    // Another link in the same tab only changes what follows `#`.
    const another = () => location.reload();
    const back = ({ persisted }: PageTransitionEvent) => persisted && void studio.comeBack();
    addEventListener("keydown", keys);
    addEventListener("hashchange", another);
    addEventListener("pageshow", back);
    return () => {
      removeEventListener("keydown", keys);
      removeEventListener("hashchange", another);
      removeEventListener("pageshow", back);
    };
  }, [studio]);
  const taken = useSyncExternalStore(taker.subscribe, () => taker.state, () => taker.state);
  const hasShownLast = useRef(false);
  useEffect(() => {
    const shelf = studio?.shelf;
    if (!shelf) return;
    if (shelf.projects.isHere) return taker.start(shelf);
    let left = false;
    const come = async () => {
      await shelf.takeLeft().catch(() => {});
      const projects = await shelf.all().catch(() => []);
      if (left) return;
      if (projects.length && studio.isUntouched) return studio.go(null);
      studio.hearShelf(null);
      taker.start(shelf);
    };
    void shelf.projects.whole.then(come, (error) => left || studio.hearShelf(whyNotKept(error)));
    return () => void (left = true);
  }, [studio]);
  useEffect(() => {
    const { count, isAhead, problem } = taken;
    if (!studio || count === null) return;
    // At the first address the last project would be open now.
    if (count && !isAhead && !hasShownLast.current && studio.isUntouched) {
      hasShownLast.current = true;
      return studio.go(null);
    }
    const { hostname } = new URL(HOME);
    if (count) studio.tell(`${count === 1 ? "1 project" : `${count} projects`} from ${hostname} ${count === 1 ? "is" : "are"} here now, under “Projects”.`);
    if (problem) studio.tell(`This browser ${problem === "full" ? "has no space for all" : "did not keep all"} of your projects from ${hostname}. They are still there.`);
    taker.told();
  }, [studio, taken]);
  const state: State = useSyncExternalStore(studio?.subscribe ?? nothing, () => studio?.state ?? INITIAL, () => INITIAL);
  const [tab, setTab] = useState<Panel>("Chat");
  const root = useRef<HTMLDivElement>(null);
  useRoomAboveKeyboard(root);
  // The name is written in the list.
  useEffect(() => {
    if (state.renaming) setTab("Parts");
  }, [state.renaming]);
  useEffect(() => {
    if (state.turn) setTab(state.turn.to);
  }, [state.turn]);
  // Before the scene is there, so that the panels do not move when it comes.
  const [wasOpen, setWasOpen] = useState(false);
  useLayoutEffect(() => setWasOpen(isKeptOpen("script")), []);

  // While a model writes the script, the lines that move the scene can be missing for a moment.
  const hadSheet = useRef(false);
  const showsSheet = state.showsSheet && ((state.hasKeys && state.time !== null) || (state.busy && hadSheet.current));
  hadSheet.current = showsSheet;

  return (
    <div className="studio" ref={root} data-tab={tab} data-script={studio ? state.showsScript : wasOpen} data-sheet={showsSheet}>
      <TopBar studio={studio} state={state} />
      <Viewport studio={studio} state={state} />
      {studio && showsSheet && <Sheet studio={studio} state={state} />}
      <div className="panels">
        <nav className="tabs" role="tablist" aria-label="Panels" style={{ "--at": PANELS.indexOf(tab) } as CSSProperties}>
          {PANELS.map((name) => (
            <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
              {name}
            </button>
          ))}
        </nav>
        {/* On a phone it stays while the panels change. */}
        <LinkedBeside studio={studio} state={state} />
      </div>
      <Code studio={studio} state={state} />
      {/* A message about a scene that is not here yet would be about nothing. */}
      <Chat studio={state.opening ? null : studio} state={state} />
      <Parts studio={studio} state={state} materials={useMaterials(studio, state)} />
      {studio && state.video?.done === null && <VideoPanel studio={studio} state={state} video={state.video} />}
      {studio && <Palette studio={studio} state={state} asked={() => setTab("Chat")} />}
      {studio?.shelf && <Projects studio={studio} shelf={studio.shelf} state={state} />}
      {studio && <Tips studio={studio} state={state} />}
      {studio && <Dropping studio={studio} />}
      <Divider root={root} name="--left" axis="x" min={280} max={640} label="Resize the chat" />
      <Divider root={root} name="--right" axis="x" min={200} max={420} flip label="Resize the parts" />
      <Divider root={root} name="--chat" axis="y" min={160} max={640} flip label="Resize the script" />
      {showsSheet && <Divider root={root} name="--sheet" axis="y" min={124} max={640} flip label="Resize the Dope Sheet" />}
    </div>
  );
}

function useMaterials(studio: Studio | null, { parts }: State): Map<string, Material[]> {
  return useMemo(() => studio?.materials ?? new Map(), [studio, parts]);
}

/** The border between two areas. Drag it, or use the arrow keys. */
function Divider({ root, name, axis, min, max, flip, label }: { root: React.RefObject<HTMLDivElement | null>; name: string; axis: "x" | "y"; min: number; max: number; flip?: boolean; label: string }) {
  const read = () => Number.parseFloat(getComputedStyle(root.current!).getPropertyValue(name));
  const write = (value: number) => root.current!.style.setProperty(name, `${Math.max(min, Math.min(max, value))}px`);
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const from = axis === "x" ? event.clientX : event.clientY;
    const size = read();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const move = (next: globalThis.PointerEvent) => write(size + ((axis === "x" ? next.clientX : next.clientY) - from) * (flip ? -1 : 1));
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", move), { once: true });
  };
  return (
    <div
      className={`divider ${axis} ${name.slice(2)}`}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      onPointerDown={drag}
      onKeyDown={({ key }) => {
        const step = { ArrowLeft: -16, ArrowUp: -16, ArrowRight: 16, ArrowDown: 16 }[key];
        if (step) write(read() + step * (flip ? -1 : 1));
      }}
    />
  );
}
