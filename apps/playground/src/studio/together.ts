/** Joins a room with the script and the 3D view of this page. It loads when someone opens or makes a room. */
import type { ChangeSet } from "@codemirror/state";
import type { Difference } from "../language/replace.ts";
import { Binding } from "../room/client/binding.ts";
import { RoomConnection } from "../room/client/connection.ts";
import { type Key, toHash, toView } from "../room/key.ts";
import { anyAnimal, COLORS, freeColor, LONGEST_NAME, type Presence } from "../room/person.ts";
import type { Closed } from "../room/protocol.ts";
import type { Viewer } from "../viewer/viewer.ts";
import type { ScriptDocument } from "./document.ts";

export interface Somebody {
  id: number;
  name: string;
  color: string;
}

export interface RoomState {
  canEdit: boolean;
  /** False while the connection comes back. */
  isLive: boolean;
  /** The connection does not come back before the next day. */
  isOffline: boolean;
  /** False while the server cannot save what people write. */
  isSaved: boolean;
  me: Omit<Somebody, "id">;
  /** Everyone else. */
  people: Somebody[];
  /** Whose camera this page follows. */
  following: number | null;
  /** `edit` is `null` for someone who can only look. */
  links: { edit: string | null; view: string };
}

export interface RoomHost {
  document: ScriptDocument;
  viewer: () => Viewer | null;
  isBusy: () => boolean;
  /** The script of the room is in the editor. */
  joined: () => void;
  /** Someone else changed the script. `at` is where their change ends. */
  received: (at: number) => void;
  changed: (room: RoomState) => void;
  ended: (why: Closed) => void;
  busy: (isDay: boolean) => void;
  /** What this browser has and the room may not have, from the last time. */
  rest: Uint8Array | null;
  /** What the room may lose when everybody goes now. `isMine` says that this page wrote something in it. */
  keeps: (rest: Uint8Array | null, isMine: boolean) => void;
  /** Whether the server can save the scene. */
  saved: (isSaved: boolean) => void;
}

const STORED = "alchemesh.me";
type Me = Pick<Presence, "name" | "color">;

/** The name that the person chose, or none. */
function chosenName(): string | null {
  try {
    return localStorage.getItem(STORED);
  } catch {
    return null;
  }
}

function anyone(taken: Iterable<number>): Me {
  const color = freeColor(taken);
  return { color, name: chosenName() ?? `${COLORS[color].name} ${anyAnimal()}` };
}

export class Together {
  readonly #host: RoomHost;
  readonly #connection: RoomConnection;
  #binding: Binding | null = null;
  #room: RoomState;
  /** Whoever makes the room gets its links when they are in. */
  #isShown: boolean;
  #cursors = "";
  /** A second time, a fresh copy of the room does not help. */
  #hasFailed = false;
  /** Whoever has a model building right now. */
  #builders = new Set<number>();

  /** `isMaker` says that this page just made the room with its own script. */
  static async enter(key: Key, host: RoomHost, isMaker: boolean): Promise<Together> {
    const link = (key: Key) => `${location.origin}${location.pathname}${toHash(key)}`;
    return new Together(key, { edit: key.access === "edit" ? link(key) : null, view: link(await toView(key)) }, host, isMaker);
  }

  private constructor(key: Key, links: RoomState["links"], host: RoomHost, isMaker: boolean) {
    this.#host = host;
    this.#isShown = !isMaker;
    const me = anyone([]);
    this.#room = { canEdit: key.access === "edit", isLive: false, isOffline: false, isSaved: true, me: toSomebody(me), people: [], following: null, links };
    this.#connection = new RoomConnection(
      key,
      { ...me, selected: null, cursor: null, pointer: null, pose: null, builds: false, holds: null },
      {
        joined: () => {
          this.#binding = new Binding(this.#connection.doc, host.document, host.received, isMaker);
          this.#isShown = true;
          host.joined();
        },
        // The editor has all of it, and what differs was written here.
        renewed: () => {
          if (!this.#binding) return;
          this.#binding.end();
          this.#binding = new Binding(this.#connection.doc, host.document, host.received, true);
        },
        people: () => this.#meet(),
        live: (isLive) => this.#set({ isLive, isOffline: false }),
        busy: (isDay) => {
          this.#set({ isOffline: isDay });
          host.busy(isDay);
        },
        rest: (rest, isMine) => host.keeps(rest, isMine),
        kept: (isSaved) => {
          if (isSaved !== this.#room.isSaved) this.#set({ isSaved });
          host.saved(isSaved);
        },
        ended: (why) => {
          this.#clear();
          host.ended(why);
        },
      },
      host.isBusy,
      host.rest,
    );
    this.#set({});
  }

  get following(): number | null {
    return this.#room.following;
  }

  get someoneBuilds(): boolean {
    return this.#builders.size > 0;
  }

  /** Tells the others about this person. */
  show(change: Partial<Pick<Presence, "selected" | "pointer" | "pose" | "builds">>): void {
    this.#connection.show(change);
  }

  wrote(changes: ChangeSet): void {
    try {
      this.#binding?.send(changes);
    } catch (error) {
      console.error(error);
      if (!this.#hasFailed) {
        this.#hasFailed = true;
        return this.#connection.renew();
      }
      this.#binding?.end();
      this.#binding = null;
      // The editor is still telling everyone about this change.
      queueMicrotask(() => this.#connection.fail());
    }
  }

  /** The person took something in the hand, or let go. */
  hold(isHeld: boolean): void {
    if (this.#binding) this.#connection.hold(isHeld ? this.#binding.next : null);
  }

  /** Whether anybody else has something in the hand. */
  get isHeld(): boolean {
    return this.#room.isLive && this.#connection.people.some(({ holds }) => holds !== null);
  }

  /** Who has something in the hand that this would change. Without a connection nobody holds anything here. */
  holder(places: () => Difference[]): Somebody | null {
    if (!this.isHeld) return null;
    const { people } = this.#connection;
    const id = this.#binding?.holder(places(), people);
    const person = people.find((one) => one.id === id);
    return person ? { id: person.id, ...toSomebody(person) } : null;
  }

  focused(range: { anchor: number; head: number } | null): void {
    if (this.#binding) this.#connection.show({ cursor: range && this.#binding.toCursor(range.anchor, range.head) });
  }

  /** An empty name goes back to one that the page chooses. */
  rename(text: string): void {
    const name = text.trim().slice(0, LONGEST_NAME);
    try {
      if (name) localStorage.setItem(STORED, name);
      else localStorage.removeItem(STORED);
    } catch {}
    const { color } = this.#connection.me;
    this.#appear({ color, name: name || `${COLORS[color].name} ${anyAnimal()}` });
  }

  /** Looks at the scene as this person does, until this one moves the camera. */
  follow(id: number | null): void {
    this.#set({ following: id });
    this.#meet();
  }

  /** The page goes away: what the room may not have goes to the project now. */
  sayRest(): void {
    this.#connection.sayRest();
  }

  delete(): void {
    this.#connection.delete();
  }

  leave(): void {
    this.#clear();
    this.#connection.leave();
  }

  #clear(): void {
    this.#binding?.end();
    this.#host.document.showCursors([]);
    this.#host.viewer()?.showOthers([]);
  }

  #appear(me: Me): void {
    this.#connection.show(me);
    this.#set({ me: toSomebody(me) });
  }

  #meet(): void {
    const { people, me } = this.#connection;
    const taken = people.filter(({ id }) => id < this.#connection.doc.clientID).map(({ color }) => color);
    // Two people with the same color: the one with the higher number takes another.
    if (taken.includes(me.color)) this.#appear(anyone(people.map(({ color }) => color)));

    this.#host.viewer()?.showOthers(people.map(({ id, name, color, selected, pointer }) => ({ id, name, color: COLORS[color].value, selected, pointer })));
    const cursors = people.flatMap(({ id, name, color, cursor }) => {
      const place = cursor && this.#binding?.fromCursor(cursor);
      return place ? [{ id, name, color: COLORS[color].value, ...place }] : [];
    });
    if (JSON.stringify(cursors) !== this.#cursors) {
      this.#cursors = JSON.stringify(cursors);
      this.#host.document.showCursors(cursors);
    }

    const before = this.#builders;
    this.#builders = new Set(people.filter(({ builds }) => builds).map(({ id }) => id));
    // While a model writes, only the finished lines run. Now the whole text does.
    if (before.size && !this.#builders.size && this.#binding) this.#host.received(this.#host.document.text.length);

    const { following } = this.#room;
    const leader = people.find(({ id }) => id === following);
    if (leader?.pose) this.#host.viewer()?.goTo(leader.pose);
    const all = people.map((person) => ({ id: person.id, ...toSomebody(person) })).sort((a, b) => a.id - b.id);
    const gone = following !== null && !leader;
    if (gone || JSON.stringify(all) !== JSON.stringify(this.#room.people)) this.#set({ people: all, following: gone ? null : following });
  }

  #set(change: Partial<RoomState>): void {
    this.#room = { ...this.#room, ...change };
    if (this.#isShown) this.#host.changed(this.#room);
  }
}

const toSomebody = ({ name, color }: Me): Omit<Somebody, "id"> => ({ name, color: COLORS[color].value });
