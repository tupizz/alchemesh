/**
 * Keeps this page in a room. The connection ends every few minutes, because the server limits how
 * long one lasts, and it also dies without a word. Neither may show: it comes back by itself, and
 * both sides then exchange what the other one missed.
 */
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, mergeUpdates } from "yjs";
import type { Key } from "../key.ts";
import { untilNextDay } from "../../next-day.ts";
import { Closed, DAY, type Join, Kind, LEFT, pack, unpack, unpackKept } from "../protocol.ts";
import { type Presence, toPresence } from "../person.ts";
import { missingFrom, scriptOf } from "../script.ts";

export interface Person extends Presence {
  id: number;
}

export interface RoomEvents {
  /** The script is here. It comes once. */
  joined: () => void;
  /** The script goes on in another `doc`, which may miss something that this page wrote. */
  renewed: () => void;
  /** Someone moved, came or went. */
  people: () => void;
  /** The connection is down, or back. */
  live: (isLive: boolean) => void;
  /** The server wants fewer connections from here, or from everybody on this day. The page goes on and tries again later. */
  busy: (isDay: boolean) => void;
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
/** After the end of a day all pages come back, and not all in the same second. */
const SPREAD_MS = 120_000;
/** A clock that is ahead believes for this long that the new day has begun. */
const AHEAD_MS = 600_000;
const REST_MS = 300;

const SERVER = Symbol("server");

export class RoomConnection {
  #doc!: Doc;
  #presence!: Awareness;
  readonly #canEdit: boolean;
  #join: Join;
  /** Somebody else came in with the number of this page while it was away. */
  #isTaken = false;
  readonly #events: RoomEvents;
  /** Whether the page has work that needs the room, even when nobody looks at it. */
  readonly #isBusy: () => boolean;
  #socket: WebSocket | null = null;
  #isLive = false;
  #hasJoined = false;
  #isOver = false;
  #changes: Uint8Array[] = [];
  #retry = FIRST_RETRY_MS;
  /** Nobody gets in before this time. */
  #notBefore = 0;
  #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** What the store has for sure. */
  #stored: Uint8Array | null = null;
  #restTimer: ReturnType<typeof setTimeout> | null = null;
  /** What this browser kept of the last time, for the room to have again. */
  #before: Uint8Array | null;
  #hasWritten = false;

  constructor(key: Key, me: Presence, events: RoomEvents, isBusy: () => boolean, before: Uint8Array | null) {
    this.#canEdit = key.access === "edit";
    this.#events = events;
    this.#isBusy = isBusy;
    this.#before = this.#canEdit ? before : null;
    const doc = new Doc();
    this.#join = { ...key, person: doc.clientID, secret: crypto.randomUUID(), keeps: true };
    this.#use(doc, me);
    document.addEventListener("visibilitychange", this.#looked);
    addEventListener("online", this.#open);
    addEventListener("pagehide", this.#hide);
    addEventListener("pageshow", this.#open);
    this.#open();
  }

  get doc(): Doc {
    return this.#doc;
  }

  #use(doc: Doc, me: Presence): void {
    this.#doc = doc;
    this.#presence = new Awareness(doc);
    this.#presence.setLocalState(me);
    doc.on("update", (change: Uint8Array, from: unknown) => {
      if (from !== SERVER) this.#hasWritten = true;
      // Also without a connection.
      if (this.#stored) this.#restTimer ??= setTimeout(() => this.sayRest(), REST_MS);
      if (from === SERVER || !this.#isLive) return;
      this.#changes.push(change);
      this.#later("change", CHANGE_MS, () => this.#sendChanges());
    });
    this.#presence.on("change", (_: unknown, from: unknown) => from !== "local" && this.#events.people());
    // Also when nothing changed: that is how the others know that this page is still there.
    this.#presence.on("update", (_: unknown, from: unknown) => {
      if (from === "local") this.#later("presence", PRESENCE_MS, () => this.#sendPresence());
    });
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

  /** Comes back as somebody new, with a copy of what is in these states. The number of before may stand for letters of somebody else. */
  renew(states: Uint8Array[] = [encodeStateAsUpdate(this.doc)]): void {
    const { me } = this;
    const old = this.doc;
    const doc = new Doc();
    for (const state of states) applyUpdate(doc, state);
    this.#disconnect(LEFT);
    this.#join = { ...this.#join, person: doc.clientID };
    this.#use(doc, { ...me, holds: me.holds === null ? null : 0 });
    old.destroy();
    this.#events.renewed();
    this.#drop();
  }

  /** What this page writes does not reach the room any more. */
  fail(): void {
    if (this.#isOver) return;
    this.#changes = [];
    this.leave();
    this.#events.ended(Closed.Garbled);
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
    if (this.#socket || this.#isOver || Date.now() < this.#notBefore || (document.hidden && !this.#isBusy())) return;
    this.#cancel("retry");
    const socket = (this.#socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/rooms/live`));
    socket.binaryType = "arraybuffer";
    socket.onopen = () => socket.send(JSON.stringify({ ...this.#join, was: this.#hasJoined }));
    socket.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => this.#hear(new Uint8Array(data));
    socket.onclose = ({ code, reason }) => {
      const why = Object.values(Closed).find((closed) => closed === code);
      if (why === Closed.Busy) {
        this.#retry = BUSY_MS;
        const isDay = reason === DAY;
        const left = untilNextDay();
        if (isDay && left < 86_400_000 - AHEAD_MS) this.#wait(left + Math.random() * SPREAD_MS);
        else this.#drop();
        this.#events.busy(isDay);
      } else if (why === Closed.Garbled && this.#hasJoined && !this.#isLive && !this.#isTaken) {
        this.#isTaken = true;
        this.#retry = FIRST_RETRY_MS;
        this.renew();
      } else if (why === Closed.Full && this.#hasJoined) {
        // Somebody took the place in the meantime, and what is written here still belongs to the scene.
        this.#retry = LONGEST_RETRY_MS;
        this.#drop();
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

  /** Asks for nothing until then, whatever the person does. */
  #wait(ms: number): void {
    this.#disconnect();
    this.#notBefore = Date.now() + ms;
    // A timer can be a little early.
    this.#later("retry", ms + 1000, this.#open);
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
    if (kind === Kind.Change) {
      if (!this.#take(body)) return;
    } else if (kind === Kind.Presence) applyAwarenessUpdate(this.#presence, body, SERVER);
    else if (this.#canEdit) this.#send(Kind.Change, encodeStateAsUpdate(this.doc, body));
    if (this.#isLive) return;
    this.#isLive = true;
    this.#retry = FIRST_RETRY_MS;
    if (!this.#hasJoined) this.#arrive();
    this.#events.live(true);
    this.#presence.setLocalState(this.me);
    this.#ask();
  }

  #arrive(): void {
    this.#hasJoined = true;
    // The server asks next for what it does not have, and this is a part of it.
    if (this.#before) applyUpdate(this.doc, this.#before);
    this.#before = null;
    this.#events.joined();
  }

  /** Returns false when this connection ends with it. */
  #take(change: Uint8Array): boolean {
    try {
      const mine = this.#isLive ? null : this.#hasJoined ? encodeStateAsUpdate(this.doc) : this.#before;
      const isForked = mine !== null && !agree(change, mine);
      // What this browser has comes first, so that the editor gets it.
      if (isForked && !this.#hasJoined) this.#arrive();
      applyUpdate(this.doc, change, SERVER);
      // Somebody wrote under a number of this page, or of what it brings, while it was away.
      if (!isForked && !this.#isTaken && this.doc.clientID === this.#join.person) return true;
      // The room takes no letters under a taken number from this page, so the editor writes them again.
      const states = this.#isTaken ? [change] : mine ? [change, mine] : undefined;
      this.#isTaken = false;
      // The server is there.
      this.#retry = FIRST_RETRY_MS;
      this.renew(states);
    } catch (error) {
      console.error(error);
      this.fail();
    }
    return false;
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

/** Whether two states come to the same script, whichever comes first. They do not when one number stands for other letters in each. */
function agree(one: Uint8Array, other: Uint8Array): boolean {
  const [text, same] = [[one, other], [other, one]].map((states) => {
    const doc = new Doc();
    for (const state of states) applyUpdate(doc, state);
    const text = scriptOf(doc).toString();
    doc.destroy();
    return text;
  });
  return text === same;
}
