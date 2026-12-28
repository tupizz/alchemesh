"use client";
import { useEffect, useState } from "react";
import { EDITOR } from "../addresses.ts";
import { Giver, listen } from "./give.ts";
import type { Answer } from "./words.ts";

/** Long enough to read that it is done. */
const CLOSE_MS = 800;

/** Gives the projects of this address to the editor that has this page in a frame, or that opened it. */
export function Handover() {
  const [words, setWords] = useState("Bringing your projects to the editor.");
  useEffect(() => {
    const editor: Window | null = parent === window ? opener : parent;
    if (!editor) return;
    let stop = () => {};
    let isGone = false;
    const start = async () => {
      // Safari gives a frame an empty place of its own, and says so.
      const isHidden = parent !== window && (await document.hasStorageAccess?.().catch(() => true)) === false;
      const giver = isHidden ? null : await Giver.open();
      if (isGone) return;
      stop = isHidden ? answerHidden() : listen(giver, () => {
        setWords(giver ? "Your projects are in the editor. You can close this page." : "This browser has no projects here. You can close this page.");
        if (parent === window) setTimeout(() => window.close(), CLOSE_MS);
      });
      editor.postMessage({ alchemesh: "here" } satisfies Answer, EDITOR);
    };
    // Who cannot read them says nothing, so that the editor asks again another time.
    start().catch(() => setWords("This browser did not open your projects. Load this page again."));
    return () => {
      isGone = true;
      stop();
    };
  }, []);
  return <main className="handover">{words}</main>;
}

function answerHidden(): () => void {
  const hear = ({ origin, source }: MessageEvent) => origin === EDITOR && (source as Window).postMessage({ alchemesh: "hidden" } satisfies Answer, EDITOR);
  addEventListener("message", hear);
  return () => removeEventListener("message", hear);
}
