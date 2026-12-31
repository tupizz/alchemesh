/**
 * Adds up what the pairings use of Redis, so that they never take what the rest of the site needs, and that
 * one address never takes what the others need. Each server counts its own and writes the sums now and then.
 * What it did not write yet is all that the count can miss: less than `WRITE_AT` for each server, also for
 * one that ends without a word.
 */
import { report } from "../room/server/report.ts";
import type { Lease, Listener, RoomStore } from "../room/server/store.ts";
import { PER_DAY, SHARE, type Use } from "./limits.ts";

const WRITE_AT: Use = { commands: 100, bytes: 4_000_000 };
const TWO_DAYS = 2 * 86_400;
/**
 * What Upstash bills: a transaction is its commands and two more, a script is one and each call inside it
 * another, and the rest is one.
 */
const COUNT = 4;
const LEASE = 7;
const LEASE_AGAIN = 3;

const today = () => new Date().toISOString().slice(0, 10);
const ALL = "all";
const NOTHING: Use = { commands: 0, bytes: 0 };
const plus = (a: Use, b: Use): Use => ({ commands: a.commands + b.commands, bytes: a.bytes + b.bytes });
const reaches = (use: Use, line: Use) => use.commands >= line.commands || use.bytes >= line.bytes;

/** `new`: no other pairing starts today. `share`: this address had its part of the day. `all`: nobody goes on. */
export type Stopped = "nothing" | "new" | "share" | "all";

export class Budget {
  readonly #store: RoomStore;
  /** For everybody, and for each address. */
  #unwritten = new Map<string, Use>();
  /** What all servers wrote today, as far as this one knows. */
  #known = { day: "", sums: new Map<string, Use>() };
  /** The last try to write it did not work. */
  #isBlind = false;
  #writing: Promise<void> | null = null;
  readonly #open = new Set<{ who: string | null; end: (why: "share" | "all") => void }>();

  constructor(store: RoomStore) {
    this.#store = store;
  }

  /** The store, for everything that a pairing does with it. `who` pays, unless nobody knows the address. */
  for(who: string | null): Pick<RoomStore, "count" | "lease" | "release" | "listen" | "tell" | "note" | "noted"> {
    const spend = (commands: number, bytes = 0) => this.#spend(who, { commands, bytes });
    return {
      count: (...args) => (spend(COUNT), this.#store.count(...args)),
      lease: async (wanted: Lease) => {
        const leased = await this.#store.lease(wanted).catch((error) => (spend(LEASE), Promise.reject(error)));
        spend(leased === "again" ? LEASE_AGAIN : LEASE);
        return leased;
      },
      release: (...args) => (spend(1), this.#store.release(...args)),
      note: (...args) => (spend(1), this.#store.note(...args)),
      noted: (...args) => (spend(1), this.#store.noted(...args)),
      // Into the store, and out of it again.
      tell: (room, message) => (spend(1, 2 * message.length), this.#store.tell(room, message)),
      listen: async (room: string, listener: Listener) => {
        spend(1);
        const stop = await this.#store.listen(room, listener);
        return () => (spend(1), stop());
      },
    };
  }

  /** What this server knows, without a question to the store. It remembers a stop until the day changes. */
  stopped(who: string | null): Stopped {
    if (this.#known.day !== today()) return "nothing";
    const all = this.#sum(ALL);
    if (reaches(all, PER_DAY.all)) return "all";
    if (who && reaches(this.#sum(who), SHARE)) return "share";
    return reaches(all, PER_DAY.new) || this.#isBlind ? "new" : "nothing";
  }

  /** The same with what the other servers wrote. Fails when the store cannot say it, and then nothing new starts. */
  async ask(who: string | null): Promise<Stopped> {
    if (this.stopped(who) === "nothing" || this.#isBlind) await this.#write(who);
    return this.stopped(who);
  }

  /** What a server that is new today has to know before it does anything. */
  async begin(who: string | null): Promise<Stopped> {
    return this.#known.day === today() ? this.stopped(who) : this.ask(who);
  }

  /** Calls `end` when this address may not go on. Returns the way to forget it. */
  whenStopped(who: string | null, end: (why: "share" | "all") => void): () => void {
    const one = { who, end };
    this.#open.add(one);
    return () => void this.#open.delete(one);
  }

  #sum(who: string): Use {
    return plus(this.#known.sums.get(who) ?? NOTHING, this.#unwritten.get(who) ?? NOTHING);
  }

  #spend(who: string | null, use: Use): void {
    for (const one of who ? [ALL, who] : [ALL]) this.#unwritten.set(one, plus(this.#unwritten.get(one) ?? NOTHING, use));
    if (reaches(this.#unwritten.get(ALL)!, WRITE_AT)) void this.#write(who).catch(report);
    this.#look();
  }

  #look(): void {
    for (const { who, end } of [...this.#open]) {
      const why = this.stopped(who);
      if (why === "all" || why === "share") end(why);
    }
  }

  /** Two that want it at once share the answer, unless one of them asks for an address that is not in it. */
  async #write(who: string | null): Promise<void> {
    while (this.#writing) {
      const isEnough = !who || this.#unwritten.has(who);
      await this.#writing;
      if (isEnough) return;
    }
    await (this.#writing = this.#writeNow(who).finally(() => (this.#writing = null)));
  }

  async #writeNow(who: string | null): Promise<void> {
    const day = today();
    const mine = new Map(this.#unwritten);
    if (who && !mine.has(who)) mine.set(who, NOTHING);
    // To write costs something too. Each address pays for its own numbers, and whoever made it necessary for the rest.
    const pay = (one: string, commands: number) => mine.set(one, plus(mine.get(one) ?? NOTHING, { commands, bytes: 0 }));
    const addresses = [...mine.keys()].filter((one) => one !== ALL);
    for (const one of addresses) pay(one, 2);
    if (who) pay(who, 5);
    pay(ALL, 2 * addresses.length + 5);
    this.#unwritten = new Map();
    const add = (to: Map<string, Use>) => mine.forEach((use, one) => to.set(one, plus(to.get(one) ?? NOTHING, use)));
    // Until the answer is here this server knows at least its own.
    const before = this.#known;
    if (before.day === day) add((this.#known = { day, sums: new Map(before.sums) }).sums);
    try {
      const said = await this.#store.add(`${day}:pairings`, TWO_DAYS, Object.fromEntries([...mine].flatMap(([one, { commands, bytes }]) => [[`${one} commands`, commands], [`${one} bytes`, bytes]])));
      if (this.#known.day !== day) this.#known = { day, sums: new Map() };
      for (const one of mine.keys()) this.#known.sums.set(one, { commands: said[`${one} commands`], bytes: said[`${one} bytes`] });
      this.#isBlind = false;
    } catch (error) {
      if (this.#known.day === day) this.#known = before;
      add(this.#unwritten);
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
