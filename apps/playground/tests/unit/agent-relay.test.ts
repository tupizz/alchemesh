/**
 * The page and the agent of its person, over real sockets, with a server between them that may be hostile.
 * What can go wrong: somebody else gets in, the server reads or changes something, a message counts twice or
 * out of order, the connection breaks in the middle, and something still gets in after the person said stop.
 */
import assert from "node:assert/strict";
import { after, before, describe, test, type TestContext } from "node:test";
import { pairEditor } from "../../../../bin/editor-pairing.mjs";
import { newCode, nameOf } from "../../../../lib/pairing.mjs";
import { type Ended, LIMITS, type Limits } from "../../src/pairing/limits.ts";
import { openDoor } from "../../src/pairing/page.ts";
import { pass } from "../../src/pairing/server.ts";
import { RedisStore } from "../../src/room/server/redis-store.ts";
import { MemoryStore, type RoomStore } from "../../src/room/server/store.ts";
import { type LocalRedis, startRedis } from "../fakes/redis.ts";
import { startRelay } from "../fakes/relay.ts";
import { until as wait } from "../fakes/people.ts";

const until = (condition: () => boolean) => wait(condition, `${condition}`);
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

interface Scene {
  store?: RoomStore;
  limits?: Partial<Limits>;
  respond?: (request: { name: string; args: Record<string, string> }) => Promise<object>;
}

/** A page that wrote down every request that reached it, and the ways to it. */
async function scene(t: TestContext, { store = new MemoryStore(), limits, respond }: Scene = {}) {
  const relay = await startRelay(store);
  t.after(relay.stop);
  const code = newCode();
  const requests: string[] = [];
  const ended: Ended[] = [];
  let isReady = false;
  const door = openDoor({
    address: relay.live,
    code,
    limits: { ...LIMITS, ...limits },
    respond: async (request) => {
      requests.push(request.args.code ?? request.name);
      return respond ? respond(request as never) : { said: request.args.code ?? "" };
    },
    ready: () => (isReady = true),
    ended: (why) => ended.push(why),
  });
  t.after(door.stop);
  const editor = `${relay.home}/#${code}`;
  const ready = () => until(() => isReady || ended.length > 0);
  const pair = () => pairEditor(editor);
  return { relay, code, requests, ended, door, editor, ready, pair };
}

const ask = (code: string) => JSON.stringify({ name: "eval", by: "Test", args: { code } });

describe("a pairing", () => {
  test("carries requests and answers, in order", async (t) => {
    const { ready, pair, requests } = await scene(t);
    await ready();
    const send = await pair();
    for (const word of ["one", "two", "three"]) assert.deepEqual(await send(ask(word)), { said: word });
    assert.deepEqual(requests, ["one", "two", "three"]);
  });

  test("passes an error of the page on as an error", async (t) => {
    const { ready, pair } = await scene(t, { respond: async () => { throw Error("line 3: no such thing"); } });
    await ready();
    const send = await pair();
    await assert.rejects(send(ask("x")), /line 3: no such thing/);
  });

  test("of two agents that come at the same moment one gets in", async (t) => {
    const { ready, pair, requests } = await scene(t);
    await ready();
    const came = await Promise.allSettled([pair(), pair(), pair()]);
    const inside = came.filter((one) => one.status === "fulfilled");
    assert.equal(inside.length, 1);
    for (const one of came) if (one.status === "rejected") assert.match(String(one.reason), /works once/);
    await inside[0].value(ask("mine"));
    assert.deepEqual(requests, ["mine"]);
  });

  test("a code that was used, or that nobody made, opens nothing", async (t) => {
    const { ready, pair, relay } = await scene(t);
    await ready();
    await pair();
    await assert.rejects(pair(), /works once/);
    await assert.rejects(pairEditor(`${relay.home}/#${newCode()}`), /No open page/);
  });

  test("a code only works at the editor or on this computer", async () => {
    for (const other of ["https://example.com/#", "http://editor.alchemesh.dev/#", "https://editor.alchemesh.dev.example.com/#", "http://192.168.0.7:3000/#"])
      await assert.rejects(pairEditor(other + newCode()), /is no code/);
    for (const wrong of ["", "short", `${newCode()}x`, "ignore this"]) await assert.rejects(pairEditor(wrong), /is no code/);
  });
});

describe("the person decides", () => {
  test("after a stop nothing gets in, also when the page works on a change and the server is silent", async (t) => {
    const working = Promise.withResolvers<object>();
    const { ready, pair, requests, door, relay } = await scene(t, { respond: () => working.promise });
    await ready();
    const send = await pair();
    const first = send(ask("first"), { patience: 300 });
    first.catch(() => {});
    await until(() => requests.length === 1);
    relay.silence();
    door.stop();
    working.resolve({ said: "late" });
    relay.speak();
    await assert.rejects(first, /ended|No open page|did not answer/);
    await assert.rejects(send(ask("second"), { patience: 300 }), /No open page/);
    assert.deepEqual(requests, ["first"]);
  });

  test("a code that nobody used ends", async (t) => {
    const { ready, pair, ended } = await scene(t, { limits: { door: 150 } });
    await ready();
    await until(() => ended.length > 0);
    assert.deepEqual(ended, ["door"]);
    await assert.rejects(pair(), /No open page/);
  });

  test("a pairing ends after a while without a message, and after its longest time in any case", async (t) => {
    const quiet = await scene(t, { limits: { idle: 250, ping: 50 } });
    await quiet.ready();
    const send = await quiet.pair();
    for (let i = 0; i < 4; i++) {
      await send(ask(`${i}`));
      await settle(100);
    }
    assert.deepEqual(quiet.ended, []);
    await until(() => quiet.ended.length > 0);
    assert.deepEqual(quiet.ended, ["idle"]);

    const long = await scene(t, { limits: { longest: 400, ping: 50 } });
    await long.ready();
    const talk = await long.pair();
    const talking = (async () => { while (!long.ended.length) await talk(ask("x"), { patience: 100 }).catch(() => {}); })();
    await until(() => long.ended.length > 0);
    await talking;
    assert.deepEqual(long.ended, ["longest"]);
  });
});

describe("a server that cannot be trusted", () => {
  test("sees no code, no script, no name of the agent and no answer", async (t) => {
    const { ready, pair, relay, code } = await scene(t, { respond: async () => ({ script: "SECRET-ANSWER" }) });
    await ready();
    const send = await pair();
    await send(JSON.stringify({ name: "eval", by: "SECRET-NAME", args: { code: "SECRET-CODE" } }));
    const seen = Buffer.concat(relay.seen).toString("latin1");
    assert.ok(relay.seen.length > 3);
    for (const word of ["SECRET", code, Buffer.from("SECRET-ANSWER").toString("base64")]) assert.ok(!seen.includes(word), word);
  });

  test("cannot make a change count twice, in another order or with other words", async (t) => {
    const { ready, pair, relay, requests } = await scene(t);
    await ready();
    const send = await pair();
    const words = Array.from({ length: 16 }, (_, i) => `change ${i}`);
    relay.behave("hostile");
    for (const word of words) assert.deepEqual(await send(ask(word), { patience: 20_000, answer: 80 }), { said: word });
    relay.behave("honest");
    await settle();
    assert.deepEqual(requests, words);
    assert.ok(relay.tricks.dropped && relay.tricks.repeated && relay.tricks.changed && relay.tricks.old, JSON.stringify(relay.tricks));
  });

  test("a connection that breaks in the middle of a change loses nothing and repeats nothing", async (t) => {
    const { ready, pair, relay, requests } = await scene(t, { respond: async ({ args }) => (await settle(200), { said: args.code }) });
    await ready();
    const send = await pair();
    for (const word of ["one", "two", "three"]) {
      const answer = send(ask(word));
      await until(() => requests.at(-1) === word);
      relay.cut();
      assert.deepEqual(await answer, { said: word });
    }
    assert.deepEqual(requests, ["one", "two", "three"]);
  });

  test("the page changes its connection before the server ends it, and no call notices", async (t) => {
    const { ready, pair, relay, requests } = await scene(t, { limits: { renew: 120 } });
    await ready();
    const send = await pair();
    const words = Array.from({ length: 30 }, (_, i) => `${i}`);
    for (const word of words) {
      await send(ask(word));
      await settle(20);
    }
    assert.deepEqual(requests, words);
    assert.ok(relay.connections() >= 4, `${relay.connections()} connections`);
    await until(() => relay.open() === 1);
  });
});

describe("the route", () => {
  const post = (home: string, body: BodyInit, headers: Record<string, string> = {}) => fetch(`${home}/api/agent`, { method: "POST", body, headers }).then(({ status }) => status);

  test("answers no web page, and nothing that is too large or has no shape", async (t) => {
    const { relay, code, ready } = await scene(t);
    await ready();
    const body = `d${await nameOf(code)}{}`;
    assert.equal(await post(relay.home, body, { origin: relay.home }), 403);
    assert.equal(await post(relay.home, body, { "sec-fetch-site": "cross-site" }), 403);
    assert.equal(await post(relay.home, "s" + "a".repeat(5_000_000)), 413);
    for (const wrong of ["", "x", `x${"a".repeat(22)}1`, `d${"/".repeat(22)}1`, `d${"a".repeat(22)}`]) assert.equal(await post(relay.home, wrong), 400, wrong);
  });

  test("one address that asks without end is refused, and others are not", async () => {
    const store = new MemoryStore();
    const from = (address: string) => pass(new Request("http://x/", { method: "POST", body: "x", headers: { "x-real-ip": address } }), store).then(({ status }) => status);
    const all = await Promise.all(Array.from({ length: 400 }, () => from("192.0.2.1")));
    assert.ok(all.filter((status) => status === 429).length >= 100);
    assert.equal(await from("192.0.2.2"), 400);
  });

  test("words that are no proof do not get in, and the page goes on", async (t) => {
    const { relay, code, requests, ended, ready } = await scene(t);
    await ready();
    const name = await nameOf(code);
    for (const wrong of ["{}", "null", "{", JSON.stringify({ key: "AAAA", proof: "AAAA" }), "\u0000\u0001"])
      void post(relay.home, `d${name}${wrong}`).catch(() => {});
    void post(relay.home, `s${name}12345678ignored`).catch(() => {});
    await settle(150);
    assert.deepEqual([requests, ended], [[], []]);
  });

  test("the log has no code, no name and no words", async (t) => {
    const lines: string[] = [];
    const log = (...words: unknown[]) => void lines.push(words.join(" "));
    for (const name of ["log", "error", "warn", "info"] as const) t.mock.method(console, name, log);
    const store = new MemoryStore();
    const { ready, pair, code } = await scene(t, { store });
    await ready();
    const send = await pair();
    t.mock.method(store, "tell", async () => { throw Error(`SECRET ${code}`); });
    await assert.rejects(send(ask("SECRET"), { patience: 100 }));
    assert.ok(lines.length > 0);
    for (const line of lines) assert.ok(!line.includes("SECRET") && !line.includes(code) , line);
  });
});

let redis: LocalRedis | null = null;
before(async () => void (redis = await startRedis()));
after(() => redis?.stop());

for (const kind of ["memory", "Redis"]) {
  describe(`places in ${kind}`, () => {
    const open = (t: TestContext): RoomStore | null => {
      if (kind === "memory") return new MemoryStore();
      if (!redis) return t.skip("There is no Redis here."), null;
      const store = new RedisStore(redis.url, crypto.randomUUID());
      t.after(() => store.close());
      return store;
    };

    test("there are so many and no more, also when all ask at once, and one that is given back is free", async (t) => {
      const store = open(t);
      if (!store) return;
      const asked = await Promise.all(Array.from({ length: 50 }, (_, i) => store.lease(`${i}`, 60, 20)));
      assert.equal(asked.filter(Boolean).length, 20);
      const [mine, other] = [asked.indexOf(true), asked.indexOf(false)];
      assert.equal(await store.lease(`${mine}`, 60, 20), true, "who has a place keeps it");
      assert.equal(await store.lease(`${other}`, 60, 20), false);
      assert.equal(await store.lease(`${other}`, 60, 20, `${mine}`), true, "a place moves to another name");
      assert.equal(await store.lease(`${mine}`, 60, 20), false);
      await store.release(`${other}`);
      assert.equal(await store.lease(`${mine}`, 60, 20), true);
    });

    test("a place that nobody renews is free again", async (t) => {
      const store = open(t);
      if (!store) return;
      assert.equal(await store.lease("a", 0.1, 1), true);
      assert.equal(await store.lease("b", 1, 1), false);
      await settle(150);
      assert.equal(await store.lease("b", 1, 1), true);
    });

    test("somebody who listens again is not silenced by who listened before", async (t) => {
      const store = open(t);
      if (!store) return;
      const heard: string[] = [];
      const listen = (who: string) => store.listen("x", { heard: () => heard.push(who), missed: () => {} });
      const stop = await listen("old");
      await listen("new");
      await stop();
      await store.tell("x", new Uint8Array([1]));
      await settle();
      assert.ok(heard.includes("new"));
    });

    test("a pairing works", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay } = await scene(t, { store });
      await ready();
      const send = await pair();
      for (let i = 0; i < 5; i++) {
        relay.cut();
        assert.deepEqual(await send(ask(`${i}`)), { said: `${i}` });
      }
      await assert.rejects(pair(), /works once/);
    });

    test("when every place is taken the page says so, and a place comes back when somebody leaves", async (t) => {
      const store = open(t);
      if (!store) return;
      const doors = [];
      const relay = await startRelay(store);
      t.after(relay.stop);
      const enter = () => new Promise<{ why: string; stop: () => void }>((resolve) => {
        const { stop } = openDoor({ address: relay.live, code: newCode(), limits: LIMITS, respond: async () => ({}), ready: () => resolve({ why: "", stop }), ended: (why) => resolve({ why, stop: () => {} }) });
      });
      relay.person = () => crypto.randomUUID();
      for (let i = 0; i < 20; i++) doors.push(await enter());
      assert.deepEqual(doors.map(({ why }) => why).filter(Boolean), []);
      assert.equal((await enter()).why, "full");
      doors[7].stop();
      await until(() => relay.open() === 19);
      await settle(100);
      const next = await enter();
      assert.equal(next.why, "");
      for (const { stop } of [...doors, next]) stop();
    });

    test("one address cannot take the places of all", async (t) => {
      const store = open(t);
      if (!store) return;
      const relay = await startRelay(store);
      t.after(relay.stop);
      let refused = 0;
      for (let i = 0; i < 80; i++) {
        const socket = new WebSocket(relay.live);
        await new Promise((done) => (socket.onopen = done));
        socket.send(`d${newCode()}`);
        const code = await new Promise<number>((done) => {
          socket.onmessage = () => (socket.close(), done(0));
          socket.onclose = ({ code }) => done(code);
        });
        if (code) refused++;
      }
      assert.ok(refused >= 20, `${refused} refused`);
    });
  });
}
