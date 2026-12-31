/** Where rooms are kept, and how servers that share a room hear each other. */
import { LIMITS } from "../protocol.ts";

export interface Listener {
  heard: (message: Uint8Array) => void;
  /** The store was out of reach for a while, so messages may be missing. */
  missed: () => void;
}

/** Bytes that all rooms together may take. */
export interface Space {
  /** Under this every room lasts the same. Over it, one that nobody changed makes way after a day. */
  roomy: number;
  /** Over this nobody makes another room, and the ones that are there go on. */
  toMake: number;
  /** Over this no room grows. */
  toWrite: number;
}

/** The store is at most 256 MB, and the free trial counts in it too. */
export const SPACE: Space = { roomy: 100_000_000, toMake: 160_000_000, toWrite: 200_000_000 };

/** How long a room lasts from now, when all rooms together take `used` bytes. */
export const daysOf = (isChanged: boolean, used: number, { roomy }: Space): number => (isChanged || used < roomy ? LIMITS.daysUnused : LIMITS.daysUnchanged);

/** `missing` means that there is no such room, and `full` that the space for rooms is used up. */
export type Kept = "kept" | "missing" | "full";

/**
 * What only gives someone an answer fails after a few seconds. `append`, `delete` and `tell` take as
 * long as the store is silent, and fail when it refuses them or stays out of reach.
 */
export interface RoomStore {
  /** Keeps a new room. Returns false when there is no space for it. */
  create(room: string, state: Uint8Array): Promise<boolean>;
  /** Every change of the room in order, or `null` when there is no such room. It counts as using the room, which never makes it last less. */
  load(room: string): Promise<Uint8Array[] | null>;
  append(room: string, change: Uint8Array): Promise<Kept>;
  delete(room: string): Promise<void>;
  /** Returns the function that stops it. */
  listen(room: string, listener: Listener): Promise<() => Promise<void>>;
  /** Tells every listener of the room, the sender too, and returns how many there are. */
  tell(room: string, message: Uint8Array): Promise<number>;
  /** Adds to a counter that starts again after some seconds, and returns it. */
  count(name: string, seconds: number, by?: number): Promise<number>;
  /** The same for several numbers under one name, in one step. Every environment that shares the store shares them. */
  add(name: string, seconds: number, by: Record<string, number>): Promise<Record<string, number>>;
  /** Takes a place for some seconds, or keeps the one that `name` has. When it gets none, nothing changes. */
  lease(wanted: Lease): Promise<Leased>;
  release(name: string, owner: string): Promise<void>;
  /** Leaves a word for some seconds, for whoever does not listen now. */
  note(name: string, word: string, seconds: number): Promise<void>;
  /** The word, or `null` when nobody left one. */
  noted(name: string): Promise<string | null>;
}

export interface Lease {
  name: string;
  /** Who has it. No spaces. */
  owner: string;
  seconds: number;
  /** Places for all together, and for each owner. */
  most: number;
  each: number;
  /** The name that gives its place to this one. */
  before?: string;
  /** Only for a name that has a place already, or gets it from `before`. */
  isHeld?: boolean;
}

/** `full` means that all places are taken, and `enough` that this owner has as many as one can. `none` answers `isHeld`, and `again` says that it had this very place. */
export type Leased = "kept" | "again" | "full" | "enough" | "none";

const DAY_MS = 86_400_000;

interface Room {
  changes: Uint8Array[];
  isChanged: boolean;
  until: number;
}

/** For one server that runs alone. Rooms last as long as it does. */
export class MemoryStore implements RoomStore {
  #rooms = new Map<string, Room>();
  #listeners = new Map<string, Set<Listener>>();
  #counters = new Map<string, { value: number; until: number }>();
  #places = new Map<string, { owner: string; until: number }>();
  #notes = new Map<string, { word: string; until: number }>();
  #now: () => number;
  #space: Space;

  constructor({ now = () => Date.now(), space = SPACE } = {}) {
    this.#now = now;
    this.#space = space;
  }

  async create(room: string, state: Uint8Array): Promise<boolean> {
    if (this.#used + state.length > this.#space.toMake) return false;
    const made = { changes: [state], isChanged: false, until: 0 };
    this.#renew(made);
    this.#rooms.set(room, made);
    return true;
  }

  async load(room: string): Promise<Uint8Array[] | null> {
    const kept = this.#kept(room);
    if (!kept) return null;
    this.#renew(kept);
    return [...kept.changes];
  }

  async append(room: string, change: Uint8Array): Promise<Kept> {
    const kept = this.#kept(room);
    if (!kept) return "missing";
    if (this.#used + change.length > this.#space.toWrite) return "full";
    kept.changes.push(change);
    kept.isChanged = true;
    this.#renew(kept);
    return "kept";
  }

  async delete(room: string): Promise<void> {
    this.#rooms.delete(room);
  }

  async listen(room: string, listener: Listener): Promise<() => Promise<void>> {
    const listeners = this.#listeners.get(room) ?? new Set();
    this.#listeners.set(room, listeners.add(listener));
    return async () => {
      listeners.delete(listener);
      if (!listeners.size) this.#listeners.delete(room);
    };
  }

  async tell(room: string, message: Uint8Array): Promise<number> {
    const listeners = [...(this.#listeners.get(room) ?? [])];
    for (const { heard } of listeners) queueMicrotask(() => heard(message));
    return listeners.length;
  }

  async count(name: string, seconds: number, by = 1): Promise<number> {
    for (const [other, { until }] of this.#counters) if (until <= this.#now()) this.#counters.delete(other);
    const counter = this.#counters.get(name) ?? { value: 0, until: this.#now() + seconds * 1000 };
    this.#counters.set(name, counter);
    return (counter.value += by);
  }

  async add(name: string, seconds: number, by: Record<string, number>): Promise<Record<string, number>> {
    return Object.fromEntries(await Promise.all(Object.entries(by).map(async ([field, value]) => [field, await this.count(`${name} ${field}`, seconds, value)])));
  }

  async lease({ name, owner, seconds, most, each, before, isHeld }: Lease): Promise<Leased> {
    for (const [other, { until }] of this.#places) if (until <= this.#now()) this.#places.delete(other);
    const others = [...this.#places].filter(([other]) => other !== name && other !== before);
    if (!before && this.#places.get(name)?.owner === owner) {
      this.#places.set(name, { owner, until: this.#now() + seconds * 1000 });
      return "again";
    }
    if (isHeld && others.length === this.#places.size) return "none";
    if (others.length >= most) return "full";
    if (others.filter(([, place]) => place.owner === owner).length >= each) return "enough";
    if (before) this.#places.delete(before);
    this.#places.set(name, { owner, until: this.#now() + seconds * 1000 });
    return "kept";
  }

  async release(name: string, owner: string): Promise<void> {
    if (this.#places.get(name)?.owner === owner) this.#places.delete(name);
  }

  async note(name: string, word: string, seconds: number): Promise<void> {
    this.#notes.set(name, { word, until: this.#now() + seconds * 1000 });
  }

  async noted(name: string): Promise<string | null> {
    for (const [other, { until }] of this.#notes) if (until <= this.#now()) this.#notes.delete(other);
    return this.#notes.get(name)?.word ?? null;
  }

  #kept(room: string): Room | null {
    const kept = this.#rooms.get(room);
    return kept && kept.until > this.#now() ? kept : null;
  }

  #renew(room: Room): void {
    room.until = Math.max(room.until, this.#now() + daysOf(room.isChanged, this.#used, this.#space) * DAY_MS);
  }

  /** The bytes of every room, without the ones whose time is over. */
  get #used(): number {
    let bytes = 0;
    for (const [name, { changes, until }] of this.#rooms) {
      if (until <= this.#now()) this.#rooms.delete(name);
      else for (const change of changes) bytes += change.length;
    }
    return bytes;
  }
}
