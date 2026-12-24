import { Redis } from "ioredis";
import { mergeUpdates } from "yjs";
import { LIMITS } from "../protocol.ts";
import type { Listener, RoomStore } from "./store.ts";

const LIFE_SECONDS = LIMITS.daysUnused * 86_400;
/** More changes than this become one, so that a room stays small and opens fast. */
const MOST_CHANGES = 100;

/** Puts one change in the place of the oldest ones, unless another server just did the same. */
const COMPACT = `
if redis.call("GET", KEYS[2]) ~= ARGV[1] then return 0 end
redis.call("LTRIM", KEYS[1], ARGV[2], -1)
redis.call("LPUSH", KEYS[1], ARGV[3])
redis.call("INCR", KEYS[2])
return 1`;

/** For many servers. Any Redis works. */
export class RedisStore implements RoomStore {
  #redis: Redis;
  /** Redis does not take other commands on a connection that listens. */
  #ears: Redis | null = null;
  #listeners = new Map<string, Listener>();
  #prefix: string;
  #mostChanges: number;

  constructor(url: string, environment: string, mostChanges = MOST_CHANGES) {
    this.#prefix = `${environment}:room`;
    this.#mostChanges = mostChanges;
    // Without `ready` checks: they are commands too. Without a queue, a store out of reach is an error at once.
    this.#redis = new Redis(url, { enableReadyCheck: false, maxRetriesPerRequest: 1, connectTimeout: 5_000, lazyConnect: true });
    this.#redis.on("error", report);
  }

  async create(room: string, state: Uint8Array): Promise<void> {
    const [changes, version] = this.#keys(room);
    await all(this.#redis.multi().del(changes).rpush(changes, buffer(state)).expire(changes, LIFE_SECONDS).set(version, crypto.getRandomValues(new Uint32Array(1))[0], "EX", LIFE_SECONDS));
  }

  async load(room: string): Promise<Uint8Array[] | null> {
    const [changes, version] = this.#keys(room);
    const [kept] = await all(this.#redis.multi().lrangeBuffer(changes, 0, -1).expire(changes, LIFE_SECONDS).expire(version, LIFE_SECONDS));
    return (kept as Buffer[]).length ? (kept as Buffer[]) : null;
  }

  async append(room: string, change: Uint8Array): Promise<boolean> {
    const length = await this.#redis.rpushx(this.#keys(room)[0], buffer(change));
    if (length > this.#mostChanges) await this.#compact(room);
    return length > 0;
  }

  async listen(room: string, listener: Listener): Promise<() => Promise<void>> {
    const channel = `${this.#prefix}:${room}`;
    this.#listeners.set(channel, listener);
    const ears = (this.#ears ??= this.#listenAll());
    await ears.subscribe(channel);
    return async () => {
      this.#listeners.delete(channel);
      await ears.unsubscribe(channel);
    };
  }

  tell(room: string, message: Uint8Array): Promise<number> {
    return this.#redis.publish(`${this.#prefix}:${room}`, buffer(message));
  }

  async count(name: string, seconds: number): Promise<number> {
    const key = `${this.#prefix}:count:${name}`;
    const [value] = await all(this.#redis.multi().incr(key).expire(key, seconds, "NX"));
    return value as number;
  }

  close(): void {
    this.#redis.disconnect();
    this.#ears?.disconnect();
  }

  #keys(room: string): [changes: string, version: string] {
    return [`${this.#prefix}:${room}:changes`, `${this.#prefix}:${room}:version`];
  }

  async #compact(room: string): Promise<void> {
    const [changes, version] = this.#keys(room);
    const [kept, seen] = await all(this.#redis.multi().lrangeBuffer(changes, 0, -1).get(version));
    const merged = mergeUpdates(kept as Buffer[]);
    await this.#redis.eval(COMPACT, 2, changes, version, seen as string, (kept as Buffer[]).length, buffer(merged));
  }

  /** Whoever asks what they missed must be listening already, or the answer is lost too. */
  async #hearAgain(ears: Redis): Promise<void> {
    await ears.subscribe(...this.#listeners.keys());
    for (const { missed } of this.#listeners.values()) missed();
  }

  #listenAll(): Redis {
    const ears = this.#redis.duplicate({ lazyConnect: false, maxRetriesPerRequest: null });
    ears.on("error", report);
    ears.on("messageBuffer", (channel: Buffer, message: Buffer) => this.#listeners.get(channel.toString())?.heard(message));
    let first = true;
    ears.on("ready", () => {
      if (!first && this.#listeners.size) void this.#hearAgain(ears).catch(report);
      first = false;
    });
    return ears;
  }
}

const buffer = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The answers of a transaction, or the first error in it. */
async function all(transaction: ReturnType<Redis["multi"]>): Promise<unknown[]> {
  const answers = await transaction.exec();
  if (!answers) throw new Error("The store dropped a transaction.");
  return answers.map(([error, value]) => {
    if (error) throw error;
    return value;
  });
}

const report = (error: Error) => console.error("rooms:", error.name, (error as { code?: string }).code ?? "");
