import { Redis } from "ioredis";
import { applyUpdate, Doc, encodeStateAsUpdate, mergeUpdates } from "yjs";
import { report } from "./report.ts";
import { LIMITS } from "../protocol.ts";
import { daysOf, type Kept, type Lease, type Leased, type Listener, type RoomStore, SPACE, type Space } from "./store.ts";

const DAY_SECONDS = 86_400;
/** More changes than this become one, so that a room opens fast. */
const MOST_CHANGES = 100;
/** Bytes that a room may grow by before anyone measures it again. */
const SLACK = 16_000;
/** What Redis needs for a room besides its bytes: the names of its keys and its lines in the ledger. */
const OVERHEAD = 500;
/** Redis answers in a few milliseconds, or something is wrong. Nobody waits longer than this for an answer. */
const ANSWER_MS = 4_000;
/** A connection can die without a word. One that owes an answer for this long is replaced, and people still wait for the new one. */
const SILENCE_MS = 2_000;
/** What still waits for a connection after this many tries fails. The pauses between them grow, so that takes 20 seconds or more. */
const MOST_TRIES = 10;

/**
 * Redis does not say how much the rooms take, so a ledger does: for each room the bytes that it may
 * take and when its time is over, and the sum. A room asks for more before it grows. Deleted keys
 * cannot tell the ledger, so whoever writes in it first removes the rooms whose time is over. A new
 * connection sends it again when the old one broke, so doing it twice is the same as once.
 *
 * Returns 1, or 0 when the sum would pass the limit, or -1 when there is no such room.
 */
const HOLD = `
local changes, version, ends, bytes, sum = unpack(KEYS)
local room, now, life, wanted, limit, state = unpack(ARGV)
local function leave(name)
  redis.call("DECRBY", sum, redis.call("HGET", bytes, name) or 0)
  redis.call("HDEL", bytes, name)
  redis.call("ZREM", ends, name)
end
for _, name in ipairs(redis.call("ZRANGEBYSCORE", ends, "-inf", now, "LIMIT", 0, 20)) do leave(name) end
if wanted == "0" then
  redis.call("DEL", changes, version)
  leave(room)
  return 1
end
local more = wanted - (redis.call("HGET", bytes, room) or 0)
if more > 0 and (redis.call("GET", sum) or 0) + more > tonumber(limit) then return 0 end
if state and redis.call("EXISTS", changes) == 0 then redis.call("RPUSH", changes, state) end
if redis.call("EXPIRE", changes, life) == 0 then return -1 end
redis.call("INCRBY", sum, more)
redis.call("HSET", bytes, room, wanted)
redis.call("ZADD", ends, now + life * 1000, room)
return 1`;

/**
 * Puts one change in the place of the oldest ones, unless another server just did the same. A list
 * that was empty for a moment has no end of life any more, so it gets one again. The version also
 * tells that someone changed the room, because a new one has none. A room that is gone stays gone:
 * someone deleted it after this server read it.
 */
const COMPACT = `
if redis.call("EXISTS", KEYS[1]) == 0 then return 0 end
if (redis.call("GET", KEYS[2]) or "0") ~= ARGV[1] then return 0 end
redis.call("LTRIM", KEYS[1], ARGV[2], -1)
redis.call("LPUSH", KEYS[1], ARGV[3])
redis.call("EXPIRE", KEYS[1], ARGV[4])
redis.call("SET", KEYS[2], ARGV[1] + 1, "EX", ARGV[4])
return 1`;

/**
 * One step, so that two who ask for the last place do not both get it. A place is "owner name". Every place
 * lasts the same time, so the newest one says when the whole list can go. At most five calls: each is billed.
 */
const LEASE = `
local places = KEYS[1]
local name, owner, before, now, life, most, each, isHeld = unpack(ARGV)
-- One whose time is over is still here only when nobody asked since, so nobody has it.
if before == "" and redis.call("ZADD", places, "XX", "CH", now + life, owner .. " " .. name) == 1 then
  redis.call("PEXPIRE", places, life)
  return "again"
end
redis.call("ZREMRANGEBYSCORE", places, "-inf", now)
local all, mine, old = 0, 0, {}
for _, place in ipairs(redis.call("ZRANGE", places, 0, -1)) do
  local whose, which = place:match("^(.-) (.*)$")
  if which == name or which == before then old[#old + 1] = place
  else
    all = all + 1
    if whose == owner then mine = mine + 1 end
  end
end
if isHeld == "1" and #old == 0 then return "none" end
if all >= tonumber(most) then return "full" end
if mine >= tonumber(each) then return "enough" end
if #old > 0 then redis.call("ZREM", places, unpack(old)) end
redis.call("ZADD", places, now + life, owner .. " " .. name)
redis.call("PEXPIRE", places, life)
return "kept"`;

export interface RedisOptions {
  mostChanges?: number;
  space?: Space;
  /** Rooms with the same ledger share their space, also the ones of another environment. */
  ledger?: string;
}

/** For many servers. Any Redis works. */
export class RedisStore implements RoomStore {
  #redis: Redis;
  /** Redis does not take other commands on a connection that listens. */
  #ears: Redis | null = null;
  #listeners = new Map<string, Set<Listener>>();
  #prefix: string;
  #mostChanges: number;
  #space: Space;
  #ledger: [ends: string, bytes: string, sum: string];
  #all: string;
  /** The bytes that this server may still add to each room before it measures it. */
  #left = new Map<string, number>();

  constructor(url: string, environment: string, { mostChanges = MOST_CHANGES, space = SPACE, ledger = "rooms" }: RedisOptions = {}) {
    this.#prefix = `${environment}:room`;
    this.#mostChanges = mostChanges;
    this.#space = space;
    this.#all = `${ledger}:day`;
    this.#ledger = [`${ledger}:until`, `${ledger}:bytes`, `${ledger}:sum`];
    // Without `ready` checks and without its name: they are commands too.
    this.#redis = new Redis(url, { enableReadyCheck: false, disableClientInfo: true, maxRetriesPerRequest: MOST_TRIES, connectTimeout: SILENCE_MS, socketTimeout: SILENCE_MS, lazyConnect: true });
    this.#redis.on("error", report);
    // The next connection sends again what has no answer yet, so a change may be there twice.
    this.#redis.on("close", () => this.#left.clear());
  }

  async create(room: string, state: Uint8Array): Promise<boolean> {
    const days = daysOf(false, Number(await soon(this.#redis.get(this.#ledger[2]))), this.#space);
    return (await soon(this.#hold(room, days, OVERHEAD + state.length, this.#space.toMake, state))) === "kept";
  }

  async load(room: string): Promise<Uint8Array[] | null> {
    const [changes, version] = this.#keys(room);
    const [kept, isChanged, used] = await soon(all(this.#redis.multi().lrangeBuffer(changes, 0, -1).exists(version).get(this.#ledger[2])));
    if (!(kept as Buffer[]).length) return null;
    const life = daysOf(Boolean(isChanged), Number(used), this.#space) * DAY_SECONDS;
    await soon(all(this.#redis.multi().expire(changes, life, "GT").expire(version, life, "GT").zadd(this.#ledger[0], "XX", "GT", Date.now() + life * 1000, this.#nameOf(room))));
    return kept as Buffer[];
  }

  async append(room: string, change: Uint8Array): Promise<Kept> {
    if (change.length > (this.#left.get(room) ?? 0)) {
      const kept = await this.#measure(room, change.length);
      if (kept !== "kept") return kept;
    }
    const length = await this.#redis.rpushx(this.#keys(room)[0], buffer(change));
    if (!length) return "missing";
    const left = this.#left.get(room);
    // The connection broke meanwhile, or a delete failed, so nobody knows what the room takes now.
    if (left === undefined) await this.#measure(room, 0);
    // With nothing left, the next change measures.
    else this.#left.set(room, length > this.#mostChanges ? 0 : left - change.length);
    return "kept";
  }

  async delete(room: string): Promise<void> {
    this.#left.delete(room);
    await this.#hold(room, 0, 0, 0);
  }

  async listen(room: string, listener: Listener): Promise<() => Promise<void>> {
    const channel = `${this.#prefix}:${room}`;
    const listeners = this.#listeners.get(channel) ?? new Set();
    this.#listeners.set(channel, listeners.add(listener));
    const ears = (this.#ears ??= this.#listenAll());
    const stop = async () => {
      this.#left.delete(room);
      // Whoever else listens there goes on.
      if (!listeners.delete(listener) || listeners.size) return;
      this.#listeners.delete(channel);
      await soon(ears.unsubscribe(channel)).catch(report);
    };
    try {
      await soon(ears.subscribe(channel));
    } catch (error) {
      void stop();
      throw error;
    }
    return stop;
  }

  tell(room: string, message: Uint8Array): Promise<number> {
    return this.#redis.publish(`${this.#prefix}:${room}`, buffer(message));
  }

  async count(name: string, seconds: number, by = 1): Promise<number> {
    const key = `${this.#prefix}:count:${name}`;
    const [value] = await soon(all(this.#redis.multi().incrby(key, by).expire(key, seconds, "NX")));
    return value as number;
  }

  async add(name: string, seconds: number, by: Record<string, number>): Promise<Record<string, number>> {
    const key = `${this.#all}:${name}`;
    const work = this.#redis.multi();
    for (const [field, value] of Object.entries(by)) work.hincrby(key, field, value);
    const values = await soon(all(work.expire(key, seconds, "NX")));
    return Object.fromEntries(Object.keys(by).map((field, i) => [field, values[i] as number]));
  }

  async lease({ name, owner, seconds, most, each, before = "", isHeld = false }: Lease): Promise<Leased> {
    return (await soon(this.#redis.eval(LEASE, 1, `${this.#prefix}:places`, name, owner, before, Date.now(), seconds * 1000, most, each, isHeld ? 1 : 0))) as Leased;
  }

  async release(name: string, owner: string): Promise<void> {
    await soon(this.#redis.zrem(`${this.#prefix}:places`, `${owner} ${name}`));
  }

  async note(name: string, word: string, seconds: number): Promise<void> {
    await soon(this.#redis.set(`${this.#prefix}:note:${name}`, word, "EX", seconds));
  }

  noted(name: string): Promise<string | null> {
    return soon(this.#redis.get(`${this.#prefix}:note:${name}`));
  }

  close(): void {
    this.#redis.disconnect();
    this.#ears?.disconnect();
  }

  #nameOf(room: string): string {
    return `${this.#prefix}:${room}`;
  }

  #keys(room: string): [changes: string, version: string] {
    return [`${this.#nameOf(room)}:changes`, `${this.#nameOf(room)}:version`];
  }

  /** Writes in the ledger that the room may take these bytes, and lets it live for these days from now. */
  async #hold(room: string, days: number, bytes: number, limit: number, state?: Uint8Array): Promise<Kept> {
    const answer = await this.#redis.eval(HOLD, 5, ...this.#keys(room), ...this.#ledger, this.#nameOf(room), Date.now(), days * DAY_SECONDS, bytes, limit, ...(state ? [buffer(state)] : []));
    return answer === 1 ? "kept" : answer === 0 ? "full" : "missing";
  }

  /** Makes the room as small as it can be, and asks for the space that it needs to grow by `more`. */
  async #measure(room: string, more: number): Promise<Kept> {
    const [changes, version] = this.#keys(room);
    const [kept, seen] = await all(this.#redis.multi().lrangeBuffer(changes, 0, -1).get(version));
    if (!(kept as Buffer[]).length) return "missing";
    const state = compact(kept as Buffer[]);
    const slack = Math.max(SLACK, state.length, more);
    const answer = await this.#hold(room, LIMITS.daysUnused, OVERHEAD + state.length + slack, this.#space.toWrite);
    if (answer !== "kept") return answer;
    await this.#redis.eval(COMPACT, 2, changes, version, (seen as string | null) ?? "0", (kept as Buffer[]).length, buffer(state), LIMITS.daysUnused * DAY_SECONDS);
    this.#left.set(room, slack);
    return "kept";
  }

  /** Whoever asks what they missed must be listening already, or the answer is lost too. */
  async #hearAgain(ears: Redis): Promise<void> {
    await ears.subscribe(...this.#listeners.keys());
    for (const listeners of this.#listeners.values()) for (const { missed } of [...listeners]) missed();
  }

  #listenAll(): Redis {
    // What it asks for has to survive a connection that comes back.
    const ears = this.#redis.duplicate({ lazyConnect: false, maxRetriesPerRequest: null });
    ears.on("error", report);
    ears.on("messageBuffer", (channel: Buffer, message: Buffer) => {
      for (const { heard } of [...(this.#listeners.get(channel.toString()) ?? [])]) heard(message);
    });
    let first = true;
    ears.on("ready", () => {
      if (!first && this.#listeners.size) void this.#hearAgain(ears).catch(report);
      first = false;
    });
    return ears;
  }
}

/** One change that does the same. A doc forgets the text that was deleted, and merging alone does not. */
function compact(changes: Uint8Array[]): Uint8Array {
  const doc = new Doc();
  applyUpdate(doc, mergeUpdates(changes));
  const state = encodeStateAsUpdate(doc);
  doc.destroy();
  return state;
}

/** The answer, or an error when someone waited long enough for it. The command itself goes on. */
function soon<T>(answer: Promise<T>): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error("The store does not answer.")), ANSWER_MS);
  return Promise.race([answer, late.promise]).finally(() => clearTimeout(timer));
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
