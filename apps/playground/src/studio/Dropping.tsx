import { useEffect, useState } from "react";
import type { Studio } from "./studio.ts";

/** Takes the files that a person drops anywhere on the page. Without this, the browser would leave the page to show them. */
export function Dropping({ studio }: { studio: Studio }) {
  const [words, setWords] = useState("");
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      const why = studio.takesNoFiles;
      event.dataTransfer.dropEffect = why ? "none" : "copy";
      setWords(why ?? "Drop to add");
    };
    const left = (event: DragEvent) => {
      if (!event.relatedTarget) setWords("");
    };
    const drop = (event: DragEvent) => {
      setWords("");
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (!studio.takesNoFiles) void studio.take(files);
    };
    // Before the script, which would write a dropped text file in the middle of a line.
    const options = { capture: true };
    addEventListener("dragover", over, options);
    addEventListener("dragleave", left, options);
    addEventListener("drop", drop, options);
    return () => {
      removeEventListener("dragover", over, options);
      removeEventListener("dragleave", left, options);
      removeEventListener("drop", drop, options);
    };
  }, [studio]);
  return words ? <div className="dropping">{words}</div> : null;
}
