"use client";
import { useEffect, useRef, useState } from "react";
import { TO_EDITOR } from "../addresses.ts";
import styles from "./about.module.css";
import { NARROW, TABLE } from "./table.ts";

export function FirstScreen({ links }: { links: string[] }) {
  const screen = useRef<HTMLElement>(null);
  const [hasScrolled, setScrolled] = useState(false);

  useEffect(() => {
    const page = screen.current!.closest("main")!;
    const look = () => page.scrollTop > 0 && setScrolled(true);
    look();
    page.addEventListener("scroll", look, { passive: true });
    return () => page.removeEventListener("scroll", look);
  }, []);

  useEffect(() => {
    let isGone = false;
    let close = () => {};
    // The words and the still picture come first. Without WebGL, or without this file, they stay.
    const start = async () => {
      const { open } = await import("./lamp.ts");
      if (!isGone) close = await open(screen.current!);
      if (isGone) close();
    };
    const wait = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200));
    const run = () => wait(() => void start().catch((reason) => console.info("The first screen stays a picture:", reason)));
    if (document.readyState === "complete") run();
    else addEventListener("load", run, { once: true });
    return () => {
      isGone = true;
      removeEventListener("load", run);
      close();
    };
  }, []);

  return (
    <section className={styles.first} ref={screen}>
      <picture>
        <source media={NARROW} srcSet="/about/table-narrow.webp" />
        <img src="/about/table.webp" alt="" fetchPriority="high" />
      </picture>
      <canvas aria-hidden="true" />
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
      <a className={styles.down} href="#demos" hidden={hasScrolled}>
        Scroll
        <Arrow />
      </a>
    </section>
  );
}

const Arrow = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 8h10M9 4l4 4-4 4" />
  </svg>
);
