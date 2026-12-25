"use client";

import { type CSSProperties, type PointerEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FIRST_SCRIPT } from "../demo/scenes.ts";
import type { Material } from "../engine/types.ts";
import type { Row } from "../language/operations.ts";
import { keepAwake } from "./awake.ts";
import { fromHash as toRoom } from "../room/key.ts";
import { Chat } from "./Chat.tsx";
import { Code } from "./Code.tsx";
import { Dropping } from "./Dropping.tsx";
import { press } from "./commands.ts";
import { Palette } from "./Palette.tsx";
import { Parts } from "./Parts.tsx";
import { fromHash } from "./share.ts";
import { INITIAL, type State } from "./state.ts";
import { Studio } from "./studio.ts";
import { Tips } from "./Tips.tsx";
import { TopBar } from "./TopBar.tsx";
import { Viewport } from "./Viewport.tsx";

const TABS = ["Chat", "Script", "Parts"] as const;
const nothing = () => () => {};

export function Editor({ operations }: { operations: Row[] }) {
  const [studio, setStudio] = useState<Studio | null>(null);
  useEffect(() => {
    let made: Studio | null = null;
    let left = false;
    const invited = toRoom(location.hash);
    void fromHash(location.hash)
      .then((script) => ({ script, broken: false }))
      .catch(() => ({ script: null, broken: true }))
      .then(({ script, broken }) => {
        if (left) return;
        made = new Studio(invited ? "" : (script ?? FIRST_SCRIPT), operations, broken ? "This link is damaged, so its scene cannot be opened." : null, invited);
        setStudio(made);
      });
    return () => {
      left = true;
      made?.dispose();
    };
  }, []);
  useEffect(() => keepAwake(), []);
  useEffect(() => {
    if (!studio) return;
    const keys = (event: KeyboardEvent) => {
      // An open menu has the keys to itself.
      if (document.querySelector("[popover=auto]:popover-open, dialog[open]")) return;
      const writes = (event.target as Element | null)?.closest("input, textarea, select, [contenteditable=true]");
      if (!event.defaultPrevented && press(studio, event, !!writes)) event.preventDefault();
    };
    // Another link in the same tab only changes what follows `#`.
    const another = () => location.reload();
    addEventListener("keydown", keys);
    addEventListener("hashchange", another);
    return () => {
      removeEventListener("keydown", keys);
      removeEventListener("hashchange", another);
    };
  }, [studio]);
  const state: State = useSyncExternalStore(studio?.subscribe ?? nothing, () => studio?.state ?? INITIAL, () => INITIAL);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Chat");
  const root = useRef<HTMLDivElement>(null);

  return (
    <div className="studio" ref={root} data-tab={tab}>
      <TopBar studio={studio} state={state} />
      <Viewport studio={studio} state={state} />
      <nav className="tabs" role="tablist" aria-label="Panels" style={{ "--at": TABS.indexOf(tab) } as CSSProperties}>
        {TABS.map((name) => (
          <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </nav>
      <Code studio={studio} state={state} />
      {/* A message about a scene that is not here yet would be about nothing. */}
      <Chat studio={state.opening ? null : studio} state={state} />
      <Parts studio={studio} state={state} materials={useMaterials(studio, state)} />
      {studio && <Palette studio={studio} state={state} asked={() => setTab("Chat")} />}
      {studio && <Tips studio={studio} state={state} />}
      {studio && <Dropping studio={studio} />}
      <Divider root={root} name="--left" axis="x" min={280} max={640} label="Resize the script" />
      <Divider root={root} name="--right" axis="x" min={200} max={420} flip label="Resize the parts" />
      <Divider root={root} name="--chat" axis="y" min={160} max={640} flip label="Resize the conversation" />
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
