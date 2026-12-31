/**
 * What one internet address may use of the store. The store here counts what it is asked, and Redis is a real one.
 * People first: a class behind one address, a phone that loses its connection, and somebody who reloads all the time.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { toEvents, toServerSentEvent } from "../../src/agent/replay.ts";
import { allowanceOf, Counters, here } from "../../src/allowance.ts";
import { newKey } from "../../src/room/key.ts";
import { Closed, Kind, LEFT, LIMITS } from "../../src/room/protocol.ts";
import { Hub } from "../../src/room/server/hub.ts";
import { RedisStore } from "../../src/room/server/redis-store.ts";
import { createRoom } from "../../src/room/server/rooms.ts";
import { MemoryStore, type RoomStore } from "../../src/room/server/store.ts";
import { trial } from "../../src/trial/trial.ts";
import { visitor } from "../../src/visitor.ts";
import { closeAll, makeRoom, Visitor } from "../fakes/people.ts";
import { type LocalRedis, startBill, startRedis } from "../fakes/redis.ts";
import { FakeStore } from "../fakes/store.ts";

let redis: LocalRedis | null = null;
before(async () => {
  redis = await startRedis();
  if (!redis && process.env.CI) throw new Error("CI must test this on Redis.");
});
after(async () => {
  await closeAll();
  await redis?.stop();
});

let last = 0;
/** Every test is somebody else, because the server remembers for a day. */
const nobody = () => `198.51.100.${++last}`;
const codeOf = (address: string) => visitor(address, "", "");
const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

/** A store that says how often it was asked. */
function counted(inner: RoomStore = new MemoryStore()) {
  const asked: string[] = [];
  const store = new Proxy(inner, { get: (_, name) => (...args: never[]) => (asked.push(String(name)), (inner[name as keyof RoomStore] as (...args: never[]) => unknown).apply(inner, args)) });
  return { store, asked };
}

const newScene = (address: string, script = "seat = 1") => new Request("https://x.test/api/rooms", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-real-ip": address }, body: JSON.stringify({ script }) });

test("who made too many scenes in an hour is refused without the store, and somebody else is not", async () => {
  const { store, asked } = counted();
  const me = nobody();
  const statuses: number[] = [];
  for (let i = 0; i < 31; i++) statuses.push((await createRoom(newScene(me), store, {})).status);
  assert.deepEqual(statuses, [...Array(30).fill(200), 429]);
  asked.length = 0;
  for (let i = 0; i < 100; i++) assert.equal((await createRoom(newScene(me), store, {})).status, 429);
  assert.deepEqual(asked, []);
  assert.equal((await createRoom(newScene(nobody()), store, {})).status, 200);
});

const HOUR_MS = 3_600_000;

test("one address cannot fill the space of all scenes with new ones, and hears that the next day is another one", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 0, 1) });
  const { store, asked } = counted();
  const me = nobody();
  let made = 0;
  let answer = new Response();
  for (let hour = 0; hour < 23; hour++) {
    for (let i = 0; i < 30; i++) {
      answer = await createRoom(newScene(me, "x".repeat(LIMITS.script)), store, {});
      if (answer.status === 200) made++;
    }
    t.mock.timers.tick(HOUR_MS);
  }
  t.diagnostic(`${made} scenes of 100 KB`);
  assert.ok(made >= 190 && made <= 201, `${made}`);
  assert.deepEqual([answer.status, (await answer.json()).message], [429, "Too many new scenes today. Try again tomorrow."]);
  asked.length = 0;
  assert.equal((await createRoom(newScene(me), store, {})).status, 429);
  assert.deepEqual(asked, []);
  assert.equal((await createRoom(newScene(nobody()), store, {})).status, 200);
  t.mock.timers.tick(HOUR_MS + 1);
  assert.equal((await createRoom(newScene(me), store, {})).status, 200);
});

test("one address cannot fill the space of all scenes with changes, and a class of thirty is far from it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.UTC(2030, 0, 1) });
  const hub = new Hub(new MemoryStore());
  /** Each of these people writes in a scene of their own, and starts a new one when the text is full. */
  const work = async (address: string, people: number, words: number, saves: number) => {
    let bytes = 0;
    let visitors: Visitor[] = [];
    for (let save = 0; save < saves; save++) {
      if (save % Math.floor(90_000 / words) === 0) {
        visitors = [];
        for (let i = 0; i < people; i++) {
          const key = newKey();
          await makeRoom(hub, key, "seat = 1\n");
          visitors.push(await Visitor.enter(hub, key, undefined, address));
        }
      }
      if (visitors.some(({ closed }) => closed === Closed.Busy)) return { bytes, isStopped: true };
      for (const one of visitors) one.write(0, "x".repeat(words));
      bytes += people * words;
      t.mock.timers.tick(3000);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    }
    return { bytes, isStopped: false };
  };
  const stranger = await work(nobody(), 5, 45_000, 300);
  t.diagnostic(`${stranger.bytes / 1e6} MB`);
  assert.ok(stranger.isStopped && stranger.bytes >= 20e6 && stranger.bytes < 21e6, JSON.stringify(stranger));
  assert.deepEqual(await work(nobody(), 30, 1000, 45), { bytes: 1_350_000, isStopped: false });
});

test("who has no free message left is refused without the store until the next day", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 0, 1, 22) });
  const fake = new FakeStore();
  let asked = 0;
  const me = nobody();
  const send = () =>
    trial(
      new Request("https://x.test/", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-real-ip": me }, body: JSON.stringify({ messages: [{ role: "user", content: "A stool" }] }) }),
      { NEXT_PUBLIC_FREE_TRIAL: "on", KV_REST_API_URL: "https://store.test", KV_REST_API_TOKEN: "x", FREE_TRIAL_PER_PERSON: "1" },
      {
        token: "x",
        reference: async () => "R",
        after: () => {},
        fetch: (async (url: string, init: RequestInit) => {
          if (!String(url).startsWith("https://store.test")) return new Response([...toEvents({ blocks: [{ text: "Hello." }] }, "1", { characters: 5, every: 0, pause: 0 }, { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 10 })].map(({ event }) => toServerSentEvent(event)).join(""), { headers: { "content-type": "text/event-stream" } });
          asked++;
          return Response.json(fake.pipeline(String(init.body)));
        }) as never,
      },
    );
  const first = await send();
  await first.text();
  assert.equal(first.status, 200);
  await settle();
  const second = await send();
  assert.equal(second.status, 429);
  const { error } = await second.json();
  asked = 0;
  for (let i = 0; i < 50; i++) {
    const answer = await send();
    assert.deepEqual([answer.status, (await answer.json()).error], [429, error]);
  }
  assert.equal(asked, 0);
  t.mock.timers.setTime(Date.UTC(2030, 0, 2, 1));
  const next = await send();
  await next.text();
  assert.equal(next.status, 200);
});

test("a stranger who asks for scenes that do not exist is stopped by what that costs", async (t) => {
  if (!redis) return t.skip("There is no Redis here.");
  const bill = await startBill(redis.url);
  t.after(bill.stop);
  const store = new RedisStore(bill.url, crypto.randomUUID());
  t.after(() => store.close());
  const hub = new Hub(store);
  const me = nobody();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let tries = 0;
  let closed: number | null = Closed.Missing;
  for (; tries < 5000 && closed === Closed.Missing; tries++) {
    // Slow enough for the number of connections.
    if (tries % 100 === 99) t.mock.timers.tick(61_000);
    closed = (await Visitor.enter(hub, newKey(), undefined, me)).closed;
  }
  assert.equal(closed, Closed.Busy);
  await settle(200);
  const { commands } = bill;
  t.diagnostic(`${tries} connections and ${commands} commands`);
  assert.ok(commands >= 5000 && commands <= 16_000, `${commands} commands`);
  for (let i = 0; i < 20; i++) assert.equal((await Visitor.enter(hub, newKey(), undefined, me)).closed, Closed.Busy);
  await settle(200);
  assert.equal(bill.commands, commands);
  assert.equal((await Visitor.enter(hub, newKey(), undefined, nobody())).closed, Closed.Missing);
});

test("a stranger who writes a lot in many scenes is stopped, and the others in a scene go on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const hub = new Hub(new MemoryStore());
  const [me, friend] = [nobody(), nobody()];
  const keys = Array.from({ length: 100 }, () => newKey());
  for (const key of keys) await makeRoom(hub, key, "seat = 1\n");
  const mine = await Promise.all(keys.map((key) => Visitor.enter(hub, key, undefined, me)));
  const ana = await Visitor.enter(hub, keys[0], undefined, friend);
  let saves = 0;
  const words = "x".repeat(20_000);
  for (; saves < 25 && mine.some(({ closed }) => closed === null); saves++) {
    for (const one of mine) if (one.closed === null) one.write(0, words, saves && words.length);
    t.mock.timers.tick(3000);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }
  assert.ok(mine.every(({ closed }) => closed === Closed.Busy), `after ${saves} saves`);
  t.diagnostic(`${saves} saves in each of ${keys.length} scenes`);
  assert.equal(ana.closed, null);
  ana.write(0, "leg = 2\n");
  assert.equal(ana.closed, null);
  assert.equal((await createRoom(newScene(me), hub.store, {})).status, 429);
  assert.equal((await createRoom(newScene(friend), hub.store, {})).status, 200);
});

for (const where of ["one server", "two servers"]) {
  test(`whoever writes a lot pays for it, and not the friend who moves the pointer, on ${where}`, async (t) => {
    let now = performance.now();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.method(performance, "now", () => now);
    const store = new MemoryStore();
    const hub = new Hub(store);
    const key = newKey();
    await makeRoom(hub, key, "seat = 1\n");
    const [me, friend, late] = [nobody(), nobody(), nobody()];
    const pass = async (ms: number) => {
      for (let gone = 0; gone < ms; gone += 500) {
        now += 500;
        t.mock.timers.tick(500);
        for (let i = 0; i < 30; i++) await Promise.resolve();
      }
    };
    const enter = async (hub: Hub, address: string) => {
      const entering = Visitor.enter(hub, key, undefined, address);
      await pass(1500);
      return entering;
    };
    const writer = await enter(hub, me);
    const ana = await enter(hub, friend);
    if (where === "two servers") await enter(new Hub(store), late);
    const words = "x".repeat(20_000);
    let saves = 0;
    for (; saves < 400 && writer.closed === null && ana.closed === null; saves++) {
      writer.write(0, words, saves && words.length);
      ana.appear("Ana");
      await pass(3000);
    }
    t.diagnostic(`${saves} saves`);
    assert.deepEqual([writer.closed, ana.closed], [Closed.Busy, null]);
    // She has almost all of what is hers: another scene, and the free messages.
    assert.equal(allowanceOf(friend)!.isUsedUp, false);
    assert.ok(here.get(`${codeOf(friend)} bytes 3600`) < 5_000_000, String(here.get(`${codeOf(friend)} bytes 3600`)));
    await pass(6000);
    ana.write(0, "leg = 2\n");
    await pass(3000);
    assert.equal(ana.closed, null);
    assert.ok((await enter(hub, late)).text.startsWith("leg = 2\n"));
  });
}

test("two people who write the same amount pay the same", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const hub = new Hub(new MemoryStore());
  const key = newKey();
  await makeRoom(hub, key, "seat = 1\n");
  const addresses = [nobody(), nobody()];
  const people = [await Visitor.enter(hub, key, undefined, addresses[0]), await Visitor.enter(hub, key, undefined, addresses[1])];
  const paid = () => addresses.map((address) => here.get(`${codeOf(address)} bytes 3600`));
  const before = paid();
  for (let i = 0; i < 20; i++) {
    // The same one is always the last.
    for (const one of people) one.write(0, "y".repeat(1000));
    t.mock.timers.tick(3000);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }
  const [first, last] = paid().map((bytes, i) => bytes - before[i]);
  assert.ok(first > 20_000 && Math.abs(first - last) < 0.05 * last, `${first} and ${last}`);
});

test("a large scene that one address opens and leaves again and again is not read without end", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const inner = new MemoryStore();
  let read = 0;
  const store = new Proxy(inner, {
    get: (_, name) => async (...args: never[]) => {
      const answer = await (inner[name as keyof RoomStore] as (...args: never[]) => unknown).apply(inner, args);
      if (name === "load") for (const { length } of (answer as Uint8Array[] | null) ?? []) read += length;
      return answer;
    },
  });
  const key = newKey();
  await makeRoom(new Hub(inner), key, "x".repeat(LIMITS.script));
  const hub = new Hub(store);
  const me = nobody();
  // Slow enough for the number of connections, for a day.
  for (let i = 0; i < 24 * 60 * 20; i++) {
    t.mock.timers.tick(3000);
    await (await Visitor.enter(hub, key, undefined, me)).drop(LEFT);
  }
  t.diagnostic(`${Math.round(read / 1e6)} MB in a day`);
  assert.ok(read > 100e6 && read < 410e6);
});

test("one address cannot open connections without end", async () => {
  const hub = new Hub(new MemoryStore());
  const key = newKey();
  await makeRoom(hub, key, "seat = 1\n");
  const me = nobody();
  let open = 0;
  for (let i = 0; i < 400; i++) {
    const guest = await Visitor.enter(hub, key, undefined, me);
    if (guest.closed === null) open++;
    await guest.drop(LEFT);
  }
  assert.ok(open >= 100 && open < 200, `${open} in one minute`);
});

test("thirty people behind one address open one scene at once, and then work for a day of school in three", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 0, 1, 8) });
  const { store, asked } = counted();
  const hub = new Hub(store);
  const school = nobody();
  const key = newKey();
  await makeRoom(hub, key, "seat = 1\n");
  const all = await Promise.all(Array.from({ length: 30 }, () => Visitor.enter(hub, key, undefined, school)));
  assert.equal(all.filter(({ closed }) => closed === null).length, LIMITS.people);
  assert.equal(all.filter(({ closed }) => closed === Closed.Full).length, 30 - LIMITS.people);
  assert.equal(asked.filter((name) => name === "load").length, 1, "the scene is read once for all");
  await Promise.all(all.map((one) => one.drop(LEFT)));

  // The server ends each connection after five minutes, and the next one is there before that.
  const keys = [newKey(), newKey(), newKey()];
  for (const one of keys) await makeRoom(hub, one, "seat = 1\n");
  let people = await Promise.all(Array.from({ length: 30 }, (_, i) => Visitor.enter(hub, keys[i % 3], undefined, school)));
  for (let five = 0; five < 6 * 12; five++) {
    t.mock.timers.tick(5 * 60_000);
    people = await Promise.all(people.map(async (one, i) => {
      one.write(0, `# ${five}\n`);
      const next = await Visitor.enter(hub, keys[i % 3], one, school);
      await one.drop();
      return next;
    }));
    assert.deepEqual([...new Set(people.map(({ closed }) => closed))], [null], `after ${five * 5} minutes`);
  }
});

test("a phone that loses its connection every ten seconds, alone in its scene, comes back for an hour", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const hub = new Hub(new MemoryStore());
  const key = newKey();
  const me = nobody();
  await makeRoom(hub, key, "seat = 1\n");
  let phone = await Visitor.enter(hub, key, undefined, me);
  for (let i = 0; i < 360; i++) {
    t.mock.timers.tick(10_000);
    phone.write(0, "x");
    await phone.drop();
    phone = await Visitor.enter(hub, key, phone, me);
    assert.equal(phone.closed, null, `time ${i}`);
  }
  assert.equal(phone.text, `${"x".repeat(360)}seat = 1\n`);
});

test("somebody who reloads a large scene twice a minute for an hour gets it every time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const hub = new Hub(new MemoryStore());
  const key = newKey();
  const me = nobody();
  await makeRoom(hub, key, "x = 1\n".repeat(16_000));
  for (let i = 0; i < 120; i++) {
    t.mock.timers.tick(30_000);
    const page = await Visitor.enter(hub, key, undefined, me);
    assert.equal(page.closed, null, `time ${i}`);
    page.say(Kind.Ask, new Uint8Array([0]));
    await page.drop(LEFT);
  }
});

test("a server that does not know the address refuses nobody", async () => {
  const hub = new Hub(new MemoryStore());
  const key = newKey();
  await makeRoom(hub, key, "seat = 1\n");
  for (let i = 0; i < 300; i++) {
    const one = await Visitor.enter(hub, key);
    assert.equal(one.closed, null);
    await one.drop(LEFT);
  }
});

test("many addresses do not fill the memory of the server, and the newest ones are remembered", () => {
  const counters = new Counters();
  const most = 100_000;
  for (let i = 0; i < 3 * most; i++) counters.add(`${i}`, 3600);
  assert.ok(counters.size <= most, `${counters.size}`);
  assert.equal(counters.get(`${3 * most - 1}`), 1);
  assert.equal(counters.get("0"), 0);
});
