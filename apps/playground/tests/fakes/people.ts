/** People in a shared scene, without a browser: the real protocol over a socket that is only a function call. */
import * as encoding from "lib0/encoding";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate } from "y-protocols/awareness";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs";
import { type Key, roomOf } from "../../src/room/key.ts";
import { Kind, LEFT, pack, unpack, unpackKept } from "../../src/room/protocol.ts";
import { firstState, scriptOf } from "../../src/room/script.ts";
import { connect, type Socket } from "../../src/room/server/connection.ts";
import type { Hub } from "../../src/room/server/hub.ts";

const everyone = new Set<Visitor>();

/** Ends what the visitors of a test file left open. */
export async function closeAll(): Promise<void> {
  await Promise.all([...everyone].map((visitor) => visitor.drop(LEFT)));
  for (const { doc } of everyone) doc.destroy();
}

type Listener = (...args: never[]) => void;

export class Visitor {
  readonly doc: Doc;
  readonly presence: Awareness;
  readonly secret: string;
  /** Why the server ended the connection. */
  closed: number | null = null;
  /** What it said about that. */
  reason = "";
  /** How many messages the server sent. */
  heard = 0;
  /** What the server last said about the store. */
  kept: ReturnType<typeof unpackKept> | null = null;
  #listeners = new Map<string, Listener>();
  readonly #done: Promise<void>;
  #joined = Promise.withResolvers<void>();

  /** Coming back with the doc of before is what the page does after it loses the connection. */
  constructor(hub: Hub, key: Key, before?: Visitor, address: string | null = null, keeps = true) {
    this.doc = before?.doc ?? new Doc();
    this.presence = before?.presence ?? new Awareness(this.doc);
    this.secret = before?.secret ?? crypto.randomUUID();
    const socket: Socket = {
      on: (event: string, listener: Listener) => this.#listeners.set(event, listener),
      send: (data) => this.#hear(data),
      close: (code, reason = "") => {
        if (this.closed === null) this.reason = reason;
        this.closed ??= code;
        this.#joined.resolve();
      },
    };
    everyone.add(this);
    this.#done = connect(socket, hub, address, address);
    this.#emit("message", new TextEncoder().encode(JSON.stringify({ ...key, person: this.doc.clientID, secret: this.secret, ...(keeps && { keeps, was: !!before }) })), false);
  }

  static async enter(hub: Hub, key: Key, before?: Visitor, address: string | null = null, keeps = true): Promise<Visitor> {
    const visitor = new Visitor(hub, key, before, address, keeps);
    await visitor.#joined.promise;
    return visitor;
  }

  get text(): string {
    return scriptOf(this.doc).toString();
  }

  /** The names of the people that this one sees, without themselves. */
  get others(): string[] {
    return [...this.presence.getStates()].filter(([id]) => id !== this.doc.clientID).map(([, state]) => state.name as string).sort();
  }

  /** Writes here, and sends it if the connection is up. */
  write(at: number, text: string, remove = 0): void {
    const before = encodeStateVector(this.doc);
    this.doc.transact(() => {
      if (remove) scriptOf(this.doc).delete(at, remove);
      if (text) scriptOf(this.doc).insert(at, text);
    });
    this.say(Kind.Change, encodeStateAsUpdate(this.doc, before));
  }

  appear(name: string): void {
    this.presence.setLocalState({ name });
    this.say(Kind.Presence, encodeAwarenessUpdate(this.presence, [this.doc.clientID]));
  }

  /** Deletes the room for everyone. */
  delete(): void {
    this.say(Kind.Delete, new Uint8Array());
  }

  say(kind: number, body: Uint8Array): void {
    this.sayRaw(pack(kind, body));
  }

  sayRaw(message: Uint8Array): void {
    this.#emit("message", message, true);
  }

  /** The connection ends: with 4000 when the person leaves, with 1006 when it drops. */
  async drop(code = 1006): Promise<void> {
    this.#emit("close", code);
    this.closed ??= code;
    await this.#done;
  }

  #emit(event: string, ...args: unknown[]): void {
    (this.#listeners.get(event) as ((...args: unknown[]) => void) | undefined)?.(...args);
  }

  #hear(message: Uint8Array): void {
    this.heard++;
    const { kind, body } = unpack(message);
    if (kind === Kind.Change) applyUpdate(this.doc, body);
    else if (kind === Kind.Presence) applyAwarenessUpdate(this.presence, body, "server");
    else if (kind === Kind.Kept) this.kept = unpackKept(body);
    else if (kind !== Kind.Ask) throw new Error(`Nobody asked for a message of kind ${kind}.`);
    else queueMicrotask(() => this.say(Kind.Change, encodeStateAsUpdate(this.doc, body)));
    this.#joined.resolve();
  }
}

export async function makeRoom(hub: Hub, key: Key, script: string): Promise<void> {
  if (!(await hub.store.create(await roomOf(key), firstState(script)))) throw new Error("There is no space for this room.");
}

/** A presence message about anyone, true or not. */
export const presenceOf = (person: number, clock: number, state: unknown): Uint8Array =>
  encoding.encode((encoder) => {
    encoding.writeVarUint(encoder, 1);
    encoding.writeVarUint(encoder, person);
    encoding.writeVarUint(encoder, clock);
    encoding.writeVarString(encoder, JSON.stringify(state));
  });

export async function until(condition: () => boolean, what: string, seconds = 3): Promise<void> {
  const start = performance.now();
  while (!condition()) {
    if (performance.now() - start > seconds * 1000) throw new Error(`Waited ${seconds} seconds for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
