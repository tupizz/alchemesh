/** Which script took the page down, so that it does not do it again each time that somebody opens the page. */

const MARK = "alchemesh.calculates.";
/** What takes a page down fills its memory first, and that takes longer than this. A small scene leaves no mark at all. */
const MARK_AFTER_MS = 1000;

/**
 * The mark of this page while it works on a script. A page that closes or reloads takes its mark along, and one that
 * the browser ends cannot. The lock with the same name says whether the page of a mark is still there.
 */
export class Calculation {
  readonly #name = MARK + crypto.randomUUID();
  #script: string | null = null;
  #timer = 0;
  /** Lets go of the lock. `null` while there is no mark. */
  #release: (() => void) | null = null;

  constructor() {
    addEventListener("pagehide", this.#leave);
    document.addEventListener("visibilitychange", this.#look);
  }

  begins(script: string): void {
    this.#script = script;
    if (this.#release) return this.#write();
    clearTimeout(this.#timer);
    this.#timer = window.setTimeout(() => this.#mark(), MARK_AFTER_MS);
  }

  /** There is a scene or an error. */
  ends(): void {
    this.#script = null;
    this.#clear();
  }

  dispose(): void {
    this.ends();
    removeEventListener("pagehide", this.#leave);
    document.removeEventListener("visibilitychange", this.#look);
  }

  #mark(): void {
    // The browser ends a page that nobody sees for many reasons.
    if (document.hidden || this.#script === null || this.#release) return;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    this.#release = release;
    // The lock comes first, so that no other page finds a mark without one.
    if (navigator.locks) void navigator.locks.request(this.#name, () => (this.#release === release && this.#write(), held));
    else this.#write();
  }

  #write(): void {
    try {
      if (this.#script !== null) localStorage.setItem(this.#name, this.#script);
    } catch {
      // Without storage each visit is the first one.
    }
  }

  #clear(): void {
    clearTimeout(this.#timer);
    if (!this.#release) return;
    try {
      localStorage.removeItem(this.#name);
    } catch {}
    this.#release();
    this.#release = null;
  }

  #leave = () => this.#clear();
  #look = () => (document.hidden ? this.#clear() : this.#mark());
}

const marks = (): [string, string][] => {
  try {
    return Object.entries({ ...localStorage }).filter(([name]) => name.startsWith(MARK));
  } catch {
    return [];
  }
};

/** The marks for this script of pages that are gone. */
async function fallenOn(script: string): Promise<string[]> {
  const same = marks().filter(([, text]) => text === script);
  if (!same.length) return [];
  const { held = [] } = (await navigator.locks?.query().catch(() => null)) ?? {};
  return same.map(([name]) => name).filter((name) => held.every((lock) => lock.name !== name));
}

export const hasFallen = async (script: string): Promise<boolean> => (await fallenOn(script)).length > 0;

/** It worked after all, so nothing has to wait any more. */
export async function forgive(script: string): Promise<void> {
  for (const name of await fallenOn(script)) localStorage.removeItem(name);
}
