/** Files that the network can lose. */

/** How long to wait before each new try. */
export const WAITS_MS = [500, 2000, 6000];

/** Gets something, and asks again when it gets lost. */
export async function persist<T>(get: () => Promise<T>): Promise<T> {
  for (const wait of WAITS_MS) {
    try {
      return await get();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return get();
}

/** The result, or the reason of the stop when that comes first. */
export function unlessStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/**
 * The first files are in the page itself, and the browser asks for each of them once. This goes into
 * the page as text and runs before them. Later files are asked for again by who needs them.
 */
export const FIRST_FILES = `(${askAgain})(${JSON.stringify(WAITS_MS)})`;

function askAgain(waits: number[]): void {
  const tries: Record<string, number> = {};
  let isOver = false;
  addEventListener(
    "error",
    ({ target }) => {
      const lost = target as Element;
      const isFirst = lost instanceof HTMLScriptElement ? lost.hasAttribute("async") : lost instanceof HTMLLinkElement && lost.rel === "stylesheet";
      if (!isFirst) return;
      const address = (lost.getAttribute("src") ?? lost.getAttribute("href"))!;
      const wait = waits[(tries[address] = (tries[address] ?? 0) + 1) - 1];
      if (wait) {
        setTimeout(() => {
          const next = document.createElement(lost.tagName);
          for (const { name, value } of lost.attributes) next.setAttribute(name, value);
          lost.replaceWith(next);
        }, wait);
      } else if (!isOver) {
        isOver = true;
        const words = document.createElement("p");
        words.className = "unfinished";
        words.setAttribute("role", "alert");
        words.innerHTML = 'Part of this page did not arrive. <a href="">Load it again</a>';
        words.querySelector("a")!.onclick = () => (location.reload(), false);
        document.body.append(words);
      }
    },
    true,
  );
}
