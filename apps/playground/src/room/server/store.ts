/** Where rooms are kept, and how servers that share a room hear each other. */
import { LIMITS } from "../protocol.ts";

export interface Listener {
  heard: (message: Uint8Array) => void;
  /** The store was out of reach for a while, so messages may be missing. */
  missed: () => void;
}

export interface RoomStore {
  /** Keeps a new room, or replaces what is kept of it. */
  create(room: string, state: Uint8Array): Promise<void>;
  /** Every change of the room in order, or `null` when there is no such room. It counts as using the room. */
  load(room: string): Promise<Uint8Array[] | null>;
  /** Returns false when the room does not exist any more. */
  append(room: string, change: Uint8Array): Promise<boolean>;
  /** Returns the function that stops it. */
  listen(room: string, listener: Listener): Promise<() => Promise<void>>;
  /** Tells every listener of the room, the sender too, and returns how many there are. */
  tell(room: string, message: Uint8Array): Promise<number>;
  /** Adds one to a counter that starts again after some seconds. */
  count(name: string, seconds: number): Promise<number>;
}

const LIFE_MS = LIMITS.daysUnused * 86_400_000;

/** For one server that runs alone. Rooms last as long as it does. */
export class MemoryStore implements RoomStore {
  #rooms = new Map<string, { changes: Uint8Array[]; until: number }>();
  #listeners = new Map<string, Set<Listener>>();
  #counters = new Map<string, { value: number; until: number }>();
  #now: () => number;

  constructor(now = Date.now) {
    this.#now = now;
  }

  async create(room: string, state: Uint8Array): Promise<void> {
    for (const [name, { until }] of this.#rooms) if (until <= this.#now()) this.#rooms.delete(name);
    this.#rooms.set(room, { changes: [state], until: this.#now() + LIFE_MS });
  }

  async load(room: string): Promise<Uint8Array[] | null> {
    const kept = this.#kept(room);
    if (!kept) return null;
    kept.until = this.#now() + LIFE_MS;
    return [...kept.changes];
  }

  async append(room: string, change: Uint8Array): Promise<boolean> {
    const kept = this.#kept(room);
    kept?.changes.push(change);
    return kept !== null;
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

  async count(name: string, seconds: number): Promise<number> {
    for (const [other, { until }] of this.#counters) if (until <= this.#now()) this.#counters.delete(other);
    const counter = this.#counters.get(name) ?? { value: 0, until: this.#now() + seconds * 1000 };
    this.#counters.set(name, counter);
    return ++counter.value;
  }

  #kept(room: string) {
    const kept = this.#rooms.get(room);
    return kept && kept.until > this.#now() ? kept : null;
  }
}
