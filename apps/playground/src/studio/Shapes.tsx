import type { KeyboardEvent } from "react";
import { type Shape, SHAPES } from "../language/parts.ts";
import { File } from "./icons.tsx";
import type { Studio } from "./studio.ts";

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
/** As many as the style sheet puts in a row. */
const COLUMNS = 4;

/** React only focuses what it adds. The browser focuses this one as the menu opens, before the next key. */
const first = (button: HTMLButtonElement | null) => button?.setAttribute("autofocus", "");

/** Everything that a click puts in the scene. It opens beside the button that asked for it. */
export function Shapes({ studio }: { studio: Studio | null }) {
  const walk = (event: KeyboardEvent<HTMLElement>) => {
    const step = STEP[event.key];
    if (!step) return;
    event.preventDefault();
    const all = [...event.currentTarget.querySelectorAll("button")];
    const by = event.key === "ArrowUp" || event.key === "ArrowDown" ? step * COLUMNS : step;
    all[all.indexOf(document.activeElement as HTMLButtonElement) + by]?.focus();
  };
  return (
    <div id="shapes" popover="auto" role="group" aria-label="Add a shape" onKeyDown={walk}>
      {(Object.keys(SHAPES) as Shape[]).map((shape, i) => (
        <button key={shape} ref={i === 0 ? first : undefined} type="button" popoverTarget="shapes" popoverTargetAction="hide" onClick={() => studio?.perform(`add-${shape}`)}>
          <img src={`/shapes/${shape}.webp`} alt="" width={64} height={64} loading="lazy" decoding="async" />
          <span>{shape}</span>
        </button>
      ))}
      <button type="button" popoverTarget="shapes" popoverTargetAction="hide" onClick={() => studio?.perform("add-file")}>
        <File />
        <span>file</span>
      </button>
    </div>
  );
}
