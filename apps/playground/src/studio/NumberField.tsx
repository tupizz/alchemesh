import { type PointerEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRunning } from "./running.ts";
import type { Answer } from "./studio.ts";

interface Props {
  label: string;
  /** The id of what else there is to know about it. */
  about?: string;
  /** What the script says about it. It is the tip of the field, and is read aloud after the name. */
  note?: string;
  value: number;
  /** What one step of the hand adds. Without it, the value says how much. */
  step?: number;
  /**
   * Called many times with "preview" while the person drags, and once with "keep". `undefined` from one that asks the
   * engine first: what became of it comes later, as another value.
   */
  onChange: (value: number, moment: "preview" | "keep") => Answer | undefined;
  onCancel: () => void;
  /** The field is about to change. */
  onStart: () => void;
  disabled: boolean;
  /** What it counts in, inside the field. */
  unit?: string;
  /** A hand stops before zero. */
  isLength?: boolean;
  /** The value goes along with the hand as far as it can, so the field shows that and not where the hand is. */
  isLive?: boolean;
}

const DRAG_PX = 3;
const TOUCH_DRAG_PX = 8;

/** A number as in Blender: drag it sideways, or click it and type. */
export function NumberField({ label, about, note, value, step = stepOf(value), onChange, onCancel, onStart, disabled, unit, isLength = false, isLive = false }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [isHeld, setHeld] = useState(false);
  const [isDragged, setDragged] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  /** The last value that this hand gave. It is already there, so it does not run to it. */
  const mine = useRef<number | null>(null);
  const shown = useRunning(value, isHeld || isDragged || draft !== null || value === mine.current);
  const least = (next: number) => tidy(isLength ? Math.max(step, next) : next);
  const change = (next: number, moment: "preview" | "keep") => {
    mine.current = next;
    return onChange(next, moment);
  };

  const drag = (event: PointerEvent<HTMLInputElement>) => {
    if (disabled || event.button !== 0 || document.activeElement === event.currentTarget) return;
    event.preventDefault();
    const field = event.currentTarget;
    const from = event.clientX;
    const touch = event.pointerType === "touch" && matchMedia("(pointer: coarse)").matches;
    let last: number | null = null;
    field.setPointerCapture(event.pointerId);
    const move = ({ clientX, clientY, ctrlKey }: globalThis.PointerEvent) => {
      const travelled = clientX - from;
      if (last === null) {
        // Leave a tap to the keyboard and a vertical swipe to the panel, even before pointercancel.
        if (Math.abs(travelled) < (touch ? TOUCH_DRAG_PX : DRAG_PX)) return;
        if (touch && Math.abs(clientY - event.clientY) >= Math.abs(travelled)) return;
        onStart();
      }
      const by = Math.round(travelled / 3) * step * (ctrlKey ? 10 : 1);
      last = least(value + by);
      setDragged(true);
      const answer = change(last, "preview");
      if (answer === "over") stop();
      else setDraft(isLive || answer === "refused" ? null : String(last));
    };
    const stop = () => {
      field.removeEventListener("pointermove", move);
      field.removeEventListener("pointerup", end);
      field.removeEventListener("pointercancel", end);
      removeEventListener("keydown", leave, true);
      setDraft(null);
      setDragged(false);
    };
    const end = ({ type }: Event) => {
      stop();
      if (last === null) {
        if (type === "pointerup") {
          field.focus();
          field.select();
        }
      } else if (type === "pointerup") change(last, "keep");
      else onCancel();
    };
    /** The first Escape is for what the hand has, before anything else on the page hears it. */
    const leave = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stop();
      if (last !== null) onCancel();
    };
    addEventListener("keydown", leave, true);
    field.addEventListener("pointermove", move);
    field.addEventListener("pointerup", end);
    field.addEventListener("pointercancel", end);
  };

  const type = () => {
    const typed = draft === null ? Number.NaN : Number(draft.replace(",", "."));
    setDraft(null);
    if (draft?.trim() && Number.isFinite(typed) && typed !== value) {
      onStart();
      change(typed, "keep");
    }
  };

  const field = (
    <input
      ref={input}
      className="number"
      inputMode="decimal"
      aria-label={label}
      aria-describedby={about}
      aria-description={note}
      data-tip={note && ""}
      disabled={disabled}
      value={draft ?? String(tidy(shown))}
      onPointerDown={drag}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={({ currentTarget }) => {
        // A number that still runs would mix with what the person types. It stops before they choose it.
        flushSync(() => setHeld(true));
        currentTarget.select();
      }}
      onBlur={() => {
        setHeld(false);
        type();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        else if (event.key === "Escape") {
          setDraft(null);
          requestAnimationFrame(() => input.current?.blur());
        } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          onStart();
          change(least(value + (event.key === "ArrowUp" ? step : -step)), "keep");
        }
      }}
    />
  );
  return unit ? (
    <span className="measure">
      {field}
      <abbr>{unit}</abbr>
    </span>
  ) : (
    field
  );
}

/** One unit of the last digit that a person would care about: 70 moves by 1, and 0.2 by 0.01. */
function stepOf(value: number): number {
  if (value === 0) return 1;
  const size = Math.floor(Math.log10(Math.abs(value)));
  return Number.isInteger(value) ? 10 ** Math.max(0, size - 1) : 10 ** (size - 1);
}
const tidy = (value: number) => Number(value.toPrecision(6));
