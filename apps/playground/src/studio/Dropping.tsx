import { useEffect, useState } from "react";
import { ON, type Studio } from "./studio.ts";

/** There a picture goes with the message, and says what to make. Everywhere else it becomes a part of the scene. */
const isOverMessage = ({ target }: DragEvent) => target instanceof Element && target.closest(".composer") !== null;

/** Takes the files that a person drops anywhere on the page. Without this, the browser would leave the page to show them. */
export function Dropping({ studio }: { studio: Studio }) {
  const [words, setWords] = useState("");
  useEffect(() => {
    // A drop belongs to this project. Keep each group together (a glTF may have files beside it).
    const pending: File[][] = [];
    const waiting = () => !studio.state.ready && !studio.state.room && !studio.state.opening && !studio.state.busy;
    for (const { files, message } of window.takeFirstDrops?.() ?? []) {
      if (studio.state.room || studio.state.opening) break;
      if (message) void studio.attach(files);
      else pending.push(files);
    }
    const open = () => {
      if (!pending.length || !studio.state.ready || studio.takesNoFiles || studio.state.room) return;
      for (const files of pending.splice(0)) void studio.take(files, null);
    };
    const unsubscribe = studio.subscribe(open);
    open();
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      const isAimed = isOverMessage(event);
      studio.aim(isAimed);
      if (isAimed) {
        event.dataTransfer.dropEffect = "copy";
        studio.viewer?.mark(null);
        return setWords("");
      }
      const why = waiting() ? null : studio.takesNoFiles;
      event.dataTransfer.dropEffect = why ? "none" : "copy";
      const items = [...event.dataTransfer.items];
      const isImage = items.length > 0 && items.every(({ type }) => type === "image/png" || type === "image/jpeg");
      setWords(why ?? (isImage ? studio.offer(event.clientX, event.clientY) : "Drop to add"));
    };
    const left = (event: DragEvent) => {
      if (event.relatedTarget) return;
      studio.aim(false);
      setWords("");
      studio.viewer?.mark(null);
    };
    const drop = (event: DragEvent) => {
      studio.aim(false);
      setWords("");
      studio.viewer?.mark(null);
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (isOverMessage(event)) void studio.attach(files);
      else if (waiting()) pending.push(files);
      else if (!studio.takesNoFiles) void studio.take(files, studio.spotAt(event.clientX, event.clientY));
    };
    // Before the script, which would write a dropped text file in the middle of a line.
    const options = { capture: true };
    addEventListener("dragover", over, options);
    addEventListener("dragleave", left, options);
    addEventListener("drop", drop, options);
    return () => {
      unsubscribe();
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
