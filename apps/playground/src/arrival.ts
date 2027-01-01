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

/** After the first few tries, leave more time between requests on a connection that only looks live. */
const RETRIES_MS = [...WAITS_MS, 12_000, 24_000, 60_000];
const NOTICE_MS = WAITS_MS.reduce((total, wait) => total + wait, 0);

/**
 * Tries again after a while, or as soon as the connection returns. A tab that nobody looks at waits
 * until somebody does, and changing tabs never asks sooner than the timer. With `isLast` there is no
 * timer: a server that keeps failing hears nothing more from a page that stays open. Also runs in the page head.
 */
export function tryLater(retry: () => void, wait: number, signal?: AbortSignal, isLast = false): void {
  if (signal?.aborted) return;
  const due = Date.now() + wait;
  const events = new AbortController();
  const stop = () => {
    clearTimeout(timer);
    events.abort();
    signal?.removeEventListener("abort", stop);
  };
  const ready = () => {
    if (!navigator.onLine || document.hidden) return;
    stop();
    retry();
  };
  const timer = isLast ? undefined : setTimeout(ready, wait);
  let isBack = false;
  addEventListener("online", () => {
    isBack = true;
    ready();
  }, { signal: events.signal });
  document.addEventListener("visibilitychange", () => {
    if (isBack || Date.now() >= due) ready();
  }, { signal: events.signal });
  signal?.addEventListener("abort", stop, { once: true });
}

/**
 * For a download that still matters after the first tries. A slow first answer alone is no loss.
 * With `missing` somebody waits for it: the wait goes on only without a network, and `missing` says so.
 * With a network the file is gone, as in an old tab after a new version, and the error comes out.
 */
export async function untilDelivered<T>(get: () => Promise<T>, signal: AbortSignal, missing?: () => void): Promise<T> {
  let notice: number | undefined;
  try {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        return await unlessStopped(get(), signal);
      } catch (error) {
        signal.throwIfAborted();
        if (missing) {
          if (navigator.onLine && attempt >= WAITS_MS.length) throw error;
          notice ??= window.setTimeout(() => navigator.onLine || missing(), NOTICE_MS);
          // The connection that returns gets all the tries again.
          if (!navigator.onLine) attempt = -1;
        }
        const wait = RETRIES_MS[attempt] ?? RETRIES_MS.at(-1)!;
        await unlessStopped(new Promise<void>((resolve) => tryLater(resolve, wait, signal, attempt >= RETRIES_MS.length)), signal);
      }
    }
  } finally {
    clearTimeout(notice);
  }
}

declare global {
  interface Window {
    takeFirstDrops?: () => { files: File[]; message: boolean }[];
  }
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
export const FIRST_FILES = `(${askAgain})(${JSON.stringify(RETRIES_MS)},${NOTICE_MS},${JSON.stringify(DRAFT)},${tryLater})`;

function askAgain(waits: number[], notice: number, draft: string, later: typeof tryLater): void {
  // Keep the File objects while only the frame of the editor is there. The editor takes over once.
  const first: { files: File[]; message: boolean }[] = [];
  const drops = new AbortController();
  const receive = (event: DragEvent) => {
    if (!(event.target instanceof Element) || !event.target.closest(".studio") || !event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (event.type === "drop") first.push({ files: [...event.dataTransfer.files], message: !!event.target.closest(".composer") });
  };
  addEventListener("dragover", receive, { signal: drops.signal });
  addEventListener("drop", receive, { signal: drops.signal });
  window.takeFirstDrops = () => {
    drops.abort();
    delete window.takeFirstDrops;
    return first;
  };

  const missing = new Map<string, { attempts: number; timer: number }>();
  let words: HTMLParagraphElement | null = null;
  const reload = (event: MouseEvent) => {
    // Before React holds the click for a file that does not come.
    if (!words?.querySelector("a")!.contains(event.target as Node)) return;
    event.preventDefault();
    location.reload();
  };
  const warn = () => {
    if (words) return;
    words = document.createElement("p");
    words.setAttribute("role", "alert");
    words.style.cssText = "position:fixed;z-index:9;inset:30% 12px auto;width:fit-content;margin:0 auto;padding:7px 12px;border-radius:8px;background:#3a2523;color:#ffc4b8";
    words.innerHTML = 'Part of this page did not arrive. <a href="" style="color:inherit">Load it again</a>';
    document.body.append(words);
    addEventListener("click", reload, true);
  };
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
      const file = missing.get(address) ?? { attempts: 0, timer: window.setTimeout(warn, notice) };
      missing.set(address, file);
      later(() => {
        const next = document.createElement(lost.tagName);
        for (const { name, value } of lost.attributes) next.setAttribute(name, value);
        next.addEventListener("load", () => {
          clearTimeout(file.timer);
          missing.delete(address);
          if (missing.size) return;
          words?.remove();
          words = null;
          removeEventListener("click", reload, true);
        }, { once: true });
        lost.replaceWith(next);
      }, waits[file.attempts] ?? waits.at(-1)!, undefined, file.attempts++ >= waits.length);
    },
    true,
  );
}
