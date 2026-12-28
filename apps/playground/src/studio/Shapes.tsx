import { type KeyboardEvent, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { type Shape, SHAPES } from "../language/parts.ts";
import type { CommandId } from "./commands.ts";
import { File } from "./icons.tsx";
import { handsOf } from "./shapes-menu.ts";
import type { Studio } from "./studio.ts";

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
/** As many as the style sheet puts in a row. */
const COLUMNS = 4;

/** React only focuses what it adds. The browser focuses this one as the menu opens, before the next key. */
const first = (button: HTMLButtonElement | null) => button?.setAttribute("autofocus", "");

const TILES: { adds: CommandId; name: string }[] = [...(Object.keys(SHAPES) as Shape[]).map((shape) => ({ adds: `add-${shape}` as const, name: shape })), { adds: "add-file", name: "file" }];

/** Everything that a click puts in the scene. It opens beside the button that asked for it. */
export function Shapes({ studio }: { studio: Studio | null }) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!studio) return;
    return handsOf(menu.current!, (tile) => {
      // Closed first, because the browser then gives the focus back to what had it, such as the script. The next key is for the new part.
      menu.current!.hidePopover();
      document.querySelector<HTMLElement>(".viewport")?.focus({ focusVisible: false } as FocusOptions);
      studio.perform(tile.dataset.adds as CommandId);
    });
  }, [studio]);
  const walk = (event: KeyboardEvent<HTMLElement>) => {
    const { key, currentTarget, ctrlKey, metaKey, altKey } = event;
    if (ctrlKey || metaKey || altKey || event.nativeEvent.isComposing) return;
    const all = [...currentTarget.querySelectorAll("button")];
    const step = STEP[key];
    if (step) all[all.indexOf(document.activeElement as HTMLButtonElement) + (key === "ArrowUp" || key === "ArrowDown" ? step * COLUMNS : step)]?.focus();
    else if (/^[1-9]$/.test(key)) all[Number(key) - 1]?.click();
    // Whoever knows the word writes it.
    else if (/^\p{L}$/u.test(key)) {
      currentTarget.hidePopover();
      // At once, because the next letter would go to what had the focus before.
      flushSync(() => studio?.search(`Add ${key}`));
    } else return;
    event.preventDefault();
  };
  return (
    <div ref={menu} id="shapes" popover="auto" role="group" aria-label="Add a shape" onKeyDown={walk}>
      {TILES.map(({ adds, name }, i) => (
        <button key={name} ref={i === 0 ? first : undefined} type="button" data-adds={adds} aria-keyshortcuts={String(i + 1)}>
          {name === "file" ? <File /> : <img src={`/shapes/${name}.webp`} alt="" width={64} height={64} loading="lazy" decoding="async" />}
          <span>{name}</span>
          <kbd aria-hidden="true">{i + 1}</kbd>
        </button>
      ))}
    </div>
  );
}
