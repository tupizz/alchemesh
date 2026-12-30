import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type CommandId, COMMANDS } from "./commands.ts";
import { Keys } from "./Keys.tsx";
import { type Box, place } from "./place.ts";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

/** How long the pointer rests before a tip opens. A tip after another one opens at once. */
const PAUSE_MS = 500;
const WARM_MS = 300;
const LONG_TOUCH_MS = 500;
/** A finger that moves more than this scrolls. */
const TOUCH_PX = 10;
/** What has a tip: an action of the table, anything with `data-tip`, and an operation in the script or in the panel. */
const ANCHORS = "[data-command], [data-tip], [data-operation], .code-call";
/** Tab writes in it, so whoever came with Tab reads how to go on. A pointer needs no such words. */
const SCRIPT = ".cm-content";
const CONTROLS = "button, a[href], input, select, [role=button]";

interface Touch {
  x: number;
  y: number;
  /** It lasted long enough to be a question. */
  held: boolean;
}

interface Tip {
  name: string;
  keys?: string;
  about?: string;
  /** Why it cannot be done now. The key would do nothing either. */
  blocked?: string | null;
  /** It is about the language, and is read aloud. */
  isOperation: boolean;
  anchor: Box;
  others: Box[];
  panel?: Box;
  isWarm: boolean;
}

/** One layer for the tips of the whole page. It follows the pointer, the focus and long touches. */
export function Tips({ studio, state }: { studio: Studio; state: State }) {
  const layer = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const now = useRef(state);
  now.current = state;

  useEffect(() => {
    let timer = 0;
    let anchor: Element | null = null;
    /** What the pointer went to. A page that changes under a pointer at rest asks for no tip. */
    let pointed: Element | null = null;
    let closed = Number.NEGATIVE_INFINITY;
    let isOpen = false;
    let touched: Touch | null = null;
    /** The last key went from one control to another, and did not close something. */
    let walks = false;

    const open = (element: Element) => {
      const next = element.isConnected ? read(element, studio, now.current) : null;
      if (!next) return;
      setTip({ ...next, isWarm: isOpen || performance.now() - closed < WARM_MS });
      isOpen = true;
    };
    const close = () => {
      clearTimeout(timer);
      anchor = null;
      studio.explain(false);
      if (!isOpen) return;
      isOpen = false;
      closed = performance.now();
      setTip(null);
    };

    const listeners: [string, (event: never) => void][] = [
      [
        "pointermove",
        ({ target, pointerType, buttons }: PointerEvent) => {
          if (pointerType === "touch" || buttons) return;
          const next = (target as Element).closest(ANCHORS);
          if (next === pointed) return;
          pointed = next;
          const isWarm = isOpen || performance.now() - closed < WARM_MS;
          close();
          anchor = next;
          if (next) timer = window.setTimeout(open, isWarm ? 0 : PAUSE_MS, next);
        },
      ],
      [
        "pointerdown",
        ({ pointerType, target, clientX, clientY }: PointerEvent) => {
          close();
          walks = false;
          touched = null;
          const next = pointerType === "touch" ? (target as Element).closest(ANCHORS) : null;
          if (!next) return;
          const touch: Touch = { x: clientX, y: clientY, held: false };
          touched = touch;
          timer = window.setTimeout(() => {
            open(next);
            touch.held = isOpen;
          }, LONG_TOUCH_MS);
        },
      ],
      ["pointermove", ({ clientX, clientY }: PointerEvent) => touched && !touched.held && Math.hypot(clientX - touched.x, clientY - touched.y) > TOUCH_PX && close()],
      ["pointerup", () => touched && close()],
      ["pointercancel", () => touched && close()],
      [
        // The finger wanted to read, and not to press.
        "click",
        (event: MouseEvent) => {
          if (touched?.held) {
            event.preventDefault();
            event.stopPropagation();
          }
          touched = null;
        },
      ],
      ["contextmenu", (event: Event) => touched && event.preventDefault()],
      [
        "keydown",
        (event: KeyboardEvent) => {
          // Where the tip names Escape, the first press already does what it says.
          if (event.key === "Escape" && (isOpen || now.current.explained) && !anchor?.matches(`[data-keys=Escape], ${SCRIPT}`)) {
            event.preventDefault();
            event.stopPropagation();
          }
          walks = event.key === "Tab" || event.key.startsWith("Arrow");
          close();
        },
      ],
      [
        "focusin",
        ({ target }: FocusEvent) => {
          const next = target as Element;
          if (walks && next.matches(`${ANCHORS}, ${SCRIPT}`) && next.matches(":focus-visible")) {
            anchor = next;
            open(next);
          }
        },
      ],
      ["focusout", close],
      ["scroll", close],
      ["blur", close],
    ];
    for (const [name, listener] of listeners) addEventListener(name, listener as EventListener, true);
    // The page takes away what a tip is about, when a part goes or a panel closes.
    const gone = setInterval(() => isOpen && anchor && !anchor.isConnected && close(), 200);
    return () => {
      clearTimeout(timer);
      clearInterval(gone);
      for (const [name, listener] of listeners) removeEventListener(name, listener as EventListener, true);
    };
  }, [studio]);

  const { explained, operation } = state;
  const asked: Tip | null = explained && operation ? { ...about(studio, operation)!, anchor: explained, others: [under(explained)], isWarm: true } : null;
  const shown = asked ?? tip;
  useLayoutEffect(() => {
    const { current } = layer;
    if (!current) return;
    if (!shown) return current.hidePopover();
    current.showPopover();
    const { left, top, side } = place(shown.anchor, { width: current.offsetWidth, height: current.offsetHeight }, { width: innerWidth, height: innerHeight }, shown.others, shown.panel);
    current.style.left = `${left}px`;
    current.style.top = `${top}px`;
    current.dataset.side = side;
  }, [shown]);

  return (
    <div ref={layer} className="tip" role="tooltip" popover="manual" data-warm={shown?.isWarm} data-operation-tip={shown?.isOperation || undefined}>
      {!shown?.isOperation && shown && <Words {...shown} />}
      <div aria-live="polite">{shown?.isOperation && <Words {...shown} />}</div>
    </div>
  );
}

const Words = ({ name, keys, about, blocked }: Tip) => (
  <>
    <p>
      <b>{name}</b>
      {blocked ? <span>{blocked}</span> : keys && <Keys keys={keys} />}
    </p>
    {!blocked && about && <p>{about}</p>}
  </>
);

type Meaning = Pick<Tip, "name" | "keys" | "about" | "blocked" | "isOperation">;

function about(studio: Studio, name: string): Meaning | null {
  const operation = studio.operations.get(name);
  return operation ? { name: operation.usage || name, about: operation.about, isOperation: true } : null;
}

function meaning(element: Element, studio: Studio, state: State): Meaning | null {
  const operation = element.getAttribute("data-operation") ?? (element.classList.contains("code-call") ? element.textContent : null);
  if (operation) return about(studio, operation);
  const id = element.getAttribute("data-command") as CommandId | null;
  const label = element.getAttribute("aria-label") ?? "";
  if (element.matches(SCRIPT)) return { name: label, about: element.getAttribute("aria-description")!, isOperation: false };
  if (!id) return { name: label, keys: element.getAttribute("data-keys") ?? undefined, about: element.getAttribute("aria-description") ?? undefined, isOperation: false };
  const command = COMMANDS[id];
  return { name: command.name, keys: command.keys, about: command.about, blocked: command.blocked?.(state), isOperation: false };
}

function read(element: Element, studio: Studio, state: State): Omit<Tip, "isWarm"> | null {
  const what = meaning(element, studio, state);
  if (!what) return null;
  // The script can fill the page, and the person looks at its line.
  const anchor = boxOf(element.matches(SCRIPT) ? element.querySelector(".cm-activeLine, .cm-line")! : element);
  if (what.isOperation) return { ...what, anchor, others: [under(anchor)] };
  // The name is on the button, so only what it does not say is left. A finger has no keys.
  const isSaid = !what.keys || matchMedia("(hover: none)").matches;
  if ((element as HTMLElement).innerText?.trim() && isSaid && !what.blocked && !element.matches(SCRIPT)) return null;
  const others = [...document.querySelectorAll(CONTROLS)].filter((other) => !element.contains(other) && !other.contains(element) && other.checkVisibility({ visibilityProperty: true })).map(contentOf);
  const panel = element.closest(".compass, .area:not(.viewport)");
  return { ...what, anchor, others, panel: panel ? boxOf(panel) : undefined };
}

function boxOf(element: Element): Box {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
}

/** What people see of a control. A row of a list is much wider than its name. */
function contentOf(element: Element): Box {
  const range = document.createRange();
  range.selectNodeContents(element);
  const { left, top, width, height } = range.getBoundingClientRect();
  return width && height ? { left, top, width, height } : boxOf(element);
}

/** The next line of the text, which people read on to. */
const under = ({ left, top, width, height }: Box): Box => ({ left, top: top + height, width, height });
