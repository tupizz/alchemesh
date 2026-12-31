import { type Payer, Room } from "./room.ts";
import type { RoomStore } from "./store.ts";

/** The rooms that are open on this server. */
export class Hub {
  readonly store: RoomStore;
  #server = crypto.randomUUID();
  #open = new Map<string, { room: Promise<Room | null>; holders: number; visits: number }>();

  constructor(store: RoomStore) {
    this.store = store;
  }

  /** `null` when there is no such room. Whoever gets one calls `release` once, when they are done with it. */
  async open(name: string, payer: Payer): Promise<Room | null> {
    const open = this.#open.get(name) ?? { room: Room.open(name, this.store, this.#server, payer), holders: 0, visits: 0 };
    this.#open.set(name, open);
    open.holders++;
    open.visits++;
    try {
      const room = await open.room;
      if (!room) this.#open.delete(name);
      return room;
    } catch (error) {
      this.#open.delete(name);
      throw error;
    }
  }

  /** Resolves when what people wrote is safe. Whoever comes before that gets the same room, with all of it. */
  async release(room: Room): Promise<void> {
    const open = this.#open.get(room.name);
    if (!open || --open.holders) return;
    const { visits } = open;
    const isSafe = await room.saveLast();
    // Someone came meanwhile, and the last one of them closes it.
    if (open.visits !== visits) return;
    this.#open.delete(room.name);
    if (!isSafe) console.error("rooms: the last changes of a room were lost, because the store did not take them");
    await room.close();
  }
}
