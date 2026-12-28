/** The side of the editor: brings what this browser keeps at the first address, once. The page opens without waiting for it. */
import { EDITOR, HANDOVER, HOME } from "../addresses.ts";
import { type NotKept, type Shelf, whyNotKept } from "../projects/shelf.ts";
import { type Answer, BRING, type Question } from "./words.ts";

export interface Taken {
  /** The browser does not let a frame read them, so the person has to open the first address. */
  isHidden: boolean;
  /** How many came. `null` until all of them are here. */
  count: number | null;
  /** They came before the first scene, so the page has opened with the last one. */
  isAhead: boolean;
  problem: NotKept | null;
}

/** The projects are here, or the person does not want them. */
const DONE = "alchemesh.brought";
/** On a bad network the first address may never answer. The next visit asks again. */
const WAIT_MS = 30_000;
/** Who comes to have the projects sees one of them first, unless they take longer than this. */
const AHEAD_MS = 3000;

const NOTHING: Taken = { isHidden: false, count: null, isAhead: false, problem: null };

class Taker {
  state = NOTHING;
  #hasStarted = false;
  readonly #listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  start(shelf: Shelf): void {
    if (this.#hasStarted || location.origin !== EDITOR) return;
    this.#hasStarted = true;
    const isAsked = location.hash === BRING;
    if (isAsked) history.replaceState(null, "", location.pathname);
    if (isAsked && opener) return void this.#talk(shelf, opener);
    if (isDone()) return;
    // A tab that the link in the list opens says "here" too.
    addEventListener("message", ({ origin, source, data }: MessageEvent<Answer>) => {
      if (origin === HOME && data?.alchemesh === "here") void this.#talk(shelf, source as Window);
    });
    const look = () => void alone(() => this.#look());
    if (document.readyState === "complete") look();
    else addEventListener("load", look, { once: true });
  }

  /**
   * The first address opened this page to give the projects. They come before the first scene, because a slow
   * computer that draws one hears nothing until it is done, and would then draw another one.
   */
  ahead(shelf: Shelf): Promise<void> {
    return (this.#ahead ??= this.#bringAhead(shelf));
  }

  #ahead: Promise<void> | null = null;

  async #bringAhead(shelf: Shelf): Promise<void> {
    if (location.origin !== EDITOR || location.hash !== BRING || !opener) return;
    const over = new Promise<void>((resolve) => (this.#ended = resolve));
    this.start(shelf);
    await Promise.race([over, after(AHEAD_MS)]);
    this.#set({ isAhead: this.state.count !== null });
  }

  /** The person does not want them. */
  putAway(): void {
    done();
    this.#set({ isHidden: false });
  }

  /** The page said what came. */
  told(): void {
    this.#set({ count: null, problem: null });
  }

  /** Opens the first address out of sight, until it has given everything. */
  async #look(): Promise<void> {
    if (isDone()) return;
    const frame = Object.assign(document.createElement("iframe"), { src: HOME + HANDOVER, hidden: true, title: "Projects" });
    const over = new Promise<void>((resolve) => {
      this.#ended = resolve;
      setTimeout(() => this.#isTalking || resolve(), WAIT_MS);
    });
    document.body.append(frame);
    await over;
    frame.remove();
  }

  #ended = () => {};
  #isTalking = false;

  async #talk(shelf: Shelf, from: Window): Promise<void> {
    if (this.#isTalking) return;
    this.#isTalking = true;
    let count = 0;
    try {
      // A project comes with its files. Without a place for them the first one would end this.
      await Promise.race([shelf.place.whole, after(WAIT_MS)]);
      let kept = null as Question["kept"];
      for (;;) {
        const answer: Answer = await ask(from, { alchemesh: "next", kept });
        if (answer.alchemesh === "hidden") {
          this.#set({ isHidden: true });
          return;
        }
        if (answer.alchemesh !== "project") break;
        const { id } = answer.project;
        // The first address could not write down that it is here.
        if (kept?.id === id && kept.stamp === answer.stamp) break;
        await shelf.adopt(answer);
        kept = { id, stamp: answer.stamp };
        count++;
      }
      done();
      this.#set({ isHidden: false, count });
    } catch (error) {
      this.#set({ count, problem: whyNotKept(error) });
    } finally {
      this.#isTalking = false;
      this.#ended();
    }
  }

  #set(change: Partial<Taken>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.#listeners) listener();
  }
}

export const taker = new Taker();

const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Only what the window that was asked says, from the first address. It may go away and say nothing: then this waits, and holds nobody up. */
const ask = (from: Window, question: Question): Promise<Answer> =>
  new Promise((resolve) => {
    const hear = ({ origin, source, data }: MessageEvent<Answer>) => {
      if (origin !== HOME || source !== from || !data?.alchemesh || data.alchemesh === "here") return;
      removeEventListener("message", hear);
      resolve(data);
    };
    addEventListener("message", hear);
    from.postMessage(question, HOME);
  });

/** One tab at a time. The others have what it brings. */
const alone = (work: () => Promise<void>): Promise<void> =>
  navigator.locks ? navigator.locks.request("alchemesh.handover", { ifAvailable: true }, (lock) => (lock ? work() : undefined)) : work();

function isDone(): boolean {
  try {
    return localStorage.getItem(DONE) !== null;
  } catch {
    return false;
  }
}

function done(): void {
  try {
    localStorage.setItem(DONE, "yes");
  } catch {}
}
