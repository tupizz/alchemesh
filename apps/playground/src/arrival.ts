/** Files that the network can lose. */

/** How long to wait before each new try. */
export const WAITS_MS = [500, 2000, 6000];

/** A file with a signal can wait out a disconnection. Leaving the page or stopping a demo ends that wait. */
export async function persist<T>(get: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (const wait of WAITS_MS) {
    try {
      return await get();
    } catch {
      signal?.throwIfAborted();
      await new Promise((resolve) => setTimeout(resolve, wait));
      signal?.throwIfAborted();
      if (signal && !navigator.onLine) {
        const back = new Promise<void>((resolve) => addEventListener("online", () => resolve(), { once: true, signal }));
        await unlessStopped(back, signal);
      }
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

const DRAFT = "alchemesh.draft";

/** The message that was not sent when the person loaded the page again. It comes back once. */
export function takeDraft(): string {
  try {
    const draft = sessionStorage.getItem(DRAFT);
    sessionStorage.removeItem(DRAFT);
    return draft ?? "";
  } catch {
    return "";
  }
}

/**
 * The first files are in the page itself, and the browser asks for each of them once. This goes into
 * the page as text and runs before them, so it uses nothing from outside, not even the styles. Later
 * files are asked for again by who needs them.
 */
export const FIRST_FILES = `(${askAgain})(${JSON.stringify(WAITS_MS)},${JSON.stringify(DRAFT)})`;

function askAgain(waits: number[], draft: string): void {
  const tries: Record<string, number> = {};
  let isOver = false;
  addEventListener("online", () => {
    // A failed FontFace stays failed, even after another load(). Recreate just its rule.
    // WebKit calls a file that was lost on its way through a preload "unloaded", and not "error".
    const failed = [...document.fonts].filter((font) => font.status === "error" || (font.status === "unloaded" && !document.fonts.check(`1em ${font.family}`)));
    if (!failed.length) return;
    for (const sheet of document.styleSheets) {
      if (!sheet.href || new URL(sheet.href).origin !== location.origin) continue;
      const rules = sheet.cssRules;
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (!(rule instanceof CSSFontFaceRule) || !rule.style.getPropertyValue("src").includes("url(")) continue;
        const family = rule.style.fontFamily.replace(/["']/g, "");
        if (!failed.some((font) => font.family === family && font.unicodeRange === rule.style.getPropertyValue("unicode-range"))) continue;
        sheet.insertRule(rule.cssText, i);
        sheet.deleteRule(i + 1);
      }
    }
  });
  addEventListener("pagehide", () => {
    // An empty field takes nothing away: the page may not be awake yet, and still have the message of before.
    const text = document.querySelector("textarea")?.value;
    try {
      if (text) sessionStorage.setItem(draft, text);
    } catch {}
  });
  // The browser kept the whole page, with its message in the field.
  addEventListener("pageshow", ({ persisted }) => {
    if (persisted) sessionStorage.removeItem(draft);
  });
  addEventListener(
    "error",
    (event) => {
      const lost = event.target as Element;
      const isFirst = lost instanceof HTMLScriptElement ? lost.hasAttribute("async") : lost instanceof HTMLLinkElement && lost.rel === "stylesheet";
      if (!isFirst) return;
      // The loader of Next.js would take the tag away, try once and break the page.
      event.stopImmediatePropagation();
      const address = (lost.getAttribute("src") ?? lost.getAttribute("href"))!;
      const wait = waits[(tries[address] = (tries[address] ?? 0) + 1) - 1];
      if (wait) {
        const replace = () => {
          const next = document.createElement(lost.tagName);
          for (const { name, value } of lost.attributes) next.setAttribute(name, value);
          lost.replaceWith(next);
        };
        setTimeout(() => {
          if (navigator.onLine) replace();
          else addEventListener("online", replace, { once: true });
        }, wait);
      } else if (!isOver) {
        isOver = true;
        const words = document.createElement("p");
        words.setAttribute("role", "alert");
        words.style.cssText = "position:fixed;z-index:9;inset:30% 12px auto;width:fit-content;margin:0 auto;padding:7px 12px;border-radius:8px;background:#3a2523;color:#ffc4b8";
        words.innerHTML = 'Part of this page did not arrive. <a href="" style="color:inherit">Load it again</a>';
        document.body.append(words);
        // On the way down to the link, before React holds the click for a file that does not come.
        addEventListener("click", (event) => {
          if (!words.querySelector("a")!.contains(event.target as Node)) return;
          event.preventDefault();
          location.reload();
        }, true);
      }
    },
    true,
  );
}
