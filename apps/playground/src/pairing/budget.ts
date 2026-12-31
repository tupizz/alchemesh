/**
 * Adds up the Redis commands of the pairings, so that they never take what the rest of the site needs.
 * Each server counts its own and writes the sum now and then. What it did not write yet is all that the
 * count can miss: fewer than `WRITE_AT` for each server, also for one that ends without a word.
 */
import { report } from "../room/server/report.ts";
import type { Lease, Listener, RoomStore } from "../room/server/store.ts";
import { COMMANDS_PER_DAY } from "./limits.ts";

const WRITE_AT = 100;
const TWO_DAYS = 2 * 86_400;
/**
 * What Upstash bills: a transaction is its commands and two more, a script is one and each call inside it
 * another, and the rest is one.
 */
const COUNT = 4;
const LEASE = 6;

type Used = Pick<RoomStore, "count" | "lease" | "release" | "listen" | "tell">;

const today = () => new Date().toISOString().slice(0, 10);

/** `new`: no other pairing starts today. `all`: none goes on either. */
export type Stopped = "nothing" | "new" | "all";

export class Budget {
  readonly #store: RoomStore;
  #unwritten = 0;
  /** What all servers wrote today, as far as this one knows. */
  #known = { day: "", sum: 0 };
  /** The last try to write it did not work. */
  #isBlind = false;
  #writing: Promise<void> | null = null;
  readonly #open = new Set<() => void>();

  constructor(store: RoomStore) {
    this.#store = store;
  }

  /** The store, for everything that a pairing does with it. */
  readonly store: Used = {
    count: (...args) => this.#spend(COUNT, () => this.#store.count(...args)),
    lease: (wanted: Lease) => this.#spend(LEASE, () => this.#store.lease(wanted)),
    release: (...args) => this.#spend(1, () => this.#store.release(...args)),
    tell: (...args) => this.#spend(1, () => this.#store.tell(...args)),
    listen: async (room: string, listener: Listener) => {
      const stop = await this.#spend(1, () => this.#store.listen(room, listener));
      return () => this.#spend(1, stop);
    },
  };

  /** What this server knows, without a question to the store. It remembers a stop until the day changes. */
  get stopped(): Stopped {
    if (this.#known.day !== today()) return "nothing";
    const sum = this.#known.sum + this.#unwritten;
    return sum >= COMMANDS_PER_DAY.all ? "all" : sum >= COMMANDS_PER_DAY.new || this.#isBlind ? "new" : "nothing";
  }

  /** The same with what the other servers wrote. Fails when the store cannot say it, and then nothing new starts. */
  async ask(): Promise<Stopped> {
    if (this.stopped === "nothing" || this.#isBlind) await this.#write();
    return this.stopped;
  }

  /** What a server that is new today has to know before it does anything. */
  async begin(): Promise<Stopped> {
    return this.#known.day === today() ? this.stopped : this.ask();
  }

  /** Calls `end` when nothing may go on. Returns the way to forget it. */
  whenAllStop(end: () => void): () => void {
    this.#open.add(end);
    return () => void this.#open.delete(end);
  }

  #spend<T>(commands: number, work: () => Promise<T>): Promise<T> {
    this.#unwritten += commands;
    if (this.#unwritten >= WRITE_AT) void this.#write().catch(report);
    this.#look();
    return work();
  }

  #look(): void {
    if (this.stopped === "all") for (const end of [...this.#open]) end();
  }

  #write(): Promise<void> {
    // Two that want it at once share the answer.
    return (this.#writing ??= this.#writeNow().finally(() => (this.#writing = null)));
  }

  async #writeNow(): Promise<void> {
    const day = today();
    const mine = this.#unwritten + COUNT;
    this.#unwritten = 0;
    // Until the answer is here this server knows at least its own.
    if (this.#known.day === day) this.#known.sum += mine;
    try {
      const sum = await this.#store.count(`${day}:pairing-commands`, TWO_DAYS, mine);
      if (this.#known.day !== day || sum > this.#known.sum) this.#known = { day, sum };
      this.#isBlind = false;
    } catch (error) {
      if (this.#known.day === day) this.#known.sum -= mine;
      this.#unwritten += mine;
      this.#isBlind = true;
      throw error;
    } finally {
      this.#look();
    }
  }
}

const budgets = new WeakMap<RoomStore, Budget>();

export function budgetOf(store: RoomStore): Budget {
  const budget = budgets.get(store) ?? new Budget(store);
  budgets.set(store, budget);
  return budget;
}
