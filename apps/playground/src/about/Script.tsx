"use client";
import { Fragment, type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { TO_EDITOR } from "../addresses.ts";
import { FORMATS, type Format } from "../engine/types.ts";
import { toLink } from "../studio/share.ts";
import styles from "./about.module.css";
import { type Numbers, pieces, type Station } from "./stations.ts";

/** How far a finger goes from the smallest number to the largest. */
const WAY = 260;

/** The lines of a script that matter here, with the numbers that a hand can take. */
export function Script({ station, script, numbers, working, change }: { station: Station; script: string; numbers: Numbers; /** The number that the engine is at, when it takes long. */ working: string | null; change: (name: string, value: number) => void }) {
  return (
    <pre className={styles.script}>
      {pieces(script, station).map((piece) =>
        typeof piece === "string" ? (
          piece
        ) : (
          <Fragment key={piece.name}>
            <Handle name={piece.name} value={numbers[piece.name] ?? piece.value} {...station.numbers[piece.name]} change={(value) => change(piece.name, value)} />
            <span className={styles.working} role="status">
              {piece.name === working && "Updating…"}
            </span>
          </Fragment>
        ),
      )}
    </pre>
  );
}

function Handle({ name, value, min, max, change }: { name: string; value: number; min: number; max: number; change: (value: number) => void }) {
  const from = useRef<{ x: number; value: number } | null>(null);
  const to = (next: number) => {
    const whole = Math.min(max, Math.max(min, Math.round(next)));
    if (whole !== value) change(whole);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const far = Math.max(1, Math.round((max - min) / 10));
    const next = { ArrowRight: value + 1, ArrowUp: value + 1, ArrowLeft: value - 1, ArrowDown: value - 1, PageUp: value + far, PageDown: value - far, Home: min, End: max }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    to(next);
  };
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    from.current = { x: event.clientX, value };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  return (
    <span
      className={styles.handle}
      role="slider"
      tabIndex={0}
      aria-label={name}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      data-end={value === min ? "min" : value === max ? "max" : undefined}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={({ clientX }) => from.current && to(from.current.value + ((clientX - from.current.x) / WAY) * (max - min))}
      onLostPointerCapture={() => (from.current = null)}
    >
      {value}
    </span>
  );
}

export function Save({ save, name }: { save: (format: Format) => Promise<Uint8Array<ArrayBuffer>>; name: string }) {
  const [busy, setBusy] = useState<Format | null>(null);
  const [hasFailed, setFailed] = useState(false);
  const take = async (format: Format) => {
    setBusy(format);
    setFailed(false);
    try {
      const address = URL.createObjectURL(new Blob([await save(format)]));
      Object.assign(document.createElement("a"), { href: address, download: `${name}.${format}` }).click();
      setTimeout(() => URL.revokeObjectURL(address), 10_000);
    } catch (reason) {
      console.info("The file was not made:", reason);
      setFailed(true);
    }
    setBusy(null);
  };
  return (
    <div className={styles.save}>
      {FORMATS.map((format) => (
        <button key={format} type="button" aria-label={`Download ${format.toUpperCase()}`} aria-busy={busy === format} disabled={busy !== null} onClick={() => void take(format)}>
          {format.toUpperCase()}
        </button>
      ))}
      {hasFailed && <p role="alert">The file was not made. Try again.</p>}
    </div>
  );
}

/** The address is made again after each change, so it also works in a new tab. */
export function Open({ script }: { script: string }) {
  const [address, setAddress] = useState(TO_EDITOR);
  useEffect(() => {
    let isOld = false;
    void toLink(script, TO_EDITOR).then((link) => isOld || setAddress(link));
    return () => {
      isOld = true;
    };
  }, [script]);
  return (
    <a className={styles.open} href={address}>
      Open in the editor
    </a>
  );
}
