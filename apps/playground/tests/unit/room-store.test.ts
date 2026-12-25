/** The same promises for every store. The room depends on nothing else about it. */
import assert from "node:assert/strict";
import { after, before, describe, mock, test, type TestContext } from "node:test";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, mergeUpdates } from "yjs";
import { firstState, scriptOf } from "../../src/room/script.ts";
import { type RedisOptions, RedisStore } from "../../src/room/server/redis-store.ts";
import { MemoryStore, type RoomStore } from "../../src/room/server/store.ts";
import { until } from "../fakes/people.ts";
import { type Line, type LocalRedis, startLine, startRedis } from "../fakes/redis.ts";

const read = (changes: Uint8Array[] | null) => {
  const doc = new Doc();
  applyUpdate(doc, mergeUpdates(changes!));
  return scriptOf(doc).toString();
};

/** A doc that hands over each of its changes. */
function writer(start: Uint8Array) {
  const doc = new Doc();
  applyUpdate(doc, start);
  return (text: string): Uint8Array => {
    let change: Uint8Array;
    doc.once("update", (update: Uint8Array) => (change = update));
    scriptOf(doc).insert(scriptOf(doc).length, text);
    return change!;
  };
}

/** `small` has space for two rooms of 1000 bytes to be made, and for a little more to be written. It is never roomy. */
function contract(name: string, open: () => { one: RoomStore; two: RoomStore; small: () => RoomStore } | null) {
  describe(name, () => {
    const stores = (t: { skip: (why: string) => void }) => {
      const opened = open();
      if (!opened) t.skip("There is no Redis here.");
      return opened;
    };
    const room = () => crypto.randomUUID();

    test("a room that nobody made is not there", async (t) => {
      const { one } = stores(t) ?? {};
      if (!one) return;
      assert.equal(await one.load(room()), null);
      assert.equal(await one.append(room(), firstState("x")), "missing");
    });

    test("a room that is made twice, because nobody heard the first answer, is there once", async (t) => {
      const { one } = stores(t) ?? {};
      if (!one) return;
      const id = room();
      for (let i = 0; i < 2; i++) assert.equal(await one.create(id, firstState("a")), true);
      assert.equal((await one.load(id))!.length, 1);
    });

    test("what one server appends, another one loads, in order", async (t) => {
      const { one, two } = stores(t) ?? {};
      if (!one || !two) return;
      const id = room();
      const start = firstState("a");
      const write = writer(start);
      await one.create(id, start);
      assert.equal(await one.append(id, write("b")), "kept");
      assert.equal(await two.append(id, write("c")), "kept");
      assert.equal(read(await two.load(id)), "abc");
    });

    test("hundreds of changes from two servers at once are all there", async (t) => {
      const { one, two } = stores(t) ?? {};
      if (!one || !two) return;
      const id = room();
      const start = firstState("");
      await one.create(id, start);
      const [a, b] = [writer(start), writer(start)];
      await Promise.all(Array.from({ length: 150 }, () => [one.append(id, a("a")), two.append(id, b("b"))]).flat());
      const text = read(await one.load(id));
      assert.equal(text.length, 300);
      assert.equal(text.replaceAll("b", ""), "a".repeat(150));
    });

    test("every listener of a room hears it, and nobody else", async (t) => {
      const { one, two } = stores(t) ?? {};
      if (!one || !two) return;
      const [id, other] = [room(), room()];
      const heard: string[] = [];
      const hear = (who: string) => ({ heard: (message: Uint8Array) => heard.push(`${who} ${message.join()}`), missed: () => {} });
      const stop = await one.listen(id, hear("one"));
      await two.listen(id, hear("two"));
      await two.listen(other, hear("other"));
      assert.equal(await one.tell(id, new Uint8Array([1, 200, 0])), 2);
      await until(() => heard.length === 2, "both listeners");
      assert.deepEqual(heard.sort(), ["one 1,200,0", "two 1,200,0"]);
      await stop();
      assert.equal(await one.tell(id, new Uint8Array([2])), 1);
    });

    test("when the space for rooms is used up nobody makes another one, and whoever is in one goes on", async (t) => {
      const small = stores(t)?.small();
      if (!small) return;
      const start = firstState("x".repeat(1000));
      const [first, second, third] = [room(), room(), room()];
      assert.equal(await small.create(first, start), true);
      assert.equal(await small.create(second, start), true);
      assert.equal(await small.create(third, start), false);
      assert.equal(await small.load(third), null);
      assert.equal(await small.append(first, writer(start)("y")), "kept");
      assert.equal(read(await small.load(first)).length, 1001);
      await small.delete(second);
      await small.delete(first);
      assert.equal(await small.create(third, start), true, "a deleted room gives its space back");
    });

    test("rooms that grow do not take the space that is kept for everything else", async (t) => {
      const small = stores(t)?.small();
      if (!small) return;
      const start = firstState("");
      const id = room();
      await small.create(id, start);
      const write = writer(start);
      const answers = [];
      for (let i = 0; i < 40; i++) answers.push(await small.append(id, write("x".repeat(1000))));
      assert.equal(answers[0], "kept");
      assert.equal(answers.at(-1), "full");
      assert.equal(read(await small.load(id)).length, answers.filter((answer) => answer === "kept").length * 1000);
    });

    test("a deleted room is gone for everyone, and what arrives late does not bring it back", async (t) => {
      const { one, two } = stores(t) ?? {};
      if (!one || !two) return;
      const id = room();
      const start = firstState("a");
      const write = writer(start);
      await one.create(id, start);
      await two.append(id, write("b"));
      await one.delete(id);
      assert.equal(await one.load(id), null);
      assert.equal(await two.append(id, write("c")), "missing");
      assert.equal(await two.load(id), null);
    });

    test("a counter counts for everyone", async (t) => {
      const { one, two } = stores(t) ?? {};
      if (!one || !two) return;
      const name = room();
      assert.equal(await one.count(name, 60), 1);
      assert.equal(await two.count(name, 60), 2);
    });
  });
}

const SMALL = { roomy: 0, toMake: 4_000, toWrite: 60_000 };
const memory = new MemoryStore();
contract("memory", () => ({ one: memory, two: memory, small: () => new MemoryStore({ space: { roomy: 0, toMake: 2_500, toWrite: 6_000 } }) }));

let redis: LocalRedis | null = null;
let pair: { one: RedisStore; two: RedisStore; small: () => RedisStore } | null = null;
const opened: RedisStore[] = [];
/** Stores with the same ledger share their space. */
const openStore = (options: RedisOptions) => {
  const store = new RedisStore(redis!.url, "test", options);
  opened.push(store);
  return store;
};
before(async () => {
  redis = await startRedis();
  if (!redis && process.env.CI) throw new Error("CI must test the Redis store.");
  const ledger = crypto.randomUUID();
  if (redis) pair = { one: openStore({ ledger }), two: openStore({ ledger, mostChanges: 7 }), small: () => openStore({ ledger: crypto.randomUUID(), space: SMALL }) };
});
after(async () => {
  for (const store of opened) store.close();
  await redis?.stop();
});
contract("Redis", () => pair);

const DAY = 86_400_000;

for (const isChanged of [true, false]) {
  test(`a room that ${isChanged ? "someone" : "nobody"} changed is deleted 30 days after someone used it last`, async () => {
    let now = 0;
    const store = new MemoryStore({ now: () => now });
    const start = firstState("a");
    await store.create("room", start);
    if (isChanged) await store.append("room", writer(start)("b"));
    now = 29 * DAY;
    assert.ok(await store.load("room"));
    now = 58 * DAY;
    assert.ok(await store.load("room"));
    now = 88 * DAY;
    assert.equal(await store.load("room"), null);
  });
}

test("with little space left, a room that nobody changed is deleted a day after someone used it last, and gives its space back", async () => {
  let now = 0;
  const store = new MemoryStore({ now: () => now, space: { roomy: 0, toMake: 1_500, toWrite: 1_500 } });
  const start = firstState("x".repeat(1000));
  await store.create("room", start);
  now = 0.9 * DAY;
  assert.ok(await store.load("room"));
  now = 1.8 * DAY;
  assert.ok(await store.load("room"));
  assert.equal(await store.create("another", start), false);
  now = 2.9 * DAY;
  assert.equal(await store.load("room"), null);
  assert.equal(await store.create("another", start), true);
});

test("a visit never takes days away from a room, also when the space got scarce since it was made", async () => {
  let now = 0;
  const store = new MemoryStore({ now: () => now, space: { roomy: 1_500, toMake: 5_000, toWrite: 5_000 } });
  const start = firstState("x".repeat(1000));
  await store.create("early", start);
  await store.create("second", start);
  await store.create("late", start);
  assert.ok(await store.load("early"));
  now = 2 * DAY;
  assert.equal(await store.load("late"), null);
  assert.ok(await store.load("early"));
});

test("Redis keeps a room for 30 days from its last use, or for a day when nobody changed it and the space is scarce", async (t) => {
  if (!redis) return t.skip("There is no Redis here.");
  const { Redis } = await import("ioredis");
  const look = new Redis(redis.url);
  t.after(() => look.disconnect());
  const start = firstState("x".repeat(1000));
  // Each room takes about 1500 bytes, so the second one is made when the space is not roomy any more.
  const ledger = crypto.randomUUID();
  const store = openStore({ ledger, space: { roomy: 1_000, toMake: 100_000, toWrite: 100_000 } });
  const keys = (id: string) => ["changes", "version"].map((what) => `test:room:${id}:${what}`);
  const lives = async (id: string) => {
    const [changes, version] = await Promise.all(keys(id).map(async (key) => Math.round((await look.ttl(key)) / 86_400)));
    const until = Number(await look.zscore(`${ledger}:until`, `test:room:${id}`));
    return { changes, version, ledger: Math.round((until - Date.now()) / DAY) };
  };
  /** As if most of its time went by. */
  const age = async (id: string) => {
    for (const key of keys(id)) await look.expire(key, 60);
    await look.zadd(`${ledger}:until`, Date.now() + 60_000, `test:room:${id}`);
  };
  const [early, late] = [crypto.randomUUID(), crypto.randomUUID()];
  await store.create(early, start);
  await store.create(late, start);
  assert.deepEqual([(await lives(early)).changes, (await lives(late)).changes], [30, 1]);
  await store.load(early);
  assert.deepEqual([(await lives(early)).changes, (await lives(early)).ledger], [30, 30], "a visit takes nothing away");
  await age(early);
  await store.load(early);
  assert.deepEqual([(await lives(early)).changes, (await lives(early)).ledger], [1, 1]);
  await store.append(late, writer(start)("b"));
  assert.deepEqual(await lives(late), { changes: 30, version: 30, ledger: 30 });
  await age(late);
  await store.load(late);
  assert.deepEqual(await lives(late), { changes: 30, version: 30, ledger: 30 });
  await store.delete(late);
  await age(early);
  await store.delete(early);
  await store.create(early, start);
  assert.equal((await lives(early)).changes, 30, "with space again");
});

describe("when the way to Redis fails", { concurrency: true }, () => {
  before(() => mock.method(console, "error", () => {}));
  after(() => mock.restoreAll());

  /** A store with a way of its own to Redis, and one that always reaches it. */
  const world = async (t: TestContext): Promise<{ line: Line; store: RedisStore; other: RedisStore; ledger: string } | null> => {
    if (!redis) return (t.skip("There is no Redis here."), null);
    const line = await startLine(redis.url);
    const ledger = crypto.randomUUID();
    const store = new RedisStore(line.url, "test", { ledger });
    t.after(async () => {
      store.close();
      await line.stop();
    });
    return { line, store, other: openStore({ ledger }), ledger };
  };
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const deaf = { heard: () => {}, missed: () => {} };

  test("nobody waits long for a Redis that is silent, and what was written, deleted or told is done when it speaks again", async (t) => {
    const { line, store, other } = (await world(t)) ?? {};
    if (!line || !store || !other) return;
    const [written, deleted, made] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const start = firstState("a");
    for (const id of [written, deleted]) await other.create(id, start);
    line.hush();
    const began = performance.now();
    const asked: Promise<unknown>[] = [store.create(made, start), store.load(written), store.count(made, 60), store.listen(made, deaf)];
    const done = Promise.allSettled([store.append(written, writer(start)("b")), store.delete(deleted), store.tell(written, new Uint8Array([1]))]);
    const answers = await Promise.race([Promise.allSettled(asked), wait(9_000).then(() => null)]);
    assert.ok(answers, "something still waits after 9 seconds");
    assert.deepEqual(answers.map(({ status }) => status), asked.map(() => "rejected"));
    assert.ok(performance.now() - began < 9_000);
    line.speak();
    assert.deepEqual(await done, [
      { status: "fulfilled", value: "kept" },
      { status: "fulfilled", value: undefined },
      { status: "fulfilled", value: 0 },
    ]);
    assert.equal(read(await other.load(written)), "ab");
    assert.equal(await other.load(deleted), null);
    assert.equal(await other.load(made), null, "nobody has the link to it");
  });

  test("a change that waits for Redis takes its space once, and the ledger knows it", async (t) => {
    const { line, store, other, ledger } = (await world(t)) ?? {};
    if (!redis || !line || !store || !other || !ledger) return;
    const { Redis } = await import("ioredis");
    const look = new Redis(redis.url);
    t.after(() => look.disconnect());
    const id = crypto.randomUUID();
    const start = firstState("x".repeat(60_000));
    await store.create(id, start);
    const write = writer(start);
    await store.append(id, write("y"));
    line.hush();
    const change = write("z".repeat(39_000));
    // The room tries again when this fails.
    const save = (): Promise<unknown> => store.append(id, change).catch(save);
    const saved = save();
    await wait(6_000);
    line.speak();
    await saved;
    await wait(500);
    const kept = Buffer.concat((await other.load(id))!).length;
    assert.equal(read(await other.load(id)).length, 99_001);
    assert.ok(kept < 100_000, `${kept} bytes for 99,001 letters`);
    assert.ok(kept <= Number(await look.hget(`${ledger}:bytes`, `test:room:${id}`)));
  });

  test("a connection that died without a word is replaced while people wait, and one that only listens is left alone", async (t) => {
    const { line, store, other } = (await world(t)) ?? {};
    if (!line || !store || !other) return;
    const [id, next] = [crypto.randomUUID(), crypto.randomUUID()];
    await store.create(id, firstState("a"));
    const heard: string[] = [];
    await store.listen(id, { ...deaf, heard: (message) => heard.push(message.join()) });
    const { connections } = line;
    const before = connections();
    await wait(3_000);
    await other.tell(id, new Uint8Array([1]));
    await until(() => heard.length === 1, "the message after a long silence");
    assert.equal(connections(), before);
    line.strand();
    await store.listen(next, deaf);
    assert.equal(read(await store.load(id)), "a");
    await other.tell(id, new Uint8Array([2]));
    await until(() => heard.length === 2, "the message after the new connection");
  });
});

test("a room that Redis deleted by itself gives its space back", async (t) => {
  if (!redis) return t.skip("There is no Redis here.");
  const { Redis } = await import("ioredis");
  const look = new Redis(redis.url);
  t.after(() => look.disconnect());
  const ledger = crypto.randomUUID();
  const small = openStore({ ledger, space: SMALL });
  const start = firstState("x".repeat(1000));
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  for (const id of ids) assert.equal(await small.create(id, start), true);
  assert.equal(await small.create(crypto.randomUUID(), start), false);
  // A day goes by.
  for (const id of ids) {
    await look.del(`test:room:${id}:changes`);
    await look.zadd(`${ledger}:until`, Date.now() - 1000, `test:room:${id}`);
  }
  assert.equal(await small.create(crypto.randomUUID(), start), true);
});

test("a room that is deleted while another server makes it small does not come back", async (t) => {
  if (!redis || !pair) return t.skip("There is no Redis here.");
  const { Redis } = await import("ioredis");
  const look = new Redis(redis.url);
  t.after(() => look.disconnect());
  const ledger = crypto.randomUUID();
  const [one, two] = [openStore({ ledger }), openStore({ ledger })];
  const id = crypto.randomUUID();
  const start = firstState("a");
  await one.create(id, start);
  const send = Redis.prototype.eval;
  let wasDeleted = false;
  t.mock.method(Redis.prototype, "eval", async function (this: InstanceType<typeof Redis>, ...args: Parameters<typeof send>) {
    // The second server has its space, and has not written yet.
    if (!wasDeleted && String(args[0]).includes("LTRIM")) {
      wasDeleted = true;
      await one.delete(id);
    }
    return send.apply(this, args);
  } as typeof send);
  assert.equal(await two.append(id, writer(start)("b")), "missing");
  assert.ok(wasDeleted);
  assert.deepEqual(await look.keys(`test:room:${id}:*`), []);
  assert.equal(await look.get(`${ledger}:sum`), "0");
  assert.equal(await one.load(id), null);
});

test("a room is still measured after a delete that failed in the middle of a write", async (t) => {
  if (!redis || !pair) return t.skip("There is no Redis here.");
  const { Redis } = await import("ioredis");
  const small = openStore({ ledger: crypto.randomUUID(), space: SMALL });
  const id = crypto.randomUUID();
  const start = firstState("");
  await small.create(id, start);
  const write = writer(start);
  assert.equal(await small.append(id, write("a")), "kept");
  const push = Redis.prototype.rpushx;
  const during = t.mock.method(Redis.prototype, "rpushx", async function (this: InstanceType<typeof Redis>, ...args: Parameters<typeof push>) {
    const fails = t.mock.method(Redis.prototype, "eval", async () => {
      throw new Error("out of reach");
    });
    await assert.rejects(small.delete(id));
    fails.mock.restore();
    return push.apply(this, args);
  } as typeof push);
  assert.equal(await small.append(id, write("b")), "kept");
  during.mock.restore();
  const answers = [];
  for (let i = 0; i < 60; i++) answers.push(await small.append(id, write("x".repeat(1000))));
  assert.equal(answers.at(-1), "full");
});

test("text that was deleted does not stay in Redis when the room is made small again", async (t) => {
  if (!redis || !pair) return t.skip("There is no Redis here.");
  const id = crypto.randomUUID();
  const doc = new Doc();
  applyUpdate(doc, firstState(""));
  await pair.two.create(id, encodeStateAsUpdate(doc));
  for (let i = 0; i < 30; i++) {
    const before = encodeStateVector(doc);
    scriptOf(doc).delete(0, scriptOf(doc).length);
    scriptOf(doc).insert(0, String(i % 10).repeat(5000));
    await pair.two.append(id, encodeStateAsUpdate(doc, before));
  }
  const kept = (await pair.two.load(id))!;
  assert.equal(read(kept), "9".repeat(5000));
  assert.ok(Buffer.concat(kept).length < 60_000, `${Buffer.concat(kept).length} bytes for 5000 letters`);
});

test("changes of one server become one, so that a room opens fast", async (t) => {
  if (!redis || !pair) return t.skip("There is no Redis here.");
  const start = firstState("");
  const write = writer(start);
  const id = crypto.randomUUID();
  await pair.two.create(id, start);
  for (let i = 0; i < 50; i++) await pair.two.append(id, write("x"));
  const kept = (await pair.two.load(id))!;
  assert.ok(kept.length <= 8, `${kept.length} changes are kept`);
  assert.equal(read(kept), "x".repeat(50));
});
