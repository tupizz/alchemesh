/** How the pictures of the shapes open without a click: from a pointer at rest, a finger or a key. The browser does the rest. */

/** Shorter than the wait of a tip, and longer than a pointer needs to go over the button. */
const REST_MS = 180;
/** A pointer that left the button and the pictures can still come back. */
const AWAY_MS = 350;

const opener = (target: EventTarget | null) => (target as Element | null)?.closest?.<HTMLElement>("[popovertarget=shapes]:not([popovertargetaction])") ?? null;

/** Opens the pictures for the keyboard. Returns false when their button is not there. */
export function openShapes(): boolean {
  const button = document.querySelector<HTMLElement>(".viewport > .add[popovertarget]");
  button?.click();
  return button !== null;
}

/** Gives the menu its other ways to open. `choose` gets the picture that was clicked, or that a finger was lifted from. Returns what ends it. */
export function handsOf(menu: HTMLElement, choose: (tile: HTMLElement) => void): () => void {
  /** What opened it before anybody clicked. Such a menu does not take the focus, and the first click keeps it. */
  let opened: { by: "rest" | "finger"; button: HTMLElement } | null = null;
  let isOwnClick = false;
  let resting: HTMLElement | null = null;
  let rest = 0;
  let away = 0;
  let finger: number | null = null;
  let under: HTMLElement | null = null;

  const isOpen = () => menu.matches(":popover-open");
  const open = (button: HTMLElement, by: "rest" | "finger") => {
    if (isOpen()) return;
    const first = menu.querySelector("[autofocus]");
    first?.removeAttribute("autofocus");
    menu.removeAttribute("data-numbers");
    opened = { by, button };
    // Its own click, so that the browser knows which button the menu stands beside.
    isOwnClick = true;
    button.click();
    isOwnClick = false;
    first?.setAttribute("autofocus", "");
  };
  const mark = (tile: HTMLElement | null) => {
    if (tile === under) return;
    under?.removeAttribute("data-under");
    under = tile;
    under?.setAttribute("data-under", "");
  };

  /** Inside the box around both, a way from the button to any picture leads over nothing else. */
  const isBetween = (x: number, y: number, button: HTMLElement) => {
    const [a, b] = [button.getBoundingClientRect(), menu.getBoundingClientRect()];
    return x >= Math.min(a.left, b.left) && x <= Math.max(a.right, b.right) && y >= Math.min(a.top, b.top) && y <= Math.max(a.bottom, b.bottom);
  };

  const moved = ({ target, pointerType, pointerId, buttons, clientX, clientY }: PointerEvent) => {
    if (pointerId === finger) return mark(document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("#shapes button") ?? null);
    if (pointerType === "touch" || buttons) return;
    if (!isOpen()) {
      const button = opener(target);
      if (button === resting) return;
      resting = button;
      clearTimeout(rest);
      if (button) rest = window.setTimeout(() => button.isConnected && open(button, "rest"), REST_MS);
      return;
    }
    if (opened?.by !== "rest") return;
    if (isBetween(clientX, clientY, opened.button)) {
      clearTimeout(away);
      away = 0;
    } else away ||= window.setTimeout(() => {
      if (opened?.by !== "rest") return;
      // The pointer is somewhere else, so the next time over the button is a new one.
      resting = null;
      menu.hidePopover();
    }, AWAY_MS);
  };
  const pressed = ({ target, pointerType, pointerId, isPrimary }: PointerEvent) => {
    clearTimeout(rest);
    const button = pointerType === "touch" && isPrimary && !isOpen() ? opener(target) : null;
    if (!button) return;
    finger = pointerId;
    open(button, "finger");
  };
  const lifted = ({ pointerId, type }: PointerEvent) => {
    if (pointerId !== finger) return;
    finger = null;
    const tile = under;
    mark(null);
    if (!tile || type === "pointercancel") return;
    choose(tile);
  };
  const clicked = (event: MouseEvent) => {
    if (isOwnClick || !opener(event.target)) return;
    clearTimeout(rest);
    if (opened && isOpen()) {
      // It is open already, and a click asks for that.
      event.preventDefault();
      opened = null;
      menu.querySelector<HTMLElement>("button")!.focus({ focusVisible: false } as FocusOptions);
    } else menu.toggleAttribute("data-numbers", event.detail === 0);
  };
  const toggled = ({ newState }: ToggleEvent) => {
    if (newState === "open") return;
    clearTimeout(away);
    away = 0;
    opened = null;
  };

  const control = new AbortController();
  const { signal } = control;
  const options = { signal, capture: true };
  document.addEventListener("pointermove", moved, options);
  document.addEventListener("pointerdown", pressed, options);
  document.addEventListener("pointerup", lifted, options);
  document.addEventListener("pointercancel", lifted, options);
  document.addEventListener("click", clicked, options);
  menu.addEventListener("click", ({ target }) => {
    const tile = (target as Element).closest<HTMLElement>("button");
    if (tile) choose(tile);
  }, { signal });
  menu.addEventListener("toggle", toggled as EventListener, { signal });
  return () => {
    clearTimeout(rest);
    clearTimeout(away);
    control.abort();
  };
}
