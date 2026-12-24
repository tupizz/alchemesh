import { Room } from "./room.ts";
import type { RoomStore } from "./store.ts";

/** The rooms that are open on this server. */
export class Hub {
  readonly store: RoomStore;
  #server = crypto.randomUUID();
  #open = new Map<string, { room: Promise<Room | null>; holders: number }>();
  #closing = new Map<string, Promise<void>>();

  constructor(store: RoomStore) {
    this.store = store;
  }

  /** `null` when there is no such room. Whoever gets one calls `release` once, when they are done with it. */
  async open(name: string): Promise<Room | null> {
    // The last changes of someone who just left must be there for whoever comes now.
    while (this.#closing.has(name)) await this.#closing.get(name);
    const open = this.#open.get(name) ?? { room: Room.open(name, this.store, this.#server), holders: 0 };
    this.#open.set(name, open);
    open.holders++;
    try {
      const room = await open.room;
      if (!room) this.#open.delete(name);
      return room;
    } catch (error) {
      this.#open.delete(name);
      throw error;
    }
  }

  async release(room: Room): Promise<void> {
    const open = this.#open.get(room.name);
    if (!open || --open.holders) return;
    this.#open.delete(room.name);
    const closing = room.close().finally(() => this.#closing.delete(room.name));
    this.#closing.set(room.name, closing);
    await closing;
  }
}
