/** What app/privacy/page.tsx says about the server. If one of these changes, the page has to change too. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import { type Key, newKey, roomOf } from "../../src/room/key.ts";
import { Closed, LEFT, LIMITS } from "../../src/room/protocol.ts";
import { Hub } from "../../src/room/server/hub.ts";
import { createRoom } from "../../src/room/server/rooms.ts";
import { MemoryStore } from "../../src/room/server/store.ts";
import { closeAll, makeRoom, Visitor } from "../fakes/people.ts";

after(closeAll);

const from = (address: string) =>
  new Request("https://alchemesh.test/api/rooms", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-real-ip": address }, body: JSON.stringify({ script: "" }) });

test("whoever reads the counters of new rooms cannot find out an address", async (t) => {
  const store = new MemoryStore();
  const count = t.mock.method(store, "count");
  await createRoom(from("203.0.113.7"), store, { REDIS_URL: "redis://:a-password@store" });
  const [name] = count.mock.calls[0].arguments;
  const hour = new Date().toISOString().slice(0, 13);
  assert.doesNotMatch(name, /203\.0\.113\.7/);
  // There are only four billion addresses, so anyone could try them all if nothing secret went in.
  for (const guess of [`${hour} 203.0.113.7`, `${hour}  203.0.113.7`]) assert.ok(!name.includes(createHash("sha256").update(guess).digest("hex").slice(0, 32)));
});

test("one home with many IPv6 addresses makes as many rooms as one with a single address", async () => {
  const store = new MemoryStore();
  const statuses = [];
  for (let i = 0; i < 31; i++) statuses.push((await createRoom(from(`2001:db8:1:2::${i.toString(16)}`), store)).status);
  assert.deepEqual(statuses.slice(29), [200, 429]);
});

test("a room keeps the script and nothing about the people", async (t) => {
  const store = new MemoryStore();
  const kept: Uint8Array[] = [];
  t.mock.method(store, "append", async (_: string, change: Uint8Array) => (kept.push(change), "kept" as const));
  const key = newKey();
  const hub = new Hub(store);
  await makeRoom(hub, key, "seat\n");
  const ana = await Visitor.enter(hub, key);
  ana.appear("Ana Banana");
  ana.write(0, "a ");
  await ana.drop(LEFT);
  const text = Buffer.concat(kept).toString("latin1");
  assert.match(text, /a /);
  assert.doesNotMatch(text, /Banana/);
});

test("a room is gone when nobody used it for as long as the page says", async () => {
  let now = 0;
  const [roomy, scarce] = [new MemoryStore({ now: () => now }), new MemoryStore({ now: () => now, space: { roomy: 0, toMake: 10_000, toWrite: 10_000 } })];
  const [changed, untouched] = [newKey(), newKey()];
  for (const store of [roomy, scarce]) for (const key of [changed, untouched]) await makeRoom(new Hub(store), key, "seat\n");
  for (const store of [roomy, scarce]) {
    const ana = await Visitor.enter(new Hub(store), changed);
    ana.write(0, "a ");
    await ana.drop(LEFT);
  }
  const closed = async (store: MemoryStore, key: Key) => {
    const visitor = await Visitor.enter(new Hub(store), key);
    await visitor.drop(LEFT);
    return visitor.closed;
  };
  now = LIMITS.daysUnchanged * 86_400_000 + 1;
  assert.equal(await closed(scarce, untouched), Closed.Missing);
  for (const [store, key] of [[scarce, changed], [roomy, changed], [roomy, untouched]] as const) assert.notEqual(await closed(store, key), Closed.Missing);
  now += LIMITS.daysUnused * 86_400_000 + 1;
  for (const [store, key] of [[scarce, changed], [roomy, changed], [roomy, untouched]] as const) assert.equal(await closed(store, key), Closed.Missing);
});

test("a room that someone deletes is not kept anywhere", async () => {
  const store = new MemoryStore();
  const key = newKey();
  const hub = new Hub(store);
  await makeRoom(hub, key, "seat\n");
  const ana = await Visitor.enter(hub, key);
  ana.write(0, "a ");
  ana.delete();
  await ana.drop(LEFT);
  assert.equal(await store.load(await roomOf(key)), null);
});
