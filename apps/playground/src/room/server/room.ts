/** One room on this server: its script, and the people who are connected here. */
import { createHash } from "node:crypto";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, modifyAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import { applyUpdate, ContentFormat, decodeUpdate, Doc, encodeSnapshot, encodeStateAsUpdate, encodeStateVector, getState, type ID, Item, mergeUpdates, parseUpdateMeta, snapshot, type Transaction } from "yjs";
import { Closed, Kind, LIMITS, pack, packKept } from "../protocol.ts";
import { isTurnsOf, scriptOf, turnsOf } from "../script.ts";
import { report } from "./report.ts";
import type { RoomStore } from "./store.ts";

/** Whose address pays for what the store does. */
export interface Payer {
  /** False when nothing is left. */
  pay(commands: number, bytes: number): boolean;
  /** Counts what the store keeps, before that is paid. */
  keep(bytes: number): void;
  end(why: Closed): void;
}

/** Someone in the room who is connected to this server. */
export interface Member extends Payer {
  person: number;
  secret: string;
  canEdit: boolean;
  /** Whether their page understands what the store has. */
  keeps: boolean;
  hear(message: Uint8Array): void;
}

/** Redis commands, by the bill of Upstash: a look for a room that is not there, and to open one that is. */
const LOOK = 7;
const OPEN = 13;
/** To make the room small before it grows, which happens with the first change and then about every `GROWTH` bytes. */
const MEASURE = 19;
const GROWTH = 16_000;

/** What it takes to keep a deleted text, so that people who were away can still catch up. */
const MOST_STATE = 500_000;
const MEASURE_EVERY = 64_000;
/** The pages still have what was not saved, and send it again when they come back. */
const SAVE_MS = 3000;
const SAVE_AGAIN_MS = 5000;
/** How long to wait before each new try to save the last words of a room. */
const LAST_WAITS_MS = [500, 1500];
/** Other servers hear everything that happened in this time as one message. */
const TELL_MS = 200;
/** Each message to the other servers costs. A room may send this many at once, and gets one more every `SLOW_TELL_MS`. */
const MOST_TELLS = 300;
const SLOW_TELL_MS = 1000;
/** How long to wait for the other servers. What they say later is heard too. */
const ANSWER_MS = 1000;

/** Between servers, besides `Kind`. */
const Hello = 3;
/** The room was deleted. */
const Gone = 5;
/** Bytes of a change that changes nothing. */
const NOTHING = 2;
/** The bytes that each person sent. They share what that costs. */
type Shares = Map<Payer, number>;

/** Marks what came from the store or from another server, and must not go back there. */
const FAR = Symbol("far");

export class Room {
  readonly name: string;
  readonly doc = new Doc();
  readonly presence = new Awareness(this.doc);
  /** Takes every change first, so that one that breaks a limit never reaches the others. */
  #draft = new Doc();
  #unmeasured = 0;
  #members = new Set<Member>();
  /** Which connection speaks for each person. Someone who comes back has a new one. */
  #voices = new Map<number, Member>();
  /** How many people are connected to each of the other servers, how many of them can edit, and the mark of each. */
  #others = new Map<string, { people: number; editors: number; marks: Map<number, string> }>();
  /** The last word to the other servers did not go out. */
  #isCutOff = false;
  #store: RoomStore;
  #server: string;
  /** Who opened the room. */
  #opener: Payer;
  /** Of what the store does not have yet. */
  #writers: Shares = new Map();
  /** About what the store has of this room, and what came since it was measured. */
  #kept = 0;
  #grown = GROWTH;
  #stopListening: (() => Promise<void>) | null = null;
  #unsaved: Uint8Array[] = [];
  #untold = { changes: [] as Uint8Array[], moved: new Set<number>(), by: new Map() as Shares };
  #saveTimer: ReturnType<typeof setTimeout> | null = null;
  #tellTimer: ReturnType<typeof setTimeout> | null = null;
  #tells = { left: MOST_TELLS, at: performance.now() };
  #saving: Promise<void> = Promise.resolve();
  /** Another server said something that it may not have saved. */
  #borrowed = false;
  #answered: (() => void) | null = null;
  /** The store does not keep this room any more. Nothing that happens here may bring it back. */
  #isOver = false;
  /**
   * What the store has for sure: what this server loaded, and what the store took from it. The other servers
   * may not have saved yet what they told, so that is not in here.
   */
  #stored = new Doc();
  /** Whether the store took the last change. */
  #takesMore = true;

  private constructor(name: string, store: RoomStore, server: string, payer: Payer) {
    this.name = name;
    this.#store = store;
    this.#server = server;
    this.#opener = payer;
    this.presence.setLocalState(null);
    this.doc.on("update", (change: Uint8Array, from: unknown) => {
      this.#spread(pack(Kind.Change, change), from);
      if (from === FAR) return;
      this.#unsaved.push(change);
      this.#owes(this.#writers, from, change.length);
      this.#owes(this.#untold.by, from, change.length);
      this.#saveTimer ??= setTimeout(() => void this.save(), SAVE_MS);
      this.#untold.changes.push(change);
      this.#tellSoon();
    });
    this.presence.on("update", ({ added, updated, removed }: Record<string, number[]>, from: unknown) => {
      const moved = [...added, ...updated, ...removed];
      const update = encodeAwarenessUpdate(this.presence, moved);
      this.#spread(pack(Kind.Presence, update), from);
      if (from === FAR) return;
      this.#owes(this.#untold.by, from, update.length);
      for (const id of moved) this.#untold.moved.add(id);
      this.#tellSoon();
    });
  }

  /** `null` when there is no such room. */
  static async open(name: string, store: RoomStore, server: string, payer: Payer): Promise<Room | null> {
    const room = new Room(name, store, server, payer);
    const missed = async () => {
      // Someone deleted it while nobody could tell this server.
      if (!(await room.#catchUp())) room.#end(Closed.Missing);
    };
    let exists = false;
    try {
      // Listening first: what happens while the room loads is heard, or is already in what loads.
      room.#stopListening = await store.listen(name, { heard: (message) => room.#heard(message), missed: () => void missed().catch(report) });
      exists = await room.#catchUp();
    } finally {
      if (!exists) await room.#leave();
    }
    return exists ? room : null;
  }

  get people(): number {
    return [...this.#others.values()].reduce((sum, { people }) => sum + people, this.#members.size);
  }

  get #editors(): number {
    return [...this.#members].filter(({ canEdit }) => canEdit).length;
  }

  /** Whoever only looks never takes the place of somebody who can edit. */
  #isFullFor({ canEdit }: Member): boolean {
    const count = canEdit ? [...this.#others.values()].reduce((sum, { editors }) => sum + editors, this.#editors) : this.people;
    return count >= LIMITS.people;
  }

  enter(member: Member): Closed | null {
    if (this.#isOver) return Closed.Missing;
    const before = this.#voices.get(member.person);
    if (before && before.secret !== member.secret) return Closed.Garbled;
    const mark = markOf(member);
    if ([...this.#others.values()].some(({ marks }) => (marks.get(member.person) ?? mark) !== mark)) return Closed.Garbled;
    const isHere = before && this.#members.has(before);
    if (!isHere && this.#isFullFor(member)) return Closed.Full;
    this.#voices.set(member.person, member);
    // The server may not know yet that the old connection is dead.
    if (isHere) before.end(Closed.Lost);
    this.#members.add(member);
    this.#sayCount(member);
    member.hear(pack(Kind.Change, encodeStateAsUpdate(this.doc)));
    member.hear(pack(Kind.Presence, encodeAwarenessUpdate(this.presence, [...this.presence.states.keys()])));
    // Someone who comes back may have written in the meantime.
    if (member.canEdit) member.hear(pack(Kind.Ask, encodeStateVector(this.doc)));
    this.#sayKept([member]);
    return null;
  }

  exit(member: Member): void {
    if (this.#members.delete(member)) this.#sayCount(member);
  }

  /** What `vector` does not have yet. */
  since(vector: Uint8Array): Uint8Array {
    return encodeStateAsUpdate(this.doc, vector);
  }

  /** Returns what is wrong with the change, and then nobody else sees it. */
  change(member: Member, change: Uint8Array): Closed | null {
    if (!member.canEdit) return Closed.ReadOnly;
    try {
      // An honest page can be faster than the person it heard this from, and comes back a moment later.
      if (this.#speaksForAnother(member, change)) return Closed.Lost;
      const waited = waiting(this.#draft);
      if (!this.#takes(change)) return this.#discard(Closed.Garbled);
      // It would come in with a change of somebody else, who would then answer for it.
      if (waiting(this.#draft) > waited) return this.#discard(Closed.Lost);
    } catch {
      return this.#discard(Closed.Garbled);
    }
    const script = scriptOf(this.#draft);
    if (script.length > LIMITS.script) return this.#discard(Closed.TooLong);
    // Anything but plain lines would count differently in the editors, and their texts would drift apart.
    const text = script.toString();
    if (text.length !== script.length || text.includes("\r")) return this.#discard(Closed.Garbled);
    this.#unmeasured += change.length;
    if (this.#unmeasured > MEASURE_EVERY) {
      this.#unmeasured = 0;
      if (encodeStateAsUpdate(this.#draft).length > MOST_STATE) return this.#discard(Closed.NoSpace);
    }
    applyUpdate(this.doc, change, member);
    return null;
  }

  /** Changes the draft. Returns false when the change brings more than letters and turns, which no page sends. */
  #takes(change: Uint8Array): boolean {
    const [script, turns] = [scriptOf(this.#draft), turnsOf(this.#draft)];
    const isNew = ({ id, length }: { id: ID; length: number }) => id.clock + length > getState(this.#draft.store, id.client);
    let isClean = !decodeUpdate(change).structs.some((struct) => struct instanceof Item && struct.content instanceof ContentFormat && isNew(struct));
    this.#draft.once("afterTransaction", ({ changed }: Transaction) => {
      for (const [type, names] of changed as Map<unknown, Set<string | null>>) {
        // The letters of the script have no name.
        if (type === script) isClean &&= [...names].every((name) => name === null);
        else isClean &&= type === turns && [...names].every((name) => name !== null && isTurnsOf(name, turns.get(name)));
      }
    });
    applyUpdate(this.#draft, change);
    return isClean;
  }

  /** Yjs takes the first letters that come under a number, and drops the ones that their owner wrote. */
  #speaksForAnother({ person }: Member, change: Uint8Array): boolean {
    // Without the other servers nobody knows who is still there, and the letters of those people may never come from themselves.
    const isHere = (id: number) => this.#voices.has(id) || (!this.#isCutOff && this.presence.states.has(id));
    return [...parseUpdateMeta(change).to].some(([id, end]) => id !== person && isHere(id) && end > getState(this.doc.store, id));
  }

  move(member: Member, update: Uint8Array): void {
    // Nobody waits for the hand or the model of somebody who cannot change anything.
    const honest = member.canEdit ? update : modifyAwarenessUpdate(update, (state) => state && { ...state, builds: false, holds: null });
    applyAwarenessUpdate(this.presence, honest, member);
  }

  /** The person is gone, unless they came back with another connection. */
  forget(member: Member): void {
    if (this.#voices.get(member.person) !== member) return;
    this.#voices.delete(member.person);
    removeAwarenessStates(this.presence, [member.person], null);
  }

  /** Writes what is new to the store. What fails stays for the next time. */
  save(): Promise<void> {
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    return (this.#saving = this.#saving.then(async () => {
      const [changes, writers] = [this.#unsaved, this.#writers];
      if (!changes.length) return;
      this.#unsaved = [];
      this.#writers = new Map();
      try {
        const change = mergeUpdates(changes);
        const kept = await this.#store.append(this.name, change);
        this.#paySaved(writers, change.length);
        if (kept === "kept") {
          applyUpdate(this.#stored, change);
          this.#takesMore = true;
          return this.#sayKept(this.#members);
        }
        // Whoever is here is told, and keeps a copy.
        if (kept === "full" && !this.#members.size) throw new Error("There is no space for the last changes.");
        this.#end(kept === "full" ? Closed.NoSpace : Closed.Missing);
      } catch (error) {
        this.#unsaved = [...changes, ...this.#unsaved];
        for (const [writer, bytes] of writers) this.#owes(this.#writers, writer, bytes);
        if (this.#takesMore) {
          this.#takesMore = false;
          this.#sayKept(this.#members);
        }
        this.#saveTimer ??= setTimeout(() => void this.save(), SAVE_AGAIN_MS);
        report(error);
      }
    }));
  }

  /** Each page keeps the rest, so that it is not lost when everybody goes before the store takes it. */
  #sayKept(members: Iterable<Member>): void {
    const message = packKept(this.#takesMore, encodeSnapshot(snapshot(this.#stored)));
    for (const member of members) if (member.keeps) member.hear(message);
  }

  /** What comes from the store or from another server is nobody's here. */
  #owes(shares: Shares, from: unknown, bytes: number): void {
    if (from && typeof from === "object") shares.set(from as Payer, (shares.get(from as Payer) ?? 0) + bytes);
  }

  /** Whoever has nothing left goes, and the others in the room go on. */
  #pay(shares: Shares, commands: number, bytes: number): void {
    const all = [...shares.values()].reduce((sum, part) => sum + part, 0);
    for (const [payer, part] of shares) if (!payer.pay((commands * part) / all, (bytes * part) / all)) payer.end(Closed.Busy);
  }

  #paySaved(writers: Shares, bytes: number): void {
    const all = [...writers.values()].reduce((sum, part) => sum + part, 0);
    for (const [writer, part] of writers) writer.keep((bytes * part) / all);
    this.#kept += bytes;
    this.#grown += bytes;
    if (this.#grown < GROWTH) return this.#pay(writers, 1, bytes);
    this.#grown = 0;
    this.#pay(writers, 1 + MEASURE, bytes + 2 * this.#kept);
  }

  /** Deletes it for everyone, however long that takes. When it fails the room goes on. */
  delete(): Promise<void> {
    const deleted = this.#saving.then(async () => {
      try {
        await this.#store.delete(this.name);
      } catch (error) {
        // Maybe only the answer got lost.
        if (await this.#store.load(this.name)) throw error;
      }
      this.#end(Closed.Deleted);
      await this.#send(new Map(), (encoder) => encoding.writeVarUint(encoder, Gone));
    });
    // Nothing is saved meanwhile, and a room that everyone left stays until this is done.
    this.#saving = deleted.catch(() => {});
    return deleted;
  }

  /** Everyone goes on alone, with the script that they have. */
  #end(why: Closed): void {
    this.#isOver = true;
    this.#unsaved = [];
    for (const member of [...this.#members]) member.end(why);
  }

  /**
   * Saves what is left when nobody is here any more. Returns false when it is lost if this room
   * closes now. The same change can arrive twice, so a save whose answer got lost is tried again too.
   */
  async saveLast(): Promise<boolean> {
    for (const wait of [...LAST_WAITS_MS, 0]) {
      if (this.#borrowed && !this.#isOver) this.#unsaved.push(encodeStateAsUpdate(this.doc));
      this.#borrowed = false;
      await this.save();
      if (!this.#unsaved.length) return true;
      await sleep(wait);
    }
    return this.#handOver().catch(() => false);
  }

  /** Gives everything to the other servers. Returns whether one of them answers that still has people, because that one saves it later. */
  async #handOver(): Promise<boolean> {
    this.#others.clear();
    this.#untold.changes.push(encodeStateAsUpdate(this.doc));
    await this.#tell();
    await this.#hello(true);
    await sleep(ANSWER_MS);
    return this.people > 0;
  }

  /** Nobody is here any more. The room may open again at once, so all of this is sent before anything of the next one. */
  async close(): Promise<void> {
    const said = this.#others.size ? [this.#tell(), this.#hello(false)] : [];
    const left = this.#leave();
    try {
      await Promise.all(said);
    } finally {
      await left;
    }
  }

  async #leave(): Promise<void> {
    if (this.#tellTimer) clearTimeout(this.#tellTimer);
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#others.clear();
    await this.#stopListening?.();
    this.doc.destroy();
    this.#stored.destroy();
    this.#draft.destroy();
  }

  /** The text of the others goes back to what everyone has. */
  #discard(why: Closed): Closed {
    this.#draft.destroy();
    this.#draft = new Doc();
    applyUpdate(this.#draft, encodeStateAsUpdate(this.doc));
    return why;
  }

  #spread(message: Uint8Array, from: unknown): void {
    for (const member of this.#members) if (member !== from) member.hear(message);
  }

  // The other servers

  async #catchUp(): Promise<boolean> {
    const changes = await this.#store.load(this.name);
    this.#kept = changes?.reduce((sum, { length }) => sum + length, 0) ?? 0;
    this.#pay(alone(this.#opener), changes ? OPEN : LOOK, this.#kept);
    if (!changes) return false;
    const stored = mergeUpdates(changes);
    applyUpdate(this.#stored, stored);
    this.#far(stored);
    this.#others.clear();
    const answered = new Promise<void>((resolve) => (this.#answered = resolve));
    // One listener is this server itself.
    const asked = this.#hello(true).then((listeners) => (listeners > 1 ? answered : undefined));
    await Promise.race([asked, sleep(ANSWER_MS)]);
    return true;
  }

  #far(change: Uint8Array): void {
    applyUpdate(this.#draft, change, FAR);
    applyUpdate(this.doc, change, FAR);
  }

  /** Says who is here and what this server has. An answer is paid by nobody: whoever asked has paid to open the room there. */
  #hello(wantsAnswer: boolean, by: Shares = new Map()): Promise<number> {
    return this.#send(by, (encoder) => {
      encoding.writeVarUint(encoder, Hello);
      encoding.writeVarUint(encoder, this.#members.size);
      encoding.writeUint8(encoder, wantsAnswer ? 1 : 0);
      encoding.writeVarUint8Array(encoder, encodeStateVector(this.doc));
      encoding.writeVarUint(encoder, this.#voices.size);
      for (const [person, member] of this.#voices) {
        encoding.writeVarUint(encoder, person);
        encoding.writeVarString(encoder, markOf(member));
      }
      encoding.writeVarUint(encoder, this.#editors);
    });
  }

  #sayCount(member: Member): void {
    if (this.#others.size) void this.#hello(false, alone(member)).catch(report);
  }

  #tellSoon(): void {
    if (this.#others.size) this.#tellTimer ??= setTimeout(() => void this.#tell().catch(report), this.#pace());
    else this.#untold = { changes: [], moved: new Set(), by: new Map() };
  }

  /** How long to wait before the next message to the other servers. */
  #pace(): number {
    const now = performance.now();
    const left = Math.min(MOST_TELLS, this.#tells.left + (now - this.#tells.at) / SLOW_TELL_MS);
    this.#tells = { left: left - 1, at: now };
    return left < 1 ? SLOW_TELL_MS : TELL_MS;
  }

  async #tell(): Promise<void> {
    if (this.#tellTimer) clearTimeout(this.#tellTimer);
    this.#tellTimer = null;
    const { changes, moved, by } = this.#untold;
    this.#untold = { changes: [], moved: new Set(), by: new Map() };
    if (!changes.length && !moved.size) return;
    const listeners = await this.#send(by, (encoder) => {
      encoding.writeVarUint(encoder, Kind.Change);
      encoding.writeVarUint8Array(encoder, changes.length ? mergeUpdates(changes) : new Uint8Array());
      encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(this.presence, [...moved]));
    });
    // The others stopped without a word.
    if (listeners <= 1) this.#others.clear();
  }

  async #send(by: Shares, write: (encoder: encoding.Encoder) => void): Promise<number> {
    const message = encoding.encode((encoder) => {
      encoding.writeVarString(encoder, this.#server);
      write(encoder);
    });
    // In once, and out to each server.
    this.#pay(by, 1, message.length * (2 + this.#others.size));
    try {
      const listeners = await this.#store.tell(this.name, message);
      this.#isCutOff = false;
      return listeners;
    } catch (error) {
      this.#isCutOff = true;
      throw error;
    }
  }

  #heard(message: Uint8Array): void {
    const decoder = decoding.createDecoder(message);
    const server = decoding.readVarString(decoder);
    if (server === this.#server) return;
    const kind = decoding.readVarUint(decoder);
    if (kind === Gone) return this.#end(Closed.Deleted);
    if (kind === Kind.Change) {
      const change = decoding.readVarUint8Array(decoder);
      if (change.length) {
        this.#borrowed = true;
        this.#far(change);
      }
      applyAwarenessUpdate(this.presence, decoding.readVarUint8Array(decoder), FAR);
      return;
    }
    const people = decoding.readVarUint(decoder);
    const wantsAnswer = decoding.readUint8(decoder) === 1;
    const vector = decoding.readVarUint8Array(decoder);
    const marks = new Map<number, string>();
    // A server that runs the code of before does not say them, nor who can edit.
    if (decoding.hasContent(decoder)) for (let left = decoding.readVarUint(decoder); left > 0; left--) marks.set(decoding.readVarUint(decoder), decoding.readVarString(decoder));
    const editors = decoding.hasContent(decoder) ? decoding.readVarUint(decoder) : people;
    if (people || wantsAnswer) this.#others.set(server, { people, editors, marks });
    else this.#others.delete(server);
    this.#answered?.();
    const missing = this.since(vector);
    if (missing.length > NOTHING) this.#untold.changes.push(missing);
    if (wantsAnswer) for (const id of this.presence.states.keys()) this.#untold.moved.add(id);
    void this.#tell()
      .then(() => (wantsAnswer ? this.#hello(false) : 0))
      .catch(report);
  }
}

const alone = (payer: Payer): Shares => new Map([[payer, 1]]);

/** Tells the other servers who somebody is, without the secret itself. */
const markOf = ({ secret }: Member) => createHash("sha256").update(secret).digest("base64url").slice(0, 22);

/** Bytes that wait for a change that is not here yet. */
const waiting = ({ store }: Doc) => (store.pendingStructs?.update.length ?? 0) + (store.pendingDs?.length ?? 0);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
