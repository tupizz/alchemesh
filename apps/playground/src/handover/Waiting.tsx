"use client";
import { useEffect, useState } from "react";
import { EDITOR, HOME } from "../addresses.ts";
import { BRING } from "./words.ts";
import styles from "./waiting.module.css";

/** Tells somebody whose projects are at this address, and not in the editor yet, where they are. Nobody else sees it. */
export function Waiting() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (location.origin !== HOME) return;
    let stop = () => {};
    let isGone = false;
    const start = async () => {
      const { Giver, listen } = await import("./give.ts");
      const look = async () => !isGone && setCount((await giver?.waiting().catch(() => []))?.length ?? 0);
      const giver = await Giver.open(() => void look());
      if (!giver || isGone) return;
      stop = listen(giver);
      await look();
    };
    const run = () => void start().catch(() => {});
    if (document.readyState === "complete") run();
    else addEventListener("load", run, { once: true });
    return () => {
      isGone = true;
      removeEventListener("load", run);
      stop();
    };
  }, []);
  if (!count) return null;
  return (
    <aside className={styles.top}>
      <div className={styles.waiting}>
        <p>Your projects are here</p>
        {/* The editor asks the tab that opened it. */}
        <a href={`${EDITOR}/${BRING}`} target="_blank" rel="opener">
          Open them in the editor
        </a>
      </div>
    </aside>
  );
}
