/**
 * Adds up what the pairings, or the shared scenes, use in a day, so that they never take what the rest of the site
 * needs or cost more than a day may, and that one address never takes what the others need. Each server
 * counts its own and writes the sums now and then. What it did not write yet is all that the count can miss: less
 * than `WRITE_AT` for each server, also for one that ends without a word, and what is still open.
 */
import { report } from "./room/server/report.ts";
import type { Lease, Listener, RoomStore } from "./room/server/store.ts";

/** Commands of Redis, bytes in and out of it, and seconds that connections and calls were open. */
export interface Use {
  commands: number;
  bytes: number;
  seconds: number;
}
/** What is counted under one name. Only what is in `share` counts, and all lines have the same. */
export interface Plan {
  name: string;
  /** What all together use before no `new` one starts, and before `all` of them stop. */
  perDay: (day: string) => Record<"new" | "all", Partial<Use>>;
  /** What one address uses of that before only its own stop. */
  share: Partial<Use>;
  /** New ones start also when the store does not take the numbers. */
  startsUncounted?: boolean;
}

const WRITE_AT: Use = { commands: 100, bytes: 4_000_000, seconds: 1_800 };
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
const NOTHING: Use = { commands: 0, bytes: 0, seconds: 0 };
const KINDS = Object.keys(NOTHING) as (keyof Use)[];
const each = (of: (kind: keyof Use) => number) => Object.fromEntries(KINDS.map((kind) => [kind, of(kind)])) as unknown as Use;
const plus = (a: Use, b: Partial<Use>): Use => each((kind) => a[kind] + (b[kind] ?? 0));
const reaches = (use: Use, line: Partial<Use>) => KINDS.some((kind) => use[kind] >= (line[kind] ?? Infinity));

/** `new`: no other pairing starts today. `share`: this address had its part of the day. `all`: nobody goes on. */
export type Stopped = "nothing" | "new" | "share" | "all";

export class Budget {
  readonly #store: RoomStore;
  readonly #plan: Plan;
  readonly #kinds: (keyof Use)[];
  /** For everybody, and for each address. */
  #unwritten = new Map<string, Use>();
  /** What all servers wrote today, as far as this one knows. */
  #known = { day: "", sums: new Map<string, Use>() };
  /** The last try to write it did not work. */
  #isBlind = false;
  #writing: Promise<void> | null = null;
  /** The day on which another server said that all is used up. */
  #over = "";
  readonly #open = new Set<{ who: string | null; end: (why: "share" | "all") => void }>();

  constructor(store: RoomStore, plan: Plan) {
    this.#store = store;
    this.#plan = plan;
    this.#kinds = KINDS.filter((kind) => kind in plan.share);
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

  /** Counts a connection or a call that opens now. Returns the way to say that it is over. */
  opens(who: string | null): () => void {
    const start = Date.now();
    return () => this.#spend(who, { seconds: Math.max(0, Math.ceil((Date.now() - start) / 1000)) });
  }

  /** What this server knows, without a question to the store. It remembers a stop until the day changes. */
  stopped(who: string | null): Stopped {
    if (this.#known.day !== today()) return "nothing";
    const all = this.#sum(ALL);
    const lines = this.#plan.perDay(this.#known.day);
    if (reaches(all, lines.all) || this.#over === this.#known.day) return "all";
    if (who && reaches(this.#sum(who), this.#plan.share)) return "share";
    return reaches(all, lines.new) || (this.#isBlind && !this.#plan.startsUncounted) ? "new" : "nothing";
  }

  /** The same with what the other servers wrote. Fails when the store cannot say it, and then nothing new starts. */
  async ask(who: string | null): Promise<Stopped> {
    if (this.stopped(who) === "nothing" || this.#isBlind) await this.#write(who);
    return this.stopped(who);
  }

  /** Another server said that all is used up. This one may know less, and believes it when the day is that far. */
  async hear(who: string | null): Promise<void> {
    if ((await this.ask(who)) !== "new" || this.#isBlind) return;
    this.#over = this.#known.day;
    this.#look();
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

  #spend(who: string | null, use: Partial<Use>): void {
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
    // What is nothing is not worth a command, unless this server wants the sum.
    const kindsOf = (one: string) => this.#kinds.filter((kind) => kind === "commands" || mine.get(one)![kind] || one === who || one === ALL);
    // To write costs something too. Each address pays for its own numbers, and whoever made it necessary for the rest.
    const pay = (one: string, commands: number) => mine.set(one, plus(mine.get(one) ?? NOTHING, { commands }));
    const addresses = [...mine.keys()].filter((one) => one !== ALL);
    const counters = addresses.map((one) => kindsOf(one).length);
    addresses.forEach((one, i) => pay(one, counters[i]));
    if (who) pay(who, this.#kinds.length + 3);
    pay(ALL, counters.reduce((sum, one) => sum + one, this.#kinds.length + 3));
    this.#unwritten = new Map();
    const add = (to: Map<string, Use>) => mine.forEach((use, one) => to.set(one, plus(to.get(one) ?? NOTHING, use)));
    // Until the answer is here this server knows at least its own.
    const before = this.#known;
    if (before.day === day) add((this.#known = { day, sums: new Map(before.sums) }).sums);
    try {
      const said = await this.#store.add(`${day}:${this.#plan.name}`, TWO_DAYS, Object.fromEntries([...mine].flatMap(([one, use]) => kindsOf(one).map((kind) => [`${one} ${kind}`, use[kind]]))));
      if (this.#known.day !== day) this.#known = { day, sums: new Map() };
      for (const one of mine.keys()) {
        const known = this.#known.sums.get(one);
        this.#known.sums.set(one, each((kind) => said[`${one} ${kind}`] ?? known?.[kind] ?? 0));
      }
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

/** The one budget of each store. */
export function budgetsFor(plan: Plan): (store: RoomStore) => Budget {
  const budgets = new WeakMap<RoomStore, Budget>();
  return (store) => {
    const budget = budgets.get(store) ?? new Budget(store, plan);
    budgets.set(store, budget);
    return budget;
  };
}
