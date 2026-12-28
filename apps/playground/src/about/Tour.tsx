"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { TO_EDITOR } from "../addresses.ts";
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
  const engine = () => (hands.current ??= import("./hands.ts").then(({ Hands }) => new Hands()));

  useEffect(() => {
    let isGone = false;
    // The words and the picture come first. Without WebGL, or without this file, they stay.
    const start = async () => {
      const { openTour } = await import("./tour.ts");
      if (isGone) return;
      const open = await openTour(root.current!);
      if (isGone) open.close();
      else scene.current = open;
    };
    const wait = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200));
    const run = () =>
      wait(() =>
        void start().catch((reason) => {
          if (isGone) return;
          console.info("The workshop stays a picture:", reason);
          setStill(true);
        }),
      );
    if (document.readyState === "complete") run();
    else addEventListener("load", run, { once: true });

    const page = root.current!.closest("main")!;
    const look = () => {
      if (page.scrollTop > 0) setScrolled(true);
      // The engine comes when the first number is near.
      if (page.scrollTop > innerHeight / 3 && scene.current) void engine();
    };
    look();
    page.addEventListener("scroll", look, { passive: true });
    return () => {
      isGone = true;
      removeEventListener("load", run);
      page.removeEventListener("scroll", look);
      scene.current?.close();
      void hands.current?.then((open) => open.close(), () => {});
    };
  }, []);

  const change = async (i: number, name: string, value: number) => {
    const { id } = STATIONS[i];
    const changed = { ...numbers[id], [name]: value };
    setNumbers((all) => ({ ...all, [id]: changed }));
    if (!scene.current) return;
    const script = withNumbers(scripts[i], changed);
    const mine = ++newest.current;
    const long = setTimeout(() => newest.current === mine && setWorking({ id, name }), LONG);
    const trouble = await (await engine()).make(id, script, matchMedia(LESS).matches, (model) => {
      scene.current!.replace(id, model);
      root.current!.dataset.made = script;
    });
    clearTimeout(long);
    if (newest.current === mine) setWorking(null);
    if (trouble) console.info("The engine did not take a number:", trouble);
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
            <svg viewBox="4 4 24 23" aria-hidden="true">
              <path d="M16 6 27 25H5L16 6Zm0 0v12.500M5 25l11-6.500L27 25" />
            </svg>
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
