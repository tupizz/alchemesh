/** The hours of a day that shared scenes are connected. What can go wrong: they have no end, one address takes them all, or somebody loses what they wrote. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { newKey } from "../../src/room/key.ts";
import { Closed, FULL_DAY } from "../../src/room/protocol.ts";
import { Hub } from "../../src/room/server/hub.ts";
import { createRoom } from "../../src/room/server/rooms.ts";
import { MemoryStore, type RoomStore } from "../../src/room/server/store.ts";
import { closeAll, makeRoom, until, Visitor } from "../fakes/people.ts";

after(closeAll);
const HOUR = 3600;
const today = () => new Date().toISOString().slice(0, 10);
/** Adds to what the servers wrote on this day, for everybody or for one address. */
const use = async (store: RoomStore, hours: number, who = "all") => (await store.add(`${today()}:scenes`, 100, { [`${who} seconds`]: hours * HOUR }))[`${who} seconds`];
const nobody = () => crypto.randomUUID();
const newScene = (address: string) => new Request("https://x.test/api/rooms", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-real-ip": address }, body: JSON.stringify({ script: "seat = 1\n" }) });
/** Servers that never counted today and share a store. */
const serversOf = (store: RoomStore, many = 2) => Array.from({ length: many }, () => new Hub(new Proxy(store, { get: (_, name) => (store[name as keyof RoomStore] as (...args: never[]) => unknown).bind(store) })));

test("near the end of the hours nobody new gets in, and who works together goes on, also after the connection changes", async () => {
  const store = new MemoryStore();
  const [before, now] = serversOf(store);
  const key = newKey();
  await makeRoom(before, key, "seat = 1\n");
  const [ana, ben] = [await Visitor.enter(before, key, undefined, nobody()), await Visitor.enter(before, key, undefined, nobody())];
  await use(store, 200);
  const late = await Visitor.enter(now, key, undefined, nobody());
  assert.deepEqual([late.closed, late.reason], [Closed.Busy, "day"]);
  const refused = await createRoom(newScene(nobody()), now.store, {});
  assert.deepEqual([refused.status, (await refused.json()).message], [429, FULL_DAY]);

  ana.write(0, "leg = 2\n");
  await until(() => ben.text === "leg = 2\nseat = 1\n", "the change of Ana");
  await ana.drop();
  const again = await Visitor.enter(now, key, ana, nobody());
  assert.equal(again.closed, null);
  again.write(0, "top = 3\n");
  await until(() => ben.text.startsWith("top = 3\n"), "her change after she came back");
});

test("at the end of the hours nobody is thrown out, and who comes back later keeps what they wrote", async () => {
  const store = new MemoryStore();
  const [before, now] = serversOf(store);
  const key = newKey();
  await makeRoom(before, key, "seat = 1\n");
  const [ana, ben] = [await Visitor.enter(before, key, undefined, nobody()), await Visitor.enter(before, key, undefined, nobody())];
  await use(store, 235);
  // This makes every server know it that asks.
  assert.equal((await Visitor.enter(now, key, undefined, nobody())).closed, Closed.Busy);
  ana.write(0, "leg = 2\n");
  await until(() => ben.text === "leg = 2\nseat = 1\n", "the change of Ana");
  assert.deepEqual([ana.closed, ben.closed], [null, null]);
  await ana.drop();
  ana.write(0, "top = 3\n");
  const again = await Visitor.enter(now, key, ana, nobody());
  assert.deepEqual([again.closed, again.reason], [Closed.Busy, "day"]);
  assert.equal(again.text, "top = 3\nleg = 2\nseat = 1\n");
});

test("one address stops after its part, and the scenes of others go on", async () => {
  const store = new MemoryStore();
  const [hub] = serversOf(store);
  const key = newKey();
  await makeRoom(hub, key, "seat = 1\n");
  const [greedy, second, third] = [nobody(), nobody(), nobody()];
  // Three such addresses leave some of the day to everybody else.
  for (const who of [greedy, second, third]) for (const whose of [who, "all"]) await use(store, 48, whose);
  const one = await Visitor.enter(hub, key, undefined, greedy);
  assert.deepEqual([one.closed, one.reason], [Closed.Busy, ""]);
  assert.equal((await createRoom(newScene(nobody()), hub.store, {})).status, 200);
  assert.equal((await Visitor.enter(hub, key, undefined, nobody())).closed, null);
});

test("every second of a connection counts, and twelve people behind one address work together for almost four hours", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 0, 1, 8) });
  const store = new MemoryStore();
  const [hub, other] = serversOf(store);
  const key = newKey();
  await makeRoom(hub, key, "seat = 1\n");
  const office = nobody();
  let people = await Promise.all(Array.from({ length: 12 }, () => Visitor.enter(hub, key, undefined, office)));
  // A connection lasts five minutes.
  for (let minutes = 0; minutes < 230; minutes += 5) {
    t.mock.timers.tick(5 * 60_000);
    for (const one of people) await one.drop();
    people = await Promise.all(people.map((one) => Visitor.enter(hub, key, one, office)));
    assert.deepEqual(people.map(({ closed }) => closed), Array(12).fill(null), `after ${minutes} minutes`);
  }
  // The server wrote it by itself, but for the last half hour.
  const counted = (await use(store, 0, office)) / HOUR;
  assert.ok(counted >= 45.4 && counted <= 46.2, `${counted} hours`);
  assert.equal(await use(store, 0), counted * HOUR);
  t.mock.timers.tick(15 * 60_000);
  for (const one of people) await one.drop();
  assert.equal((await Visitor.enter(hub, key, people[0], office)).closed, Closed.Busy);
  assert.equal((await Visitor.enter(other, key, undefined, nobody())).closed, null);
  t.mock.timers.tick(16 * 3_600_000);
  assert.equal((await Visitor.enter(hub, key, undefined, office)).closed, null, "the next day");
});

for (const when of ["from the start", "later"])
  test(`when the hours cannot be counted ${when} people still get in`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 0, 1, 8) });
    const store = new MemoryStore();
    const add = store.add.bind(store);
    let isBroken = when !== "later";
    let failed = 0;
    store.add = (...args) => (isBroken ? (failed++, Promise.reject(Error("out of memory"))) : add(...args));
    const [hub] = serversOf(store);
    const key = newKey();
    await makeRoom(hub, key, "seat = 1\n");
    const first = await Visitor.enter(hub, key, undefined, nobody());
    isBroken = true;
    // After this long the server writes what it counted.
    t.mock.timers.tick(HOUR * 1000);
    await first.drop();
    await until(() => failed > 0, "the store to refuse");
    for (let i = 0; i < 2; i++) assert.equal((await Visitor.enter(hub, key, undefined, nobody())).closed, null);
  });

test("a page from before this change that comes back near the end is told in the way that it knows", async () => {
  const store = new MemoryStore();
  const [hub] = serversOf(store);
  const key = newKey();
  await makeRoom(hub, key, "seat = 1\n");
  await use(store, 200);
  assert.equal((await Visitor.enter(hub, key, undefined, nobody(), false)).closed, Closed.Busy);
});
