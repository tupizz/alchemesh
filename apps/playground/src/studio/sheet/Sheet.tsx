/** The keys of the script over time, as in the Dope Sheet and the Graph Editor of Blender. */
import { type CSSProperties, type KeyboardEvent as KeyPress, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type Key, type KeyValue, tick, valueAt } from "../../language/keys.ts";
import { CommandButton } from "../CommandButton.tsx";
import { AddKey, Cross, Curve, DropKey, Keyframes, NextKey, Pause, Play, PreviousKey, ToEnd, ToStart } from "../icons.tsx";
import type { KeyHand } from "../key-hand.ts";
import { Radios } from "../Radios.tsx";
import type { State } from "../state.ts";
import type { Studio } from "../studio.ts";
import { Board, lastFrame } from "./board.ts";
import { colorOf } from "./curves.ts";
import { ROW, RULER } from "./drawing.ts";
import { choice, hasAll, type Row, rowsOf, without } from "./rows.ts";
import { type Opener, Way } from "./Way.tsx";

/** Where the keyboard is: on the name of a row, or on one of its keys. */
interface Cursor {
  row: string;
  frame: number | null;
}

const EDITORS = { lanes: "Dope Sheet", curves: "Graph Editor" } as const;
type Editor = keyof typeof EDITORS;
const FACES = (
  [
    ["lanes", Keyframes],
    ["curves", Curve],
  ] as const
).map(([id, Glyph]) => ({
  id,
  face: (
    <>
      <Glyph />
      <span>{EDITORS[id]}</span>
    </>
  ),
  attributes: { "aria-label": EDITORS[id] },
}));

const say = (value: KeyValue | null): string => (value === null ? "" : typeof value === "number" ? short(value) : value.map(short).join(", "));
const short = (value: number): string => value.toFixed(Math.abs(value) < 10 ? 2 : 1);

export function Sheet({ studio, state }: { studio: Studio; state: State }) {
  const hand = studio.keys;
  const { channels, chosen, active } = useSyncExternalStore(hand.subscribe, () => hand.state, () => hand.state);
  const { by, lift } = hand.state;
  const [editor, setEditor] = useState<Editor>("lanes");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [sight, setSight] = useState({ scroll: 0, height: 0 });
  const [cursor, setCursor] = useState<Cursor>({ row: "all", frame: null });
  const section = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const keys = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const way = useRef<Opener>(null);
  const board = useRef<Board | null>(null);
  const rows = useMemo(() => rowsOf(channels, closed), [channels, closed]);
  const end = lastFrame(state.time?.length ?? 0);
  const at = Math.max(0, rows.findIndex(({ id }) => id === cursor.row));
  const row: Row | undefined = rows[at];
  /** What the listeners that live as long as the sheet need of the last picture. */
  const now = useRef({ at });
  now.current = { at };

  useLayoutEffect(() => {
    const made = new Board(
      canvas.current!,
      hand,
      (scroll, height) => setSight((before) => (before.scroll === scroll && before.height === height ? before : { scroll, height })),
      (frame) => {
        // The first picture comes before the rows.
        if (!board.current) return;
        if (document.activeElement !== field.current) field.current!.value = String(Math.round(frame));
        for (const value of names.current!.querySelectorAll<HTMLElement>("[data-value]")) {
          const id = value.dataset.value;
          const channel = hand.carried.find((one) => `channel ${one.id}` === id);
          const words = channel ? say(valueAt(channel, hand.second)) : "";
          if (value.textContent !== words) value.textContent = value.title = words;
        }
        for (const key of keys.current!.querySelectorAll<HTMLElement>("[data-frame]")) {
          const place = Number(key.dataset.frame) + (key.ariaSelected === "true" ? (hand.state.by ?? 0) : 0);
          key.style.translate = board.current.placeOf(now.current.at, place).map((px) => `${px}px`).join(" ");
        }
      },
    );
    board.current = made;
    const list = names.current!;
    const wheel = (event: WheelEvent) => made.wheel(event, true);
    list.addEventListener("wheel", wheel, { passive: false });
    return () => {
      list.removeEventListener("wheel", wheel);
      made.dispose();
      board.current = null;
    };
  }, [hand]);
  useLayoutEffect(() => board.current?.show(rows, end), [rows, end, chosen, by, lift, at]);
  useLayoutEffect(() => board.current?.drawAs(editor), [editor]);

  useEffect(() => {
    hand.pressed = (event) => {
      const isHolding = hand.state.by !== null;
      const sheet = section.current!;
      const view = document.querySelector(".viewport");
      const isHere = sheet.matches(":hover") || (sheet.contains(document.activeElement) && !view?.matches(":hover"));
      // What the view has in its hand keeps the keys.
      if (!isHolding && (!isHere || studio.state.gesture !== null)) return false;
      return press(event, hand, board.current!, way.current!);
    };
    return () => void (hand.pressed = null);
  }, [hand, studio]);

  const own = useMemo(() => (row ? keysOf(row) : []), [row]);
  const nearest = (frame: number) => own.reduce((best, _, i) => (Math.abs(own[i].frame - frame) < Math.abs(own[best].frame - frame) ? i : best), 0);
  const current = own.length ? nearest(cursor.frame ?? hand.frame) : -1;
  const isWalking = useRef(false);
  const go = (next: Cursor) => {
    isWalking.current = true;
    setCursor(next);
  };
  // The focus follows the cursor, once what it goes to is there.
  useLayoutEffect(() => {
    if (!isWalking.current || !row) return;
    isWalking.current = false;
    board.current?.reveal(at, cursor.frame);
    (cursor.frame === null ? names : keys).current?.querySelector<HTMLElement>("[tabindex='0']")?.focus({ preventScroll: true });
  });

  const walk = (event: KeyPress) => {
    if (hand.state.by !== null || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || !row) return;
    const isOnKey = cursor.frame !== null && keys.current!.contains(event.target as Node);
    const { key } = event;
    const other = key === "ArrowDown" ? rows[at + 1] : key === "ArrowUp" ? rows[at - 1] : null;
    if (key === "ArrowDown" || key === "ArrowUp") {
      if (other) go({ row: other.id, frame: isOnKey && keysOf(other).length ? cursor.frame : null });
    } else if (key === "ArrowRight") {
      const next = isOnKey ? own[current + 1] : own[current];
      if (next) go({ row: row.id, frame: next.frame });
    } else if (key === "ArrowLeft") {
      if (isOnKey) go({ row: row.id, frame: own[current - 1]?.frame ?? null });
    } else if (isOnKey && (key === "Home" || key === "End")) go({ row: row.id, frame: (key === "Home" ? own[0] : own.at(-1)!).frame });
    else if (isOnKey && (key === " " || key === "Enter")) {
      const picked = choice([row], own[current].frame, own[current].frame);
      const isPicked = hasAll(chosen, picked);
      hand.choose(isPicked ? without(chosen, picked) : event.shiftKey ? merged(chosen, picked) : picked, row.kind === "channel" ? row.channels[0].id : active);
    } else if (isOnKey && ["g", "x", "Delete", "Backspace"].includes(event.key.length === 1 ? key.toLowerCase() : key) && !hasAll(chosen, choice([row], own[current].frame, own[current].frame))) {
      // The key with the focus is the one that the person means.
      hand.choose(choice([row], own[current].frame, own[current].frame));
      return;
    } else return;
    event.preventDefault();
  };
  // A key that moved keeps the focus.
  const wasBy = useRef(0);
  useEffect(() => {
    if (by !== null) wasBy.current = by;
    else if (wasBy.current && cursor.frame !== null) {
      setCursor({ ...cursor, frame: cursor.frame + wasBy.current });
      wasBy.current = 0;
    }
  }, [by, cursor]);

  /** The colour of each curve, which the row of it has too. */
  const colors = useMemo(() => new Map(rows.filter(({ kind }) => kind === "channel").map(({ id, channels: [channel] }, i) => [id, colorOf(channel, i)])), [rows]);
  const [first, last] = [Math.floor(sight.scroll / ROW), Math.ceil((sight.scroll + sight.height) / ROW)];
  const shown = rows.flatMap((one, i) => ((i >= first && i < last) || i === at ? [{ one, i }] : []));
  const chooseRow = (one: Row, adds: boolean) => {
    const picked = choice([one], -Infinity, Infinity);
    hand.choose(adds ? (hasAll(chosen, picked) ? without(chosen, picked) : merged(chosen, picked)) : picked, one.kind === "channel" ? one.channels[0].id : null);
    setCursor({ row: one.id, frame: null });
    // Degrees and metres have no height in common, so a curve that somebody asks for gets all of it.
    if (editor === "curves") board.current?.fit(one.kind === "all" ? null : new Set(one.channels.map(({ id }) => id)));
  };
  const fold = (id: string) => setClosed((before) => (before.has(id) ? new Set([...before].filter((one) => one !== id)) : new Set([...before, id])));

  return (
    <section className="dope area" ref={section} aria-label={EDITORS[editor]} onKeyDown={walk} data-holds={by !== null} data-editor={editor}>
      <div className="bar">
        <Radios label="Editor" className="editors" options={FACES} chosen={editor} onChoose={setEditor} />
        <div className="transport" role="group" aria-label="Playback">
          <button type="button" aria-label="First frame" data-tip onClick={() => hand.goToFrame(0)}>
            <ToStart />
          </button>
          <button type="button" aria-label="Previous key" data-tip data-keys="ArrowDown" onClick={() => hand.jump(-1)}>
            <PreviousKey />
          </button>
          <CommandButton id="play" studio={studio} state={state} label={state.time?.isPlaying ? "Pause" : "Play"}>
            {state.time?.isPlaying ? <Pause /> : <Play />}
          </CommandButton>
          <button type="button" aria-label="Next key" data-tip data-keys="ArrowUp" onClick={() => hand.jump(1)}>
            <NextKey />
          </button>
          <button type="button" aria-label="Last frame" data-tip onClick={() => hand.goToFrame(end)}>
            <ToEnd />
          </button>
        </div>
        <label className="frame">
          <span>Frame</span>
          <input
            ref={field}
            inputMode="numeric"
            aria-description={`Of ${end}`}
            onFocus={({ currentTarget }) => currentTarget.select()}
            onBlur={({ currentTarget }) => {
              const frame = Number(currentTarget.value);
              if (currentTarget.value.trim() && Number.isFinite(frame)) hand.goToFrame(Math.min(Math.round(frame), end));
              else currentTarget.value = String(Math.round(hand.frame));
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") event.currentTarget.value = String(Math.round(hand.frame));
              if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
              event.stopPropagation();
            }}
          />
          <span className="end">/ {end}</span>
        </label>
        <div className="edits">
          <Way hand={hand} ref={way} />
          <button type="button" className="icon" aria-label="Insert key" data-tip data-keys="I" onClick={() => hand.insert()}>
            <AddKey />
          </button>
          <button type="button" className="icon" aria-label="Delete keys" data-tip data-keys="X" aria-disabled={!chosen.size} onClick={() => hand.remove()}>
            <DropKey />
          </button>
          <button type="button" className="icon" aria-label="Close" data-tip onClick={() => studio.showSheet(false)}>
            <Cross />
          </button>
        </div>
      </div>
      <div className="tracks" style={{ "--row": `${ROW}px`, "--ruler": `${RULER}px` } as CSSProperties}>
        <div className="names" ref={names}>
          <div role="list" aria-label="Rows" style={{ translate: `0 ${-sight.scroll}px` }}>
            {shown.map(({ one, i }) => (
              <div role="listitem" key={one.id} className="row" data-kind={one.kind} data-active={one.kind === "channel" && one.channels[0].id === active} style={{ top: i * ROW }}>
                {one.kind !== "channel" && (
                  <button type="button" className="fold" tabIndex={-1} aria-label={one.name} aria-expanded={one.isOpen} onClick={() => fold(one.id)}>
                    <svg viewBox="0 0 8 6" aria-hidden="true">
                      <path d="M0 0h8L4 6Z" />
                    </svg>
                  </button>
                )}
                {one.kind === "channel" && <i style={{ background: editor === "curves" || one.channels[0].axis !== null ? colors.get(one.id) : undefined }} />}
                <button
                  type="button"
                  className="name"
                  title={one.about}
                  tabIndex={i === at ? 0 : -1}
                  aria-expanded={one.kind === "channel" ? undefined : one.isOpen}
                  aria-description={one.kind === "channel" && !one.channels[0].keys ? "The script calculates its keys" : undefined}
                  onFocus={() => (cursor.row !== one.id || cursor.frame !== null) && setCursor({ row: one.id, frame: null })}
                  onClick={(event) => chooseRow(one, event.shiftKey)}
                  onDoubleClick={() => one.kind !== "channel" && fold(one.id)}
                >
                  {one.name}
                </button>
                {one.kind === "channel" && <span data-value={one.id} />}
              </div>
            ))}
          </div>
        </div>
        <div className="over">
          <canvas ref={canvas} />
          <div className="keys-in-row" ref={keys} role="listbox" aria-multiselectable="true" aria-label={row ? `Keys of ${nameWith(rows, at)}` : undefined}>
            {own.slice(Math.max(current - 1, 0), current + 2).map((key) => {
              const place = own.indexOf(key);
              return (
                <div
                  key={place}
                  role="option"
                  data-frame={key.frame}
                  tabIndex={place === current ? 0 : -1}
                  aria-selected={hasAll(chosen, choice([row], key.frame, key.frame))}
                  aria-setsize={own.length}
                  aria-posinset={place + 1}
                  aria-label={`Frame ${Number(key.frame.toFixed(2))}${key.value === null ? "" : `, ${say(key.value)}`}${key.held === null ? "" : `, set by ${key.held}`}`}
                  onFocus={() => cursor.frame !== key.frame && setCursor({ row: row.id, frame: key.frame })}
                />
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

const nameWith = (rows: readonly Row[], at: number): string => {
  const { kind, name } = rows[at];
  if (kind !== "channel") return name;
  return `${rows.slice(0, at).findLast((row) => row.kind === "group")?.name ?? ""} ${name}`.trim();
};

/** The keys of a row, each frame once. Only a channel has values to tell. */
function keysOf({ kind, channels }: Row): Pick<Key, "frame" | "value" | "held">[] {
  if (kind === "channel") return channels[0].keys ?? [];
  const frames = new Map<number, Pick<Key, "frame" | "value" | "held">>();
  for (const { keys } of channels) for (const { frame, second } of keys ?? []) if (!frames.has(tick(second))) frames.set(tick(second), { frame, value: null, held: null });
  return [...frames.values()].sort((a, b) => a.frame - b.frame);
}

const merged = (a: KeyHand["state"]["chosen"], b: KeyHand["state"]["chosen"]) => new Map([...a, ...[...b].map(([id, ticks]) => [id, new Set([...(a.get(id) ?? []), ...ticks])] as const)]);

/** Does what a key means on the sheet. Returns false for one that means there what it means everywhere. */
function press({ key, code, altKey, metaKey, ctrlKey, shiftKey, repeat }: KeyboardEvent, hand: KeyHand, board: Board, way: Opener): boolean {
  const isHolding = hand.state.by !== null;
  if (metaKey || ctrlKey) return false;
  // With Alt, a Mac writes another letter.
  const name = altKey && code === "KeyA" ? "a" : key.length === 1 ? key.toLowerCase() : key;
  const side = { ArrowLeft: -1, ArrowRight: 1 }[name];
  const up = { ArrowDown: -1, ArrowUp: 1 }[name];
  if (isHolding) {
    if (side) board.step(side * (shiftKey ? 10 : 1));
    else if (up) board.step(0, up * (shiftKey ? 10 : 1));
    else if (name === "x" || name === "y") board.keepTo(name === "x" ? "time" : "value");
    else if (name === "Enter" || name === " ") board.finish(true);
    else if (name === "Escape") board.finish(false);
    // Whatever else it means, it is not for the scene while a key is in the hand.
    return true;
  }
  if (name === "a") {
    if (shiftKey) return false;
    if (altKey) hand.chooseNone();
    else hand.chooseAll();
  } else if (altKey) return false;
  else if (side) hand.goToFrame(Math.round(hand.frame) + side);
  else if (name === "ArrowUp") hand.jump(1);
  else if (name === "ArrowDown") hand.jump(-1);
  else if (name === "Home") board.fit();
  else if (repeat) return false;
  else if (name === "g") board.grab();
  else if (name === "i") hand.insert();
  else if (name === "t") way.open();
  else if (name === "x" || name === "Delete" || name === "Backspace") hand.remove();
  else if (name === "Escape" && hand.state.chosen.size) hand.chooseNone();
  else return false;
  return true;
}
