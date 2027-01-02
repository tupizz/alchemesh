"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { TO_EDITOR } from "../addresses.ts";
import { persist } from "../arrival.ts";
import { Mark } from "../brand/Mark.tsx";
import styles from "./about.module.css";
import type { Hands } from "./hands.ts";
import { Open, Save, Script } from "./Script.tsx";
import { type Numbers, STATIONS, withNumbers } from "./stations.ts";
import { NARROW, TABLE } from "./table.ts";
import type { Tour as Scene } from "./tour.ts";

const LESS = "(prefers-reduced-motion: reduce)";
/** After how many milliseconds somebody asks whether a number did anything. */
const LONG = 400;

/** The workshop: the whole table first, then one machine after the other, each beside its script, and the table again at the end. The other parts of the page go over it. */
export function Tour({ links, scripts, children }: { links: string[]; scripts: string[]; children: ReactNode }) {
  const root = useRef<HTMLElement>(null);
  const scene = useRef<Scene | null>(null);
  const hands = useRef<Promise<Hands> | null>(null);
  const [numbers, setNumbers] = useState<Record<string, Numbers>>({});
  /** Without WebGL the pictures stay, and there is no engine to save with. */
  const [isStill, setStill] = useState(false);
  const [hasScrolled, setScrolled] = useState(false);
  /** The number that the engine has been at for long, and how many there were. */
  const [working, setWorking] = useState<{ id: string; name: string } | null>(null);
  const newest = useRef(0);
  /** Until a machine is made, keep just its latest numbers, including across a lost connection. */
  const pending = useRef(new Map<string, () => void>());
  const engine = () => (hands.current ??= persist(() => import("./hands.ts")).then(({ Hands }) => new Hands()).catch((error) => {
    hands.current = null;
    throw error;
  }));

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const resume = () => {
      if (scene.current) for (const update of pending.current.values()) update();
    };
    addEventListener("online", resume, { signal });
    // The words and the picture come first. Without WebGL, or without this file, they stay.
    const start = async () => {
      if (signal.aborted) return;
      const { openTour } = await persist(() => import("./tour.ts"), signal);
      if (signal.aborted) return;
      const open = await openTour(root.current!, signal);
      if (signal.aborted) return open.close();
      scene.current = open;
      resume();
    };
    const wait = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200));
    const run = () =>
      wait(() =>
        void start().catch((reason) => {
          if (signal.aborted) return;
          console.info("The workshop stays a picture:", reason);
          pending.current.clear();
          setStill(true);
        }),
      );
    if (document.readyState === "complete") run();
    else addEventListener("load", run, { once: true });

    const page = root.current!.closest("main")!;
    const look = () => {
      if (page.scrollTop > 0) setScrolled(true);
      // The engine comes when the first number is near.
      if (page.scrollTop > innerHeight / 3 && scene.current) void engine().catch(() => {});
    };
    look();
    page.addEventListener("scroll", look, { passive: true });
    return () => {
      controller.abort();
      removeEventListener("load", run);
      page.removeEventListener("scroll", look);
      scene.current?.close();
      scene.current = null;
      void hands.current?.then((open) => open.close(), () => {});
      hands.current = null;
    };
  }, []);

  const change = (i: number, name: string, value: number) => {
    const { id } = STATIONS[i];
    const changed = { ...numbers[id], [name]: value };
    setNumbers((all) => ({ ...all, [id]: changed }));
    if (isStill) return;
    const script = withNumbers(scripts[i], changed);
    let running = false;
    const update = async () => {
      if (running || !scene.current) return;
      running = true;
      const mine = ++newest.current;
      const long = setTimeout(() => newest.current === mine && setWorking({ id, name }), LONG);
      try {
        const trouble = await (await engine()).make(id, script, matchMedia(LESS).matches, (model) => {
          if (!scene.current) return;
          scene.current.replace(id, model);
          root.current!.dataset.made = script;
        });
        if (trouble) console.info("The engine did not take a number:", trouble);
        else if (pending.current.get(id) === update) pending.current.delete(id);
      } catch (reason) {
        console.info("The engine did not arrive:", reason);
      } finally {
        running = false;
        clearTimeout(long);
        if (newest.current === mine) setWorking(null);
      }
    };
    pending.current.set(id, update);
    void update();
  };

  return (
    <section className={styles.tour} ref={root}>
      <div className={styles.view}>
        <picture>
          {/* The lamp is still off, but for whoever will not see it come on. */}
          <source media={`${NARROW} and ${LESS}`.replace(",", ` and ${LESS},`)} srcSet="/about/table-narrow.webp" />
          <source media={LESS} srcSet="/about/table.webp" />
          <source media={NARROW} srcSet={isStill ? "/about/table-narrow.webp" : "/about/dark-narrow.webp"} />
          <img src={isStill ? "/about/table.webp" : "/about/dark.webp"} alt="" fetchPriority="high" />
        </picture>
        <canvas aria-hidden="true" />
      </div>
      <div className={styles.first} data-first="">
        <div className={styles.words}>
          <p className={styles.brand}>
            <Mark size={28} />
            Alchemesh
          </p>
          <h1>3D models from short scripts, by you or an AI agent.</h1>
          <a className={styles.go} href={TO_EDITOR}>
            Open the editor
          </a>
        </div>
        <ul className={styles.objects} aria-label="Open one of these in the editor">
          {TABLE.map(({ id, name }, i) => (
            <li key={id}>
              <a href={links[i]} data-object={id} draggable={false}>
                <span>
                  Open the {name.toLowerCase()}
                  <Arrow />
                </span>
              </a>
            </li>
          ))}
        </ul>
        <a className={styles.down} href="#engine" hidden={hasScrolled}>
          Scroll
          <Arrow />
        </a>
      </div>
      {STATIONS.map((station, i) => {
        const { id, title, canSave } = station;
        return (
          <article key={id} id={id} data-station={i}>
            <div>
              <h2>{title}</h2>
              <Script station={station} script={scripts[i]} numbers={numbers[id] ?? {}} working={working?.id === id ? working.name : null} change={(name, value) => void change(i, name, value)} />
              {canSave && !isStill && <Save save={async (format) => (await engine()).save(withNumbers(scripts[i], numbers[id] ?? {}), format)} name={id} />}
              <Open script={withNumbers(scripts[i], numbers[id] ?? {})} />
            </div>
            <img src={`/about/${id}.webp`} alt="" loading="lazy" />
          </article>
        );
      })}
      <div className={styles.cover} data-cover="">
        {children}
      </div>
      <div className={styles.end}>
        <picture>
          <source media={NARROW} srcSet="/about/table-narrow.webp" />
          <img src="/about/table.webp" alt="" loading="lazy" />
        </picture>
        <div className={styles.words}>
          <h2>Start with a sentence or a number.</h2>
          <a className={styles.go} href={TO_EDITOR}>
            Open the editor
          </a>
        </div>
        <footer>
          <a href="https://github.com/tupizz/alchemesh">Source</a>
          <a href="https://github.com/tupizz/alchemesh/blob/main/LICENSE">GPL-3.0-or-later</a>
          <a href="/privacy">Privacy</a>
        </footer>
      </div>
    </section>
  );
}

const Arrow = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 8h10M9 4l4 4-4 4" />
  </svg>
);
