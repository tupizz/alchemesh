/** The same promises for every store. The room depends on nothing else about it. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { applyUpdate, Doc, mergeUpdates } from "yjs";
import { firstState, scriptOf } from "../../src/room/script.ts";
import { RedisStore } from "../../src/room/server/redis-store.ts";
import { MemoryStore, type RoomStore } from "../../src/room/server/store.ts";
import { until } from "../fakes/people.ts";
import { type LocalRedis, startRedis } from "../fakes/redis.ts";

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

function contract(name: string, open: () => { one: RoomStore; two: RoomStore } | null) {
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
      assert.equal(await one.append(room(), firstState("x")), false);
    });

    test("what one server appends, another one loads, in order", async (t) => {
      const { one, two } = stores(t) ?? {};
      if (!one || !two) return;
      const id = room();
      const start = firstState("a");
      const write = writer(start);
      await one.create(id, start);
      assert.equal(await one.append(id, write("b")), true);
      assert.equal(await two.append(id, write("c")), true);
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

    test("a counter counts for everyone", async (t) => {
      const { one, two } = stores(t) ?? {};
      if (!one || !two) return;
      const name = room();
      assert.equal(await one.count(name, 60), 1);
      assert.equal(await two.count(name, 60), 2);
    });
  });
}

const memory = new MemoryStore();
contract("memory", () => ({ one: memory, two: memory }));

let redis: LocalRedis | null = null;
let pair: { one: RedisStore; two: RedisStore } | null = null;
before(async () => {
  redis = await startRedis(6399);
  if (!redis && process.env.CI) throw new Error("CI must test the Redis store.");
  if (redis) pair = { one: new RedisStore(redis.url, "test"), two: new RedisStore(redis.url, "test", 7) };
});
after(async () => {
  pair?.one.close();
  pair?.two.close();
  await redis?.stop();
});
contract("Redis", () => pair);

test("a room is deleted 30 days after someone used it last", async () => {
  let now = 0;
  const day = 86_400_000;
  const store = new MemoryStore(() => now);
  await store.create("room", firstState("a"));
  now = 29 * day;
  assert.ok(await store.load("room"));
  now = 58 * day;
  assert.ok(await store.load("room"));
  now = 88 * day;
  assert.equal(await store.load("room"), null);
});

test("Redis deletes a room after 30 days, and starts again when someone uses it", async (t) => {
  if (!redis || !pair) return t.skip("There is no Redis here.");
  const { Redis } = await import("ioredis");
  const look = new Redis(redis.url);
  const keys = ["changes", "version"].map((what) => `test:room:old:${what}`);
  await pair.one.create("old", firstState("a"));
  for (const key of keys) assert.ok((await look.ttl(key)) > 29 * 86_400, key);
  for (const key of keys) await look.expire(key, 60);
  await pair.one.load("old");
  for (const key of keys) assert.ok((await look.ttl(key)) > 29 * 86_400, key);
  look.disconnect();
});

test("changes of one server become one, so that a room opens fast", async (t) => {
  if (!redis || !pair) return t.skip("There is no Redis here.");
  const start = firstState("");
  const write = writer(start);
  await pair.two.create("long", start);
  for (let i = 0; i < 50; i++) await pair.two.append("long", write("x"));
  const kept = (await pair.two.load("long"))!;
  assert.ok(kept.length <= 8, `${kept.length} changes are kept`);
  assert.equal(read(kept), "x".repeat(50));
});
