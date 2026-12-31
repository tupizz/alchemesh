/**
 * What one internet address may use of this server and of the store behind it. All of it is in the memory of
 * the server, so whoever is refused costs the store nothing. Other servers count for themselves.
 */
import { untilNextDay } from "./next-day.ts";
import { visitor } from "./visitor.ts";

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;

/**
 * An address can be a school. 30 people whose connections end every five minutes need 360 in an hour, and
 * they come back more often when they look at another tab.
 */
const CONNECTIONS = [
  { seconds: MINUTE, most: 120 },
  { seconds: HOUR, most: 1500 },
];
/**
 * Commands and bytes of Redis. People in one scene share what it costs: about 1,200 commands in an hour in which
 * somebody always writes, or 5,600 when two servers have the scene. A phone that is alone in its scene and
 * comes back every ten seconds takes 12,000. The plan has 500,000 commands and 10 GB in a month.
 */
const STORE = [
  { seconds: HOUR, commands: 15_000, bytes: 150_000_000 },
  { seconds: DAY, commands: 30_000, bytes: 400_000_000 },
];
/**
 * Bytes that stay in the store, for new scenes and changes in a day. All scenes together have 200 MB. A class
 * of 30 adds about 1.4 MB, with three scenes and 1,000 changes each.
 */
const CONTENT = 20_000_000;

/** Visits in a day, and as many of each thing that happens in them. 30 people can come five times. */
const VISITS = 150;

/** Counters for about 16,000 addresses, which take some 16 MB. */
const MOST = 100_000;

/** Counts for some seconds, from the first time on. When there are too many counters, the oldest tenth goes. */
export class Counters {
  readonly #all = new Map<string, { value: number; until: number }>();
  #tidied = 0;

  add(name: string, seconds: number, by = 1): number {
    const now = Date.now();
    if (Math.abs(now - this.#tidied) > MINUTE * 1000) {
      this.#tidied = now;
      for (const [other, { until }] of this.#all) if (until <= now) this.#all.delete(other);
    }
    const old = this.#all.get(name);
    if (old && old.until > now) return (old.value += by);
    // Out first, so that it goes to the end of the line.
    this.#all.delete(name);
    if (this.#all.size >= MOST) for (const other of [...this.#all.keys()].slice(0, MOST / 10)) this.#all.delete(other);
    this.#all.set(name, { value: by, until: now + seconds * 1000 });
    return by;
  }

  get size(): number {
    return this.#all.size;
  }

  get(name: string): number {
    const counter = this.#all.get(name);
    return counter && counter.until > Date.now() ? counter.value : 0;
  }
}

/** Next.js loads each route by itself, and all of them count together. */
const shared = globalThis as { alchemeshCounters?: Counters };
export const here = (shared.alchemeshCounters ??= new Counters());

export class Allowance {
  readonly #who: string;
  readonly #here: Counters;

  constructor(who: string, counters: Counters) {
    this.#who = who;
    this.#here = counters;
  }

  /** Counts a connection. False when there were too many. */
  connects(): boolean {
    return CONNECTIONS.map(({ seconds, most }) => this.#here.add(`${this.#who} connections ${seconds}`, seconds) <= most).every(Boolean);
  }

  /** Counts something that happened in a visit. False when there was too much of it today. */
  visits(name: string): boolean {
    return this.#here.add(`${this.#who} visits ${name}`, DAY) <= VISITS;
  }

  /** Counts what the store did for this address. False when nothing is left. */
  pay(commands: number, bytes = 0): boolean {
    for (const { seconds } of STORE) {
      this.#here.add(`${this.#who} commands ${seconds}`, seconds, commands);
      this.#here.add(`${this.#who} bytes ${seconds}`, seconds, bytes);
    }
    return !this.isUsedUp;
  }

  /** Counts what the store keeps for this address. */
  keep(bytes: number): void {
    this.#here.add(`${this.#who} content`, untilNextDay() / 1000, bytes);
  }

  /** The store has as much from this address as it takes in a day. */
  get isFull(): boolean {
    return this.#here.get(`${this.#who} content`) >= CONTENT;
  }

  get isUsedUp(): boolean {
    return this.isFull || STORE.some(({ seconds, commands, bytes }) => this.#here.get(`${this.#who} commands ${seconds}`) >= commands || this.#here.get(`${this.#who} bytes ${seconds}`) >= bytes);
  }

  /** The store said no to this for the next seconds, and nobody has to ask it again. */
  refuse(what: string, seconds: number): void {
    this.#here.add(`${this.#who} no ${what}`, seconds);
  }

  isRefused(what: string): boolean {
    return this.#here.get(`${this.#who} no ${what}`) > 0;
  }
}

/** `null` when the server does not know the address: then everybody would be the same one. */
export const allowanceOf = (address: string | null, counters = here): Allowance | null => (address ? new Allowance(visitor(address, "", ""), counters) : null);
/** For everybody together. */
export const everyone = new Allowance("everyone", here);
