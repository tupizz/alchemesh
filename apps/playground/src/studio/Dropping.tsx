import { useEffect, useState } from "react";
import { ON, type Studio } from "./studio.ts";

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
      const items = [...event.dataTransfer.items];
      const isImage = items.length > 0 && items.every(({ type }) => type === "image/png" || type === "image/jpeg");
      setWords(why ?? (isImage ? studio.offer(event.clientX, event.clientY) : "Drop to add"));
    };
    const left = (event: DragEvent) => {
      if (event.relatedTarget) return;
      setWords("");
      studio.viewer?.mark(null);
    };
    const drop = (event: DragEvent) => {
      setWords("");
      studio.viewer?.mark(null);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (!studio.takesNoFiles) void studio.take(files, studio.spotAt(event.clientX, event.clientY));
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
  // The part that gets it stays in sight.
  return words ? (
    <div className="dropping" data-on={words.startsWith(ON)}>
      <span>{words}</span>
    </div>
  ) : null;
}
