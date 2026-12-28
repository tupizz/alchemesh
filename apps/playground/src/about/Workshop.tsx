"use client";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { FORMATS, type Format } from "../engine/types.ts";
import { TO_EDITOR } from "../addresses.ts";
import { toLink } from "../studio/share.ts";
import styles from "./about.module.css";
import type { Stage } from "./stage.ts";
import { type Numbers, pieces, STATIONS, type Station, withNumbers } from "./stations.ts";

/** How far a finger goes from the smallest number to the largest. */
const WAY = 260;

/** One object after the other on one stage, each beside its script. */
export function Workshop({ scripts }: { scripts: string[] }) {
  const root = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const stage = useRef<Promise<Stage> | null>(null);
  const [now, setNow] = useState(0);
  const [numbers, setNumbers] = useState<Record<string, Numbers>>({});
  /** Without WebGL the pictures stay, and there is no engine to save with. */
  const [isStill, setStill] = useState(false);
  const { id, turn } = STATIONS[now];

  // The 3D and the engine come when the reader is one screen away.
  useEffect(() => {
    const near = new IntersectionObserver(
      (seen) => {
        const { isIntersecting } = seen.at(-1)!;
        if (!isIntersecting) return;
        near.disconnect();
        stage.current = import("./stage.ts").then(({ openStage }) => openStage(frame.current!));
        stage.current.then(
          (open) => open.show(STATIONS[0].id, STATIONS[0].turn, STATIONS[1].id),
          (reason) => {
            console.info("The objects stay pictures:", reason);
            setStill(true);
          },
        );
      },
      // The page scrolls in its own box, and a margin counts only around the box that scrolls.
      { root: root.current!.closest("main"), rootMargin: "100% 0px" },
    );
    near.observe(root.current!);
    // The station in the middle of the screen has the stage.
    const middle = new IntersectionObserver(
      (seen) => {
        for (const { isIntersecting, target } of seen) if (isIntersecting) setNow(Number((target as HTMLElement).dataset.station));
      },
      { rootMargin: "-55% 0px -44% 0px" },
    );
    for (const station of root.current!.querySelectorAll("[data-station]")) middle.observe(station);
    return () => {
      near.disconnect();
      middle.disconnect();
      void stage.current?.then((open) => open.close(), () => {});
    };
  }, []);

  useEffect(() => {
    const changed = numbers[id];
    void stage.current?.then(async (open) => {
      open.show(id, turn, STATIONS[now + 1]?.id);
      const trouble = changed && (await open.change(withNumbers(scripts[now], changed)));
      if (trouble) console.info("The engine did not take a number:", trouble);
    }, () => {});
  }, [id, turn, now, numbers, scripts]);

  return (
    <section className={styles.workshop} ref={root}>
      <div className={styles.stage}>
        <div ref={frame}>
          <img src={`/about/${id}.webp`} alt="" loading="lazy" />
          <canvas aria-hidden="true" />
        </div>
      </div>
      {STATIONS.map((station, i) => (
        <article key={station.id} data-station={i} data-object-id={station.id}>
          <h2>{station.title}</h2>
          <Script
            station={station}
            script={scripts[i]}
            numbers={numbers[station.id] ?? {}}
            change={(name, value) => setNumbers((all) => ({ ...all, [station.id]: { ...all[station.id], [name]: value } }))}
          />
          {station.canSave && !isStill && <Save save={async (format) => (await stage.current!).save(scripts[i], format)} name={station.id} />}
          <Open script={withNumbers(scripts[i], numbers[station.id] ?? {})} />
        </article>
      ))}
    </section>
  );
}

function Script({ station, script, numbers, change }: { station: Station; script: string; numbers: Numbers; change: (name: string, value: number) => void }) {
  return (
    <pre className={styles.script}>
      {pieces(script, station).map((piece) =>
        typeof piece === "string" ? piece : <Handle key={piece.name} name={piece.name} value={numbers[piece.name] ?? piece.value} {...station.numbers[piece.name]} change={(value) => change(piece.name, value)} />,
      )}
    </pre>
  );
}

/** A number in the script that a hand can take. */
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

function Save({ save, name }: { save: (format: Format) => Promise<Uint8Array<ArrayBuffer>>; name: string }) {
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
function Open({ script }: { script: string }) {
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
