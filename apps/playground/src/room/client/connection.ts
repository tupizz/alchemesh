/**
 * Keeps this page in a room. The connection ends every few minutes, because the server limits how
 * long one lasts, and it also dies without a word. Neither may show: it comes back by itself, and
 * both sides then exchange what the other one missed.
 */
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, mergeUpdates } from "yjs";
import type { Key } from "../key.ts";
import { Closed, type Join, Kind, LEFT, pack, unpack, unpackKept } from "../protocol.ts";
import { type Presence, toPresence } from "../person.ts";
import { missingFrom } from "../script.ts";

export interface Person extends Presence {
  id: number;
}

export interface RoomEvents {
  /** The script is here. It comes once. */
  joined: () => void;
  /** Someone moved, came or went. */
  people: () => void;
  /** The connection is down, or back. */
  live: (isLive: boolean) => void;
  /** The server wants fewer connections from here. The page goes on and tries again later. */
  busy: () => void;
  /** The store took the last change of the scene, or did not. */
  kept: (takesMore: boolean) => void;
  /** What the store does not have for sure, whoever wrote it. `isMine` says that this page wrote something in this room. */
  rest: (rest: Uint8Array | null, isMine: boolean) => void;
  /** The server does not want this page any more. */
  ended: (why: Closed) => void;
}

/** Together at most 27 messages a second, under the 30 that the server takes. */
const CHANGE_MS = 60;
const PRESENCE_MS = 100;
const ASK_MS = 8_000;
const ANSWER_MS = 4_000;
const OPEN_MS = 8_000;
const FIRST_RETRY_MS = 250;
const LONGEST_RETRY_MS = 10_000;
const HIDDEN_MS = 20_000;
const BUSY_MS = 60_000;
const REST_MS = 300;

const SERVER = Symbol("server");

export class RoomConnection {
  readonly doc = new Doc();
  readonly #presence = new Awareness(this.doc);
  readonly #canEdit: boolean;
  readonly #join: Join;
  readonly #events: RoomEvents;
  /** Whether the page has work that needs the room, even when nobody looks at it. */
  readonly #isBusy: () => boolean;
  #socket: WebSocket | null = null;
  #isLive = false;
  #hasJoined = false;
  #isOver = false;
  #changes: Uint8Array[] = [];
  #retry = FIRST_RETRY_MS;
  #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** What the store has for sure. */
  #stored: Uint8Array | null = null;
  #restTimer: ReturnType<typeof setTimeout> | null = null;
  /** What this browser kept of the last time, for the room to have again. */
  #before: Uint8Array | null;
  #hasWritten = false;

  constructor(key: Key, me: Presence, events: RoomEvents, isBusy: () => boolean, before: Uint8Array | null) {
    this.#canEdit = key.access === "edit";
    this.#join = { ...key, person: this.doc.clientID, secret: crypto.randomUUID(), keeps: true };
    this.#before = before;
    this.#events = events;
    this.#isBusy = isBusy;
    this.#presence.setLocalState(me);
    this.doc.on("update", (change: Uint8Array, from: unknown) => {
      if (from !== SERVER) this.#hasWritten = true;
      // Also without a connection.
      if (this.#stored) this.#restTimer ??= setTimeout(() => this.sayRest(), REST_MS);
      if (from === SERVER || !this.#isLive) return;
      this.#changes.push(change);
      this.#later("change", CHANGE_MS, () => this.#sendChanges());
    });
    this.#presence.on("change", (_: unknown, from: unknown) => from !== "local" && events.people());
    // Also when nothing changed: that is how the others know that this page is still there.
    this.#presence.on("update", (_: unknown, from: unknown) => {
      if (from === "local") this.#later("presence", PRESENCE_MS, () => this.#sendPresence());
    });
    document.addEventListener("visibilitychange", this.#looked);
    addEventListener("online", this.#open);
    addEventListener("pagehide", this.#hide);
    addEventListener("pageshow", this.#open);
    this.#open();
  }

  get me(): Presence {
    return this.#presence.getLocalState() as Presence;
  }

  get people(): Person[] {
    return [...this.#presence.getStates()].flatMap(([id, state]) => {
      const presence = id === this.doc.clientID ? null : toPresence(state);
      return presence ? [{ id, ...presence }] : [];
    });
  }

  show(change: Partial<Presence>): void {
    const { me } = this;
    if (Object.entries(change).some(([name, value]) => JSON.stringify(value) !== JSON.stringify(me[name as keyof Presence]))) this.#presence.setLocalState({ ...me, ...change });
  }

  /** The others hear of a full hand before the text from it, and of an empty one after that. */
  hold(holds: number | null): void {
    this.#sendChanges();
    this.show({ holds });
    this.#sendPresence();
  }

  /** Deletes the room for everyone. The server answers by ending the connection. */
  delete(): void {
    this.#send(Kind.Delete, new Uint8Array());
  }

  /** Says it now, for a page that goes away. */
  sayRest(): void {
    if (this.#restTimer) clearTimeout(this.#restTimer);
    this.#restTimer = null;
    if (this.#stored && !this.#isOver) this.#events.rest(missingFrom(this.#stored, this.doc), this.#hasWritten);
  }

  leave(): void {
    if (this.#isOver) return;
    this.#sendChanges();
    this.sayRest();
    this.#isOver = true;
    this.#disconnect(LEFT);
    document.removeEventListener("visibilitychange", this.#looked);
    removeEventListener("online", this.#open);
    removeEventListener("pagehide", this.#hide);
    removeEventListener("pageshow", this.#open);
    this.doc.destroy();
  }

  #open = (): void => {
    if (this.#socket || this.#isOver || (document.hidden && !this.#isBusy())) return;
    this.#cancel("retry");
    const socket = (this.#socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/rooms/live`));
    socket.binaryType = "arraybuffer";
    socket.onopen = () => socket.send(JSON.stringify(this.#join));
    socket.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => this.#hear(new Uint8Array(data));
    socket.onclose = ({ code }) => {
      const why = Object.values(Closed).find((closed) => closed === code);
      if (why === Closed.Busy) {
        this.#retry = BUSY_MS;
        this.#drop();
        this.#events.busy();
      } else if (why && why !== Closed.Lost) {
        this.leave();
        this.#events.ended(why);
      } else this.#drop();
    };
    this.#later("answer", OPEN_MS, () => this.#drop());
    // The page can be hidden already, and then nothing else starts its rest.
    if (document.hidden) this.#rest();
  };

  /** The connection is of no use any more. */
  #drop(): void {
    this.#disconnect();
    // Not all at the same moment, when a server ends many connections.
    this.#later("retry", this.#retry * (0.5 + Math.random() / 2), this.#open);
    this.#retry = Math.min(this.#retry * 2, LONGEST_RETRY_MS);
  }

  #disconnect(code?: number): void {
    for (const timer of this.#timers.keys()) this.#cancel(timer);
    const socket = this.#socket;
    this.#socket = null;
    this.#changes = [];
    if (socket) {
      // A dead connection takes long to say that it closed.
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.close(code);
    }
    if (this.#isLive) {
      this.#isLive = false;
      if (!this.#isOver) this.#events.live(false);
    }
  }

  #hear(message: Uint8Array): void {
    this.#cancel("answer");
    const { kind, body } = unpack(message);
    if (kind === Kind.Kept) {
      const { takesMore, state } = unpackKept(body);
      this.#stored = state.slice();
      this.sayRest();
      return this.#events.kept(takesMore);
    }
    if (kind === Kind.Change) applyUpdate(this.doc, body, SERVER);
    else if (kind === Kind.Presence) applyAwarenessUpdate(this.#presence, body, SERVER);
    else if (this.#canEdit) this.#send(Kind.Change, encodeStateAsUpdate(this.doc, body));
    if (this.#isLive) return;
    this.#isLive = true;
    this.#retry = FIRST_RETRY_MS;
    if (!this.#hasJoined) {
      this.#hasJoined = true;
      // The server asks next for what it does not have, and this is a part of it.
      if (this.#before && this.#canEdit) applyUpdate(this.doc, this.#before);
      this.#before = null;
      this.#events.joined();
    }
    this.#events.live(true);
    this.#presence.setLocalState(this.me);
    this.#ask();
  }

  /** Also finds out whether the server is still there. */
  #ask(): void {
    this.#later("ask", ASK_MS, () => {
      this.#send(Kind.Ask, encodeStateVector(this.doc));
      this.#later("answer", ANSWER_MS, () => this.#drop());
      this.#ask();
    });
  }

  #sendChanges(): void {
    if (this.#changes.length) this.#send(Kind.Change, mergeUpdates(this.#changes));
    this.#changes = [];
  }

  #sendPresence(): void {
    this.#send(Kind.Presence, encodeAwarenessUpdate(this.#presence, [this.doc.clientID]));
  }

  #send(kind: Kind, body: Uint8Array): void {
    if (this.#isLive && this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(pack(kind, body));
  }

  /** A page that nobody looks at does not hold a connection. */
  #looked = (): void => {
    if (document.hidden) this.#rest();
    else if (this.#socket) this.#cancel("rest");
    else this.#open();
  };

  #rest(): void {
    this.#later("rest", HIDDEN_MS, () => (this.#isBusy() ? this.#rest() : this.#hide()));
  }

  #hide = (): void => {
    this.#sendChanges();
    this.#disconnect(LEFT);
    // Nobody tells this page who left in the meantime.
    removeAwarenessStates(this.#presence, this.people.map(({ id }) => id), "rest");
  };

  /** Once in this time, however often it is asked for. */
  #later(name: string, ms: number, work: () => void): void {
    if (this.#timers.has(name)) return;
    this.#timers.set(
      name,
      setTimeout(() => {
        this.#timers.delete(name);
        work();
      }, ms),
    );
  }

  #cancel(name: string): void {
    clearTimeout(this.#timers.get(name));
    this.#timers.delete(name);
  }
}
