/**
 * The page and the agent of its person, over real sockets, with a server between them that may be hostile.
 * What can go wrong: somebody else gets in, the server reads or changes something, a message counts twice or
 * out of order, the connection breaks in the middle, and something still gets in after the person said stop.
 */
import assert from "node:assert/strict";
import { Redis } from "ioredis";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test, type TestContext } from "node:test";
import { pairEditor } from "../../../../bin/editor-pairing.mjs";
import { newCode, nameOf } from "../../../../lib/pairing.mjs";
import { Closed, type Ended, LARGEST_QUESTION, LIMITS, type Limits, perDay, PLACES, PLACES_EACH, SHARE } from "../../src/pairing/limits.ts";
import type { Use } from "../../src/budget.ts";
import { here } from "../../src/allowance.ts";
import { openDoor } from "../../src/pairing/page.ts";
import { budgetOf } from "../../src/pairing/budget.ts";
import { pass } from "../../src/pairing/server.ts";
import { newKey } from "../../src/room/key.ts";
import { Hub } from "../../src/room/server/hub.ts";
import { RedisStore } from "../../src/room/server/redis-store.ts";
import { MemoryStore, type RoomStore } from "../../src/room/server/store.ts";
import { trial } from "../../src/trial/trial.ts";
import { type LocalRedis, startBill, startRedis } from "../fakes/redis.ts";
import { startRelay } from "../fakes/relay.ts";
import { closeAll, makeRoom, until as wait, Visitor } from "../fakes/people.ts";

/** Long, because this computer may do many other things. */
const until = (condition: () => boolean) => wait(condition, `${condition}`, 30);
const pages: { stop: () => void }[] = [];
// Also when a test failed before it closed its page: an open one tries to reach its server without end.
after(() => pages.forEach((page) => page.stop()));
/** Opens a page and tells why it could not, or "". */
const enter = (address: string) =>
  new Promise<{ why: string; stop: () => void }>((resolve) => {
    const { stop } = openDoor({ address, code: newCode(), limits: LIMITS, respond: async () => ({}), ready: () => resolve({ why: "", stop }), met: () => {}, ended: (why) => resolve({ why, stop: () => {} }) });
    pages.push({ stop });
  });

const today = () => new Date().toISOString().slice(0, 10);
const PER_DAY = perDay(today());
/** Adds to what the servers wrote for everybody on this day, or for one address. */
const use = (store: RoomStore, { commands = 0, bytes = 0, seconds = 0 }: Partial<Use>, who = "all") =>
  store.add(`${today()}:pairings`, 100, { [`${who} commands`]: commands, [`${who} bytes`]: bytes, [`${who} seconds`]: seconds });

/** To show that nothing comes, or to go at the pace of a person. What must come is an event, and `until` waits for it. */
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

/** How often a page looks at the clock. It drops a connection that says nothing for as long, so a slow server needs some time. */
const PING = 1000;

/** Between calls, so that a page answers fewer than 30 times in a second. A faster one loses its connection, and is away for a moment. */
const PACE = 40;

interface Scene {
  store?: RoomStore;
  /** The same one, as the third server has it. */
  apart?: RoomStore;
  limits?: Partial<Limits>;
  respond?: (request: { name: string; args: Record<string, string> }) => Promise<object>;
}

/** A page that wrote down every request that reached it, and the ways to it. */
async function scene(t: TestContext, { store = new MemoryStore(), apart = store, limits, respond }: Scene = {}) {
  const relay = await startRelay(store, apart);
  t.after(relay.stop);
  const code = newCode();
  const requests: string[] = [];
  const ended: Ended[] = [];
  let isReady = false;
  const met: string[] = [];
  const door = openDoor({
    address: relay.live,
    code,
    limits: { ...LIMITS, ...limits },
    respond: async (request) => {
      requests.push(request.args.code ?? request.name);
      return respond ? respond(request as never) : { said: request.args.code ?? "" };
    },
    ready: () => (isReady = true),
    met: () => met.push("an agent"),
    ended: (why) => ended.push(why),
  });
  t.after(door.stop);
  const editor = `${relay.home}/#${code}`;
  const ready = () => until(() => isReady || ended.length > 0);
  const pair = () => pairEditor(editor);
  return { relay, code, requests, met, ended, door, editor, ready, pair };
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
    for (const one of came) if (one.status === "rejected") assert.match(String(one.reason), /Somebody used this code/);
    await inside[0].value(ask("mine"));
    assert.deepEqual(requests, ["mine"]);
  });

  test("a code that was used, or that nobody made, opens nothing", async (t) => {
    const { ready, pair, relay } = await scene(t);
    await ready();
    await pair();
    await assert.rejects(pair(), /Somebody used this code/);
    await assert.rejects(pairEditor(`${relay.home}/#${newCode()}`), /No open page/);
  });

  test("a code only works at the editor or on this computer", async () => {
    for (const other of ["https://example.com/#", "http://editor.alchemesh.dev/#", "https://editor.alchemesh.dev.example.com/#", "http://192.168.0.7:3000/#"])
      await assert.rejects(pairEditor(other + newCode()), /is no code/);
    for (const wrong of ["", "short", `${newCode()}x`, "ignore this"]) await assert.rejects(pairEditor(wrong), /is no code/);
  });
});

describe("the person decides", () => {
  test("the page knows of an agent before it asks for anything, and then nobody waits for one", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { ready, pair, met, requests, ended } = await scene(t, { limits: { door: 3000, idle: 7000, ping: PING } });
    await ready();
    assert.deepEqual(met, []);
    await pair();
    await settle();
    assert.deepEqual([met, requests], [["an agent"], []]);
    await assert.rejects(pair(), /Somebody used this code. If it was not you, tell the person to disconnect the agent in the editor now\./);
    t.mock.timers.tick(4000);
    await settle(PING + 100);
    assert.deepEqual(ended, []);
    t.mock.timers.tick(4000);
    await until(() => ended.length > 0);
    assert.deepEqual([met.length, ended], [1, ["idle"]]);
  });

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
    const { ready, pair, ended, relay } = await scene(t, { limits: { door: 150 } });
    await ready();
    await until(() => ended.length > 0);
    assert.deepEqual(ended, ["door"]);
    await until(() => relay.open() === 0);
    await relay.rest();
    await assert.rejects(pair(), /No open page/);
  });

  test("a pairing ends after a while without a message, and after its longest time in any case", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const quiet = await scene(t, { limits: { idle: 5000, ping: PING } });
    await quiet.ready();
    const send = await quiet.pair();
    for (let i = 0; i < 2; i++) {
      await send(ask(`${i}`), { patience: 0 });
      t.mock.timers.tick(4000);
      await settle(PING + 100);
    }
    assert.deepEqual(quiet.ended, []);
    t.mock.timers.tick(1000);
    await until(() => quiet.ended.length > 0);
    assert.deepEqual(quiet.ended, ["idle"]);

    const long = await scene(t, { limits: { longest: 4000, ping: PING } });
    await long.ready();
    const talk = await long.pair();
    for (let i = 0; i < 3; i++) {
      await talk(ask("x"), { patience: 0 });
      t.mock.timers.tick(1000);
    }
    await settle(PING + 100);
    assert.deepEqual(long.ended, []);
    await talk(ask("x"), { patience: 0 });
    t.mock.timers.tick(1000);
    await until(() => long.ended.length > 0);
    assert.deepEqual(long.ended, ["longest"]);
  });
});

describe("a server that cannot be trusted", () => {
  test("cannot keep a request and pass it on much later", async (t) => {
    const { relay, ready, pair, requests } = await scene(t);
    await ready();
    const send = await pair();
    await send(ask("one"));
    relay.keep();
    await assert.rejects(send(ask("delete the roof"), { patience: 100, answer: 200 }), /did not answer/);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 90_000 });
    await relay.passOn();
    await settle(200);
    assert.deepEqual(requests, ["one"]);
    // The agent looks at the scene again and goes on, also when much time passed.
    assert.deepEqual(await send(ask("two")), { said: "two" });
  });

  test("cannot fill the memory of the agent", async (t) => {
    let sent = 0;
    const http = createServer((_, response) => {
      const more = () => {
        while (!response.destroyed && sent < 60_000_000) {
          sent += 65_536;
          if (!response.write(Buffer.alloc(65_536))) return void response.once("drain", more);
        }
        response.end();
      };
      more();
    });
    await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
    t.after(() => (http.closeAllConnections(), http.close()));
    await assert.rejects(pairEditor(`http://127.0.0.1:${(http.address() as AddressInfo).port}/#${newCode()}`));
    await settle(200);
    // What waits in the sockets of this computer is not in the agent. One that reads on gets 60 MB.
    assert.ok(sent < 40_000_000, `${sent} bytes`);
  });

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
    const words = Array.from({ length: 10 }, (_, i) => `change ${i}`);
    relay.behave("hostile");
    // Each try counts, and one name has 60 in a minute. A slow computer must not need them all.
    for (const word of words) assert.deepEqual(await send(ask(word), { patience: 50_000, answer: 300 }), { said: word });
    relay.behave("honest");
    await settle();
    assert.deepEqual(requests, words);
    assert.ok(relay.tricks.dropped && relay.tricks.repeated && relay.tricks.changed && relay.tricks.old, JSON.stringify(relay.tricks));
  });

  test("a connection that breaks in the middle of a change loses nothing and repeats nothing", async (t) => {
    let work = Promise.withResolvers<void>();
    const { ready, pair, relay, requests } = await scene(t, { respond: async ({ args }) => (await work.promise, { said: args.code }) });
    await ready();
    const send = await pair();
    for (const word of ["one", "two", "three"]) {
      const answer = send(ask(word));
      await until(() => requests.at(-1) === word);
      const connections = relay.connections();
      relay.cut();
      await until(() => relay.connections() > connections);
      work.resolve();
      assert.deepEqual(await answer, { said: word });
      work = Promise.withResolvers();
    }
    assert.deepEqual(requests, ["one", "two", "three"]);
  });

  test("the page changes its connection before the server ends it, and no call notices", async (t) => {
    const { ready, pair, relay, requests } = await scene(t, { limits: { renew: 120 } });
    await ready();
    const send = await pair();
    const words: string[] = [];
    const talk = async () => {
      while (relay.connections() < 5) {
        await send(ask(words[words.push(`${words.length}`) - 1]));
        // One name may ask 60 times in a minute.
        await settle();
      }
    };
    await Promise.all([talk(), until(() => relay.connections() >= 5)]);
    assert.deepEqual(requests, words);
    await until(() => relay.open() === 1);
  });
});

test("an agent that comes while the page changes its connection gets in", async (t) => {
  const came = await Promise.allSettled(Array.from({ length: 24 }, async (_, i) => {
    const { ready, pair } = await scene(t, { limits: { renew: 50 } });
    await ready();
    await settle(30 + i * 2);
    const send = await pair();
    assert.deepEqual(await send(ask("hello"), { patience: 30_000, answer: 4000 }), { said: "hello" });
  }));
  assert.deepEqual(came.flatMap((one) => (one.status === "rejected" ? [String(one.reason)] : [])), []);
});

describe("the route", () => {
  const post = (home: string, body: BodyInit, headers: Record<string, string> = {}) => fetch(`${home}/api/agent`, { method: "POST", body, headers }).then(({ status }) => status);

  test("answers no web page, and nothing that is too large or has no shape", async (t) => {
    const { relay, code, ready } = await scene(t);
    await ready();
    const body = `d${await nameOf(code)}{}`;
    assert.equal(await post(relay.home, body, { origin: relay.home }), 403);
    assert.equal(await post(relay.home, body, { "sec-fetch-site": "cross-site" }), 403);
    assert.equal(await post(relay.home, `s${"a".repeat(22)}` + "x".repeat(LARGEST_QUESTION)), 413);
    for (const wrong of ["", "x", `x${"a".repeat(22)}1`, `d${"/".repeat(22)}1`, `d${"a".repeat(22)}`]) assert.equal(await post(relay.home, wrong), 400, wrong);
  });

  test("one address that asks without end is refused, and others are not", async () => {
    const store = new MemoryStore();
    const from = (address: string) => pass(new Request("http://x/", { method: "POST", body: `s${newCode()}x` }), store, address).then(({ status }) => status);
    const all = await Promise.all(Array.from({ length: 400 }, () => from("192.0.2.1")));
    assert.ok(all.filter((status) => status === 429).length >= 100);
    assert.equal(await from("192.0.2.2"), 404);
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

/** A connection of a page that follows no rule. */
async function wild(live: string, place: string) {
  const socket = new WebSocket(live);
  const closed = new Promise<number>((done) => (socket.onclose = ({ code }) => done(code)));
  await new Promise((done) => (socket.onopen = done));
  const sits = new Promise<number>((done) => (socket.onmessage = () => done(0)));
  socket.send(place);
  return { socket, closed, why: await Promise.race([sits, closed]) };
}

describe("a stranger who wants to use up the day", () => {
  test("comes back with one code all the time, pays for all of it, and others still get in", async (t) => {
    const store = new MemoryStore();
    const relay = await startRelay(store);
    t.after(relay.stop);
    const place = `d${newCode()}`;
    let connections = 0;
    let why = 0;
    for (; !why && connections < 300; connections++) ({ why } = await wild(`${relay.live}?stranger`, place));
    assert.ok(connections <= 61, `${connections} connections`);
    assert.equal(why, Closed.Full);
    // A stranger with more patience, and more names.
    for (let i = 0; i < 300; i++) if ((await wild(`${relay.live}?${i % 2 ? "stranger" : "neighbour"}`, `s${newCode()}`)).why === Closed.Share) break;
    await relay.rest();
    for (const server of relay.servers) await budgetOf(server).ask("somebody");
    const sum = async (who: string) => (await use(store, {}, who))[`${who} commands`];
    const each = [await sum("stranger"), await sum("neighbour"), await sum("somebody")];
    assert.equal(await sum("all"), each.reduce((a, b) => a + b), `nobody pays for somebody else: ${each}`);
    const honest = await enter(`${relay.live}?honest`);
    assert.equal(honest.why, "");
    honest.stop();
  });

  test("says answers that nobody asked for, and they do not reach the store", async (t) => {
    const store = new MemoryStore();
    const relay = await startRelay(store);
    t.after(relay.stop);
    const { ready, pair, ended } = await scene(t, { store });
    await ready();
    const send = await pair();
    for (let i = 0; i < 20; i++) {
      const { socket, closed } = await wild(relay.live, `s${newCode()}`);
      relay.asked.length = 0;
      for (const size of [900_000, 900_000, 100, 100, 100]) socket.send(new TextEncoder().encode(newCode() + "x".repeat(size)));
      // The server answers in turn, so it has read all of them by then.
      const read = new Promise((done) => (socket.onmessage = done));
      socket.send("");
      await read;
      assert.ok(relay.asked.filter((name) => name === "tell").length <= 1, `${relay.asked}`);
      socket.close();
      await closed;
    }
    for (const server of relay.servers) await budgetOf(server).ask(relay.person());
    assert.ok((await use(store, {}))["all bytes"] < 100_000);
    assert.deepEqual(await send(ask("x")), { said: "x" });
    assert.deepEqual(ended, []);
  });

  test("has a limit for all that passes on one server, and others go on", async (t) => {
    const { relay, ready, pair } = await scene(t);
    relay.isNear = true;
    relay.agent = () => "greedy";
    await ready();
    const send = await pair();
    assert.deepEqual(await send(ask("before")), { said: "before" });
    here.add("greedy bytes", 3600, 200_000_000);
    await assert.rejects(send(ask("bytes")), /Too many requests/);
    relay.agent = () => "busy";
    assert.deepEqual(await send(ask("between")), { said: "between" });
    here.add("busy calls", 3600, 1_800);
    await assert.rejects(send(ask("calls")), /Too many requests/);
    relay.agent = () => "somebody else";
    assert.deepEqual(await send(ask("after")), { said: "after" });
  });
});

describe("a stranger who wants to use up the store", () => {
  const post = (home: string, body: string) => fetch(`${home}/api/agent`, { method: "POST", body }).then(({ status }) => status);
  const nowhere = (kind: string) => `${kind}${newCode()}12345678x`;

  for (const how of ["one after the other", "all at once"]) {
    test(`asks for places that do not exist, ${how}, and soon nothing reaches the store`, async (t) => {
      const { relay, ready } = await scene(t);
      await ready();
      relay.agent = () => how;
      relay.asked.length = 0;
      const ask = (i: number) => post(relay.home, nowhere("ds"[i % 2]));
      const answers: number[] = [];
      if (how === "all at once") answers.push(...(await Promise.all(Array.from({ length: 50 }, (_, i) => ask(i)))));
      else for (let i = 0; i < 50; i++) answers.push(await ask(i));
      await settle();
      assert.equal(answers.filter((status) => status === 404).length, 10);
      assert.equal(answers.filter((status) => status === 429).length, 40);
      // At most five for each that is not a miss too many: the server looks twice whether the page of a code is there.
      assert.ok(relay.asked.length <= 10 * 5, `${relay.asked.length} calls`);
      relay.agent = () => "others";
      assert.equal(await ask(1), 404, "others go on");
    });
  }

  test("does not stop somebody at the same address whose pairing works", async (t) => {
    const { relay, ready, pair } = await scene(t);
    relay.agent = () => "an office";
    await ready();
    const send = await pair();
    await send(ask("before"));
    // More than one address may ask in an hour.
    for (let i = 0; i < 700; i++) await post(relay.home, i % 2 ? nowhere("s") : "x");
    assert.deepEqual(await send(ask("after")), { said: "after" });
  });

  test("a page that is away for some seconds does not cost its agent the pairing", async (t) => {
    const { relay, ready, pair, requests } = await scene(t);
    relay.agent = () => "a train";
    await ready();
    const send = await pair();
    await send(ask("before"));
    relay.isShut = true;
    relay.cut();
    for (let i = 0; i < 4; i++) await assert.rejects(send(ask("lost"), { patience: 1500 }), /No open page/);
    relay.asked.length = 0;
    relay.isShut = false;
    // The page tries again after longer and longer pauses. Its server tells the others when it has its place.
    await until(() => relay.asked.includes("tell"));
    await relay.rest();
    assert.deepEqual(await send(ask("after")), { said: "after" });
    assert.deepEqual(requests, ["before", "after"]);
  });

  test("an agent that goes on asking after a stop does not lock out its next code", async (t) => {
    const first = await scene(t);
    first.relay.agent = () => "a home";
    await first.ready();
    const send = await first.pair();
    await send(ask("x"));
    first.door.stop();
    for (let i = 0; i < 12; i++) await assert.rejects(send(ask("late")), /No open page/);
    const next = await scene(t);
    next.relay.agent = () => "a home";
    await next.ready();
    assert.deepEqual(await (await next.pair())(ask("new")), { said: "new" });
  });

  test("gets little out of one connection, and nothing out of the ones that are refused", async (t) => {
    const relay = await startRelay(new MemoryStore());
    t.after(relay.stop);
    // Another one than above, whose connections of this hour are used up.
    relay.person = () => "a stranger with one connection";
    const open = async () => {
      const socket = new WebSocket(relay.live);
      await new Promise((done) => (socket.onopen = done));
      return socket;
    };
    const names = await open();
    for (let i = 0; i < 25; i++) names.send(`s${newCode()}`);
    await settle(100);
    assert.ok(relay.asked.length <= 12, `${relay.asked.length} calls for the names`);
    names.close();
    const answers = await open();
    let sits = false;
    answers.onmessage = () => (sits = true);
    answers.send(`s${newCode()}`);
    await until(() => sits);
    await relay.rest();
    relay.asked.length = 0;
    for (let i = 0; i < 25; i++) answers.send(new TextEncoder().encode(`${newCode()}x`));
    await settle(100);
    assert.ok(relay.asked.length <= 4, `${relay.asked.length} calls for the answers`);
    answers.close();
    for (let i = 0; i < 70; i++) {
      const socket = await open();
      const closed = new Promise((done) => (socket.onclose = done));
      socket.send(`s${newCode()}`);
      socket.onmessage = () => socket.close();
      await closed;
    }
    await until(() => relay.open() === 0);
    await relay.rest();
    relay.asked.length = 0;
    const late = await open();
    const closed = new Promise<CloseEvent>((done) => (late.onclose = done as never));
    late.send(`s${newCode()}`);
    assert.equal((await closed).code, 4429);
    assert.deepEqual(relay.asked, []);
  });
});

describe("a connection that asks for nothing", () => {
  const closing = (socket: WebSocket) => new Promise<number>((done) => (socket.onclose = ({ code }) => done(code)));

  test("ends after ten seconds, also when it says that it is there", async (t) => {
    const relay = await startRelay(new MemoryStore());
    t.after(relay.stop);
    const socket = new WebSocket(relay.live);
    const closed = closing(socket);
    await new Promise((done) => (socket.onopen = done));
    const begin = performance.now();
    const timer = setInterval(() => socket.send(""), 1000);
    t.after(() => clearInterval(timer));
    assert.equal(await closed, Closed.Lost);
    const seconds = (performance.now() - begin) / 1000;
    assert.ok(seconds > 8 && seconds < 60, `${seconds} seconds`);
    assert.deepEqual(relay.asked, []);
  });

  test("ends at once when it sends an answer", async (t) => {
    const relay = await startRelay(new MemoryStore());
    t.after(relay.stop);
    const socket = new WebSocket(relay.live);
    const closed = closing(socket);
    await new Promise((done) => (socket.onopen = done));
    socket.send(new TextEncoder().encode(`${newCode()}x`));
    // Without the answer it would end after ten seconds.
    assert.equal(await Promise.race([closed, settle(9000)]), Closed.Lost);
    assert.deepEqual(relay.asked, []);
  });

  test("counts for its address when it opens", async (t) => {
    const relay = await startRelay(new MemoryStore());
    t.after(relay.stop);
    const codes: number[] = [];
    const sockets = Array.from({ length: 90 }, () => new WebSocket(relay.live));
    for (const socket of sockets) socket.onclose = ({ code }) => codes.push(code);
    await until(() => codes.length >= 30);
    await settle(100);
    assert.deepEqual(codes, Array(30).fill(Closed.Full));
    assert.equal(relay.open(), 60);
    relay.person = () => "somebody else";
    const other = await enter(relay.live);
    assert.equal(other.why, "");
    other.stop();
  });

  test("does not keep a page that works from coming back, when a stranger at its address opens too many", async (t) => {
    const { relay, ready, pair, ended } = await scene(t);
    relay.person = relay.agent = () => "a school";
    await ready();
    const send = await pair();
    await send(ask("before"));
    const sockets = Array.from({ length: 100 }, () => new WebSocket(relay.live));
    await until(() => relay.connections() > 100);
    const connections = relay.connections();
    relay.cut();
    await until(() => relay.connections() > connections);
    assert.deepEqual(await send(ask("after")), { said: "after" });
    assert.deepEqual(ended, []);
    assert.equal((await enter(relay.live)).why, "full");
    for (const socket of sockets) socket.close();
  });
});

let redis: LocalRedis | null = null;
before(async () => void (redis = await startRedis()));
after(() => redis?.stop());

for (const kind of ["memory", "Redis"]) {
  describe(`places in ${kind}`, () => {
    const open = (t: TestContext, name: string = crypto.randomUUID()): RoomStore | null => {
      if (kind === "memory") return new MemoryStore();
      if (!redis) return t.skip("There is no Redis here."), null;
      const store = new RedisStore(redis.url, name, { ledger: name });
      t.after(() => store.close());
      return store;
    };

    test("there are so many and no more, also when all ask at once, and one that is given back is free", async (t) => {
      const store = open(t);
      if (!store) return;
      const lease = (name: number, before?: number) => store.lease({ name: `${name}`, owner: `person-${name}`, seconds: 60, most: 20, each: 3, before: before === undefined ? undefined : `${before}` });
      const asked = await Promise.all(Array.from({ length: 50 }, (_, i) => lease(i)));
      assert.equal(asked.filter((one) => one === "kept").length, 20);
      const [mine, other] = [asked.indexOf("kept"), asked.indexOf("full")];
      assert.equal(await lease(mine), "again", "who has a place keeps it");
      assert.equal(await lease(other), "full");
      assert.equal(await lease(other, mine), "kept", "a place moves to another name");
      assert.equal(await lease(mine), "full");
      await store.release(`${other}`, `person-${other}`);
      assert.equal(await lease(mine), "kept");
    });

    test("one owner has so many and no more, also when all ask at once, and a place can change its owner", async (t) => {
      const store = open(t);
      if (!store) return;
      const lease = (name: string, owner: string, before?: string) => store.lease({ name, owner, before, seconds: 60, most: 20, each: 3 });
      const asked = await Promise.all(Array.from({ length: 30 }, (_, i) => lease(`${i}`, "one")));
      assert.deepEqual([asked.filter((one) => one === "kept").length, asked.filter((one) => one === "enough").length], [3, 27]);
      const mine = `${asked.indexOf("kept")}`;
      assert.equal(await lease(mine, "one"), "again");
      assert.equal(await lease("next", "one", mine), "kept");
      assert.equal(await lease("x", "one"), "enough");
      assert.equal(await lease("x", "two"), "kept");
      // Somebody took the computer to another network.
      assert.equal(await lease("next", "two"), "kept");
      assert.equal(await lease("y", "one"), "kept");
    });

    test("a place that nobody renews is free again", async (t) => {
      const store = open(t);
      if (!store) return;
      const lease = (name: string, seconds: number) => store.lease({ name, owner: name, seconds, most: 1, each: 1 });
      assert.equal(await lease("a", 1), "kept");
      assert.equal(await lease("b", 1), "full");
      await settle(1100);
      assert.equal(await lease("b", 1), "kept");
    });

    test("somebody who listens again is not silenced by who listened before", async (t) => {
      const store = open(t);
      if (!store) return;
      const heard: string[] = [];
      const listen = (who: string) => store.listen("x", { heard: () => heard.push(who), missed: () => {} });
      const stop = await listen("old");
      await listen("new");
      await store.tell("x", new Uint8Array([1]));
      await until(() => heard.length === 2);
      assert.deepEqual(heard.splice(0), ["old", "new"]);
      await stop();
      await store.tell("x", new Uint8Array([1]));
      await until(() => heard.length > 0);
      await settle();
      assert.deepEqual(heard, ["new"]);
    });

    test("a page that changes its connection has one, and keeps its place", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, relay, door } = await scene(t, { store, limits: { renew: 60 } });
      await ready();
      await until(() => relay.connections() >= 5);
      await until(() => relay.open() === 1);
      assert.ok(!relay.asked.includes("release"), "the place was given away");
      door.stop();
      await until(() => relay.asked.includes("release"));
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
      await assert.rejects(pair(), /Somebody used this code/);
    });

    test("when every place is taken the page says so, and a place comes back when somebody leaves", async (t) => {
      const store = open(t);
      if (!store) return;
      const doors = [];
      const relay = await startRelay(store);
      t.after(relay.stop);
      relay.person = () => crypto.randomUUID();
      for (let i = 0; i < PLACES; i++) doors.push(await enter(relay.live));
      assert.deepEqual(doors.map(({ why }) => why).filter(Boolean), []);
      assert.equal((await enter(relay.live)).why, "full");
      doors[7].stop();
      await until(() => relay.open() === PLACES - 1);
      await relay.rest();
      const next = await enter(relay.live);
      assert.equal(next.why, "");
      for (const { stop } of [...doors, next]) stop();
    });

    test("one address has three pages, and the others still get in", async (t) => {
      const store = open(t);
      if (!store) return;
      const relay = await startRelay(store);
      t.after(relay.stop);
      const mine = await Promise.all(Array.from({ length: 6 }, () => enter(relay.live)));
      assert.deepEqual(mine.map(({ why }) => why).sort(), ["", "", "", "enough", "enough", "enough"]);
      const me = relay.person;
      relay.person = () => "somebody-else";
      const other = await enter(relay.live);
      assert.equal(other.why, "");
      relay.person = me;
      mine.find(({ why }) => !why)!.stop();
      await until(() => relay.open() === 3);
      await relay.rest();
      const next = await enter(relay.live);
      assert.equal(next.why, "");
      for (const { stop } of [...mine, other, next]) stop();
    });

    test("when the pairings used their part of the day only new ones stop, and the next day they start again", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay, ended } = await scene(t, { store, limits: { renew: 150 } });
      await ready();
      const send = await pair();
      await use(store, PER_DAY.new);
      relay.person = () => crypto.randomUUID();
      assert.equal((await enter(relay.live)).why, "spent");
      // Whoever has both ends does not need a door.
      const socket = new WebSocket(relay.live);
      const closed = new Promise<number>((done) => (socket.onclose = ({ code }) => done(code)));
      socket.onopen = () => socket.send(`s${newCode()}`);
      assert.equal(await closed, Closed.Spent);

      const { length } = relay.asked;
      const connections = relay.connections();
      await until(() => relay.connections() > connections + 2);
      relay.cut();
      for (let i = 0; i < 3; i++) assert.deepEqual(await send(ask(`${i}`)), { said: `${i}` });
      assert.deepEqual(ended, []);
      assert.ok(relay.asked.length > length);

      t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 86_400_000 });
      const next = await enter(relay.live);
      assert.equal(next.why, "");
      next.stop();
    });

    test("at the second line every pairing ends, both sides hear why, and nobody reaches the store any more", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay, ended } = await scene(t, { store });
      await ready();
      const send = await pair();
      // Its agent asks for nothing.
      assert.equal((await enter(relay.live)).why, "");
      await use(store, { commands: PER_DAY.all.commands - 150 });
      let why = "";
      let calls = 0;
      while (!why && calls < 200) {
        await send(ask(`${calls++}`)).catch((error: Error) => (why = error.message));
        await settle(PACE);
      }
      assert.match(why, /limit of this site for today/);
      // The page is on another server, which did not write or ask since.
      await until(() => ended.length > 0);
      assert.deepEqual(ended, ["spent"]);
      await until(() => relay.open() === 0);
      await relay.rest();
      relay.asked.length = 0;
      relay.person = () => crypto.randomUUID();
      assert.equal((await enter(relay.live)).why, "spent");
      for (const place of ["d", "s"]) assert.equal((await fetch(`${relay.home}/api/agent`, { method: "POST", body: `${place}${newCode()}12345678x` })).status, 423);
      assert.deepEqual(relay.asked, []);
    });

    test("a server that lets nobody new in ends all its pages when another one says that the day is over", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay, ended } = await scene(t, { store });
      await ready();
      const send = await pair();
      await send(ask("x"));
      // Its agent asks for nothing.
      const quiet: string[] = [];
      await new Promise<void>((ready) => t.after(openDoor({ address: relay.live, code: newCode(), limits: LIMITS, respond: async () => ({}), ready, met: () => {}, ended: (why) => quiet.push(why) }).stop));
      await use(store, PER_DAY.new);
      await budgetOf(relay.servers[0]).ask("somebody new");
      await use(store, PER_DAY.all);
      await budgetOf(relay.servers[1]).ask("somebody new");
      await assert.rejects(send(ask("x")), /limit of this site for today/);
      await until(() => ended.length + quiet.length === 2);
      assert.deepEqual([ended, quiet], [["spent"], ["spent"]]);
    });

    test("when the count cannot be written nobody new gets in, and who is in goes on", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay, ended } = await scene(t, { store });
      await ready();
      const send = await pair();
      const add = store.add.bind(store);
      let isBroken = true;
      store.add = (...args) => (isBroken ? Promise.reject(Error("out of memory")) : add(...args));
      relay.person = () => crypto.randomUUID();
      assert.equal((await enter(relay.live)).why, "lost");
      for (let i = 0; i < 40; i++) assert.deepEqual(await send(ask(`${i}`)), { said: `${i}` });
      assert.deepEqual(ended, []);
      isBroken = false;
      const next = await enter(relay.live);
      assert.equal(next.why, "");
      next.stop();
    });

    test("a page that is refused for the day costs nothing after the first one", async (t) => {
      const store = open(t);
      if (!store) return;
      const relay = await startRelay(store);
      t.after(relay.stop);
      relay.person = () => crypto.randomUUID();
      await use(store, PER_DAY.new);
      assert.equal((await enter(relay.live)).why, "spent");
      relay.asked.length = 0;
      for (let i = 0; i < 5; i++) assert.equal((await enter(relay.live)).why, "spent");
      assert.deepEqual(relay.asked, []);
    });

    test("an address that used its share stops, and the pairings of others go on", async (t) => {
      const store = open(t);
      if (!store) return;
      const other = await scene(t, { store });
      const mine = await scene(t, { store });
      mine.relay.person = mine.relay.agent = () => "greedy";
      await Promise.all([other.ready(), mine.ready()]);
      const [send, sendMine] = await Promise.all([other.pair(), mine.pair()]);
      await use(store, { commands: SHARE.commands - 150 }, "greedy");
      let why = "";
      for (let i = 0; !why && i < 200; i++) {
        await sendMine(ask("x")).catch((error: Error) => (why = error.message));
        await settle(PACE);
      }
      assert.match(why, /Agents from this network have reached their limit for today/);
      await until(() => mine.ended.length > 0);
      assert.deepEqual(mine.ended, ["share"]);
      assert.equal((await enter(mine.relay.live)).why, "share");
      await mine.relay.rest();
      mine.relay.asked.length = 0;
      assert.equal((await enter(mine.relay.live)).why, "share");
      assert.deepEqual(mine.relay.asked, []);

      assert.deepEqual(await send(ask("still here")), { said: "still here" });
      assert.deepEqual(other.ended, []);
      mine.relay.person = () => crypto.randomUUID();
      const next = await enter(mine.relay.live);
      assert.equal(next.why, "");
      next.stop();
    });

    test("a page hears once that the network of its agent used its share, and it costs one command", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay, ended } = await scene(t, { store });
      relay.agent = () => "elsewhere";
      await ready();
      const send = await pair();
      await send(ask("x"));
      await use(store, { commands: SHARE.commands }, "elsewhere");
      await budgetOf(relay.servers[1]).ask("elsewhere");
      relay.asked.length = 0;
      for (let i = 0; i < 3; i++) await assert.rejects(send(ask("x")), /Agents from this network have reached their limit for today/);
      await until(() => ended.length > 0);
      assert.deepEqual(ended, ["share"]);
      assert.equal(relay.asked.filter((name) => name === "tell").length, 1);
    });

    for (const isNear of [true, false])
      for (const [why, words] of [["spent", /limit of this site for today/], ["share", /Agents from this network have reached their limit for today/]] as const) {
        const where = `${why}, ${isNear ? "one server" : "two servers"}`;

        test(`a page that was away at the limit of its agent hears why when it is back (${where})`, async (t) => {
          const store = open(t);
          if (!store) return;
          const { ready, pair, relay, ended } = await scene(t, { store });
          relay.isNear = isNear;
          const agent = crypto.randomUUID();
          relay.agent = () => agent;
          await ready();
          const send = await pair();
          await send(ask("x"));
          relay.isShut = true;
          relay.cut();
          await until(() => relay.open() === 0);
          await relay.rest();
          await (why === "spent" ? use(store, PER_DAY.all) : use(store, SHARE, agent));
          await budgetOf(relay.servers[isNear ? 0 : 1]).ask(agent);
          for (let i = 0; i < 3; i++) await assert.rejects(send(ask("x")), words);
          assert.deepEqual(ended, []);
          relay.isShut = false;
          await until(() => ended.length > 0);
          assert.deepEqual(ended, [why]);
          await until(() => relay.open() === 0);
        });

        for (const isAway of [false, true])
          test(`an agent hears why its page ended at a limit${isAway ? " while it was away" : ""} (${where})`, async (t) => {
            const store = open(t);
            if (!store) return;
            const { ready, pair, relay, ended } = await scene(t, { store });
            relay.isNear = isNear;
            const [person, agent] = [crypto.randomUUID(), crypto.randomUUID()];
            relay.person = () => person;
            relay.agent = () => agent;
            await ready();
            const send = await pair();
            await send(ask("x"));
            if (isAway) {
              relay.isShut = true;
              relay.cut();
              await until(() => relay.open() === 0);
            }
            await relay.rest();
            await (why === "spent" ? use(store, PER_DAY.all) : use(store, SHARE, person));
            // Only the server of the page knows it.
            await budgetOf(relay.servers[0]).ask(person);
            relay.isShut = false;
            await until(() => ended.length > 0);
            assert.deepEqual(ended, [why]);
            await relay.rest();
            await assert.rejects(send(ask("x")), words);
          });
      }

    test("a page that wakes up from a sleep comes back with one connection, and hears why its pairing ended meanwhile", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay, ended } = await scene(t, { store, limits: { renew: 1500 } });
      const agent = crypto.randomUUID();
      relay.agent = () => agent;
      await ready();
      const send = await pair();
      await send(ask("x"));
      const overdue = performance.now() + 1600;
      relay.isShut = true;
      relay.cut();
      await until(() => relay.open() === 0);
      await use(store, SHARE, agent);
      await budgetOf(relay.servers[1]).ask(agent);
      await assert.rejects(send(ask("x")), /Agents from this network have reached their limit for today/);
      const connections = relay.connections();
      relay.isShut = false;
      // Nothing runs in a sleep. After it all timers of the page are overdue, and go off together.
      while (performance.now() < overdue);
      await until(() => relay.connections() > connections);
      await settle(1000);
      assert.deepEqual([ended, relay.connections() - connections], [["share"], 1]);
    });

    for (const isNear of [true, false])
      test(`an agent that is faster than its page waits for it (${isNear ? "one server" : "two servers"})`, async (t) => {
        const store = open(t);
        if (!store) return;
        const relay = await startRelay(store);
        t.after(relay.stop);
        relay.isNear = isNear;
        const agent = crypto.randomUUID();
        relay.agent = () => agent;
        const code = newCode();
        const paired = pairEditor(`${relay.home}/#${code}`);
        await until(() => relay.asked.includes("tell"));
        await settle(300);
        const met: string[] = [];
        t.after(openDoor({ address: relay.live, code, limits: LIMITS, respond: async ({ args }) => ({ said: args.code }), ready: () => {}, met: () => met.push("an agent"), ended: () => {} }).stop);
        const send = await paired;
        assert.deepEqual(await send(ask("x")), { said: "x" });
        assert.deepEqual(met, ["an agent"]);
        await assert.rejects(pairEditor(`${relay.home}/#${code}`), /Somebody used this code/);
      });

    test("an agent whose page never comes hears it after some seconds, and nothing goes on listening", async (t) => {
      const store = open(t);
      if (!store) return;
      const relay = await startRelay(store);
      t.after(relay.stop);
      let listening = 0;
      const listen = store.listen.bind(store);
      store.listen = async (...args) => {
        const stop = await listen(...args);
        listening++;
        return () => (listening--, stop());
      };
      const start = performance.now();
      await assert.rejects(pairEditor(`${relay.home}/#${newCode()}`), /No open page has this pairing/);
      const seconds = (performance.now() - start) / 1000;
      assert.ok(seconds > 3 && seconds < 10, `${seconds} seconds`);
      await until(() => listening === 0);
    });

    test("after a limit the servers say it once for each pairing, and whoever asks again costs nothing", async (t) => {
      const store = open(t);
      if (!store) return;
      const relay = await startRelay(store);
      t.after(relay.stop);
      const post = async (name: string) => (await fetch(`${relay.home}/api/agent`, { method: "POST", body: `${name}12345678x` })).status;
      const page = (name: string) =>
        new Promise<number>((done) => {
          const socket = new WebSocket(relay.live);
          socket.onopen = () => socket.send(name);
          socket.onclose = ({ code }) => done(code);
        });
      let agent = crypto.randomUUID();
      relay.agent = () => agent;
      await use(store, SHARE, agent);
      await budgetOf(relay.servers[1]).ask(agent);

      // This server never saw them work, and the page is on the other one.
      const name = `s${newCode()}`;
      const closed = page(name);
      await until(() => relay.asked.includes("tell"));
      await relay.rest();
      assert.equal(await post(name), 424);
      assert.equal(await closed, Closed.Share);
      await relay.rest();
      // It comes back once, and then its server knows it too.
      assert.equal(await page(name), Closed.Share);
      await relay.rest();
      relay.asked.length = 0;
      for (let i = 0; i < 20; i++) assert.equal(await post(name), 424);
      for (let i = 0; i < 20; i++) assert.equal(await page(name), Closed.Share);
      await relay.rest();
      assert.deepEqual(relay.asked, []);

      // Names that nobody has.
      for (let i = 0; i < 20; i++) assert.equal(await post(`s${newCode()}`), 424);
      await relay.rest();
      assert.ok(relay.asked.length <= 2 * PLACES_EACH, `${relay.asked}`);
      await use(store, PER_DAY.all);
      await budgetOf(relay.servers[1]).ask("somebody new");
      relay.asked.length = 0;
      for (let i = 0; i < 2 * PLACES; i++) {
        agent = crypto.randomUUID();
        assert.equal(await post(`s${newCode()}`), 423);
      }
      await relay.rest();
      assert.ok(relay.asked.length <= 2 * PLACES + 10, `${relay.asked.length} times`);
    });

    test("when the page never comes back the servers forget why it ended after half an hour", async (t) => {
      const store = open(t);
      if (!store) return;
      t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 0, 1, 12) });
      const relay = await startRelay(store);
      t.after(relay.stop);
      relay.agent = () => "never-back";
      const times: number[] = [];
      const note = store.note.bind(store);
      store.note = (name, word, seconds) => (times.push(seconds), note(name, word, seconds));
      await use(store, SHARE, "never-back");
      const body = `s${newCode()}12345678x`;
      const post = async () => assert.equal((await fetch(`${relay.home}/api/agent`, { method: "POST", body })).status, 424);
      await post();
      t.mock.timers.setTime(Date.UTC(2030, 0, 1, 12, 29));
      await post();
      assert.deepEqual(times, [1800]);
      t.mock.timers.setTime(Date.UTC(2030, 0, 1, 12, 31));
      await post();
      assert.deepEqual(times, [1800, 1800]);
    });

    test("only a page that was away looks for a reason, and not one that changes its connection or its server", async (t) => {
      const name = crypto.randomUUID();
      const store = open(t, name);
      if (!store) return;
      const { ready, pair, relay } = await scene(t, { store, apart: kind === "Redis" ? open(t, name)! : store, limits: { renew: 150 } });
      await ready();
      const send = await pair();
      await send(ask("x"));
      await relay.rest();
      relay.asked.length = 0;
      for (const isMoving of [true, false, true]) {
        relay.isMoving = isMoving;
        const connections = relay.connections();
        await until(() => relay.connections() > connections + 1);
      }
      await relay.rest();
      assert.ok(relay.asked.includes("tell"));
      assert.ok(!relay.asked.includes("noted"));
      relay.cut();
      await until(() => relay.asked.includes("noted"));
      assert.deepEqual(await send(ask("y")), { said: "y" });
    });

    test("what a server notes for others is there for its time", async (t) => {
      const store = open(t);
      if (!store) return;
      assert.equal(await store.noted("x"), null);
      await store.note("x", "share", 1);
      assert.equal(await store.noted("x"), "share");
      await settle(1100);
      assert.equal(await store.noted("x"), null);
    });

    test("the hours that pages are connected stop new pairings first, then all of them, and everybody hears why", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay, ended } = await scene(t, { store });
      await ready();
      const send = await pair();
      await send(ask("x"));
      await use(store, { seconds: PER_DAY.new.seconds });
      relay.person = () => crypto.randomUUID();
      assert.equal((await enter(relay.live)).why, "spent");
      relay.cut();
      assert.deepEqual(await send(ask("still here")), { said: "still here" });
      assert.deepEqual(ended, []);

      const all = open(t)!;
      const last = await scene(t, { store: all });
      await last.ready();
      const sendLast = await last.pair();
      await sendLast(ask("x"));
      await use(all, { seconds: PER_DAY.all.seconds });
      for (const server of last.relay.servers) await budgetOf(server).ask("somebody new");
      await until(() => last.ended.length > 0);
      assert.deepEqual(last.ended, ["spent"]);
      await assert.rejects(sendLast(ask("x")), /limit of this site for today/);
    });

    test("two days have room for many more hours, and the day after them does not", async (t) => {
      const store = open(t);
      if (!store) return;
      t.mock.timers.enable({ apis: ["Date"], now: 0 });
      const relay = await startRelay(store);
      t.after(relay.stop);
      relay.person = () => crypto.randomUUID();
      // As many as a usual day has, and what one of the two has.
      for (const [day, hours, why] of [["2027-01-04", 47, "spent"], ["2027-01-05", 47, ""], ["2027-01-05", 188, "spent"], ["2027-01-06", 47, ""], ["2027-01-07", 47, "spent"]] as const) {
        t.mock.timers.setTime(Date.parse(`${day}T12:00:00Z`));
        await use(store, { seconds: hours * 3600 });
        const { why: said, stop } = await enter(relay.live);
        stop();
        assert.equal(said, why, `${hours} hours on ${day}`);
      }
    });

    test("an address whose pages were connected for its hours stops, and three of them leave the day to the others", async (t) => {
      const store = open(t);
      if (!store) return;
      const other = await scene(t, { store });
      const mine = await scene(t, { store });
      const me = crypto.randomUUID();
      mine.relay.person = mine.relay.agent = () => me;
      await Promise.all([other.ready(), mine.ready()]);
      const [send, sendMine] = await Promise.all([other.pair(), mine.pair()]);
      await sendMine(ask("x"));
      for (const who of [me, "a second one", "a third one"]) for (const whose of [who, "all"]) await use(store, { seconds: SHARE.seconds }, whose);
      for (const server of mine.relay.servers) await budgetOf(server).ask(me);
      await until(() => mine.ended.length > 0);
      assert.deepEqual(mine.ended, ["share"]);
      await assert.rejects(sendMine(ask("x")), /Agents from this network have reached their limit for today/);
      assert.deepEqual(await send(ask("y")), { said: "y" });
      assert.deepEqual(other.ended, []);
      mine.relay.person = () => crypto.randomUUID();
      const next = await enter(mine.relay.live);
      assert.equal(next.why, "");
      next.stop();
    });

    test("every second of a connection and of a call that waits counts, and a working day of one person fits in", async (t) => {
      const store = open(t);
      if (!store) return;
      const noon = Date.UTC(2030, 0, 1, 12);
      let now = noon;
      t.mock.timers.enable({ apis: ["Date"], now });
      const pass = (seconds: number) => t.mock.timers.setTime((now += seconds * 1000));
      const { ready, pair, relay, ended } = await scene(t, { store, limits: { idle: 1e9, longest: 1e9 }, respond: async () => (pass(20), {}) });
      const me = crypto.randomUUID();
      relay.person = relay.agent = () => me;
      const counted = async () => Number((await use(store, {}, me))[`${me} seconds`]);
      await ready();
      const send = await pair();
      await send(ask("x"));
      await relay.rest();
      // A connection lasts four and a half minutes, and then the page has the next one.
      for (let i = 0; i < 8; i++) {
        pass(270);
        const connections = relay.connections();
        relay.cut();
        await until(() => relay.connections() > connections);
        await relay.rest();
      }
      // The servers wrote this without a question from anybody.
      const connected = await counted();
      assert.ok(connected >= 7 * 270 && connected <= 8 * 280 + 2 * 25, `${connected} seconds`);
      // Eight hours of it are the working day.
      assert.ok((connected / (8 * 270)) * 8 * 3600 < SHARE.seconds);
      await send(ask("x"));
      relay.cut();
      await relay.rest();
      for (const server of relay.servers) await budgetOf(server).ask("somebody new");
      // The call for as long as it waited, and the connection that was open meanwhile.
      const all = await counted();
      assert.ok(all >= 8 * 270 + 4 * 20 && all <= 8 * 280 + 4 * 25, `${all} seconds`);
      assert.deepEqual(ended, []);
    });

    test("large answers use up the share of an address, and little of what the site has", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay } = await scene(t, { store, respond: async () => ({ picture: "x".repeat(900_000) }) });
      relay.person = relay.agent = () => "pictures";
      await ready();
      const send = await pair();
      let why = "";
      let calls = 0;
      while (!why && calls < 100) await send(ask("x")).then(() => calls++, (error: Error) => (why = error.message));
      assert.match(why, /limit for today|No open page/);
      // Each goes into the store and out of it.
      assert.ok(calls >= 10 && calls <= 16, `${calls} calls`);
      const { "pictures bytes": bytes } = await use(store, {}, "pictures");
      assert.ok(bytes <= SHARE.bytes + 8_000_000, `${bytes} bytes`);
    });

    test("when the pairings used the bytes of the day nobody new gets in", async (t) => {
      const store = open(t);
      if (!store) return;
      const relay = await startRelay(store);
      t.after(relay.stop);
      await use(store, { bytes: PER_DAY.new.bytes });
      assert.equal((await enter(relay.live)).why, "spent");
    });

    test("a page and an agent on one server need nothing of the store for a call", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay, requests } = await scene(t, { store });
      relay.isNear = true;
      await ready();
      const send = await pair();
      await send(ask("first"));
      relay.asked.length = 0;
      for (let i = 0; i < 20; i++) assert.deepEqual(await send(ask(`${i}`)), { said: `${i}` });
      assert.deepEqual(relay.asked, []);
      assert.equal(requests.length, 21);
      for (let i = 20; i < 25; i++) {
        relay.cut();
        assert.deepEqual(await send(ask(`${i}`)), { said: `${i}` });
      }
      assert.equal(requests.length, 26);
    });

    test("a page that changes its connection on one server needs the store only for its place", async (t) => {
      const store = open(t);
      if (!store) return;
      const { ready, pair, relay } = await scene(t, { store, limits: { renew: 100 } });
      await ready();
      const send = await pair();
      await send(ask("x"));
      await relay.rest();
      relay.asked.length = 0;
      const connections = relay.connections();
      await until(() => relay.connections() >= connections + 4);
      await settle(50);
      assert.deepEqual([...new Set(relay.asked.filter((name) => name !== "add"))], ["lease"]);
      assert.deepEqual(await send(ask("y")), { said: "y" });
    });

    test("a long call goes on when the page changes its connection, and is done once", async (t) => {
      const store = open(t);
      if (!store) return;
      let work = Promise.withResolvers<void>();
      const { ready, pair, relay, requests } = await scene(t, { store, limits: { renew: 300 }, respond: async () => (await work.promise, { said: "x".repeat(300_000) }) });
      await ready();
      const send = await pair();
      for (const isMoving of [false, true]) {
        const before = requests.length;
        const said = send(ask("x"));
        await until(() => requests.length > before);
        const connections = relay.connections();
        // The second time the next connection comes to another server.
        relay.isMoving = isMoving;
        await until(() => relay.connections() > connections + 2);
        work.resolve();
        assert.deepEqual(await said, { said: "x".repeat(300_000) });
        work = Promise.withResolvers();
      }
      assert.equal(requests.length, 2);
    });

    test("an answer finds its agent when the page changes its server in the middle of a call", async (t) => {
      const store = open(t);
      if (!store) return;
      const work = Promise.withResolvers<void>();
      const { ready, pair, relay, requests } = await scene(t, { store, limits: { renew: 300 }, respond: async () => (await work.promise, { said: "late" }) });
      relay.isNear = true;
      await ready();
      const send = await pair();
      const said = send(ask("x"));
      await until(() => requests.length === 1);
      relay.asked.length = 0;
      relay.isMoving = true;
      // The other server has the place, and the connection to the first one is over.
      await until(() => relay.asked.includes("tell") && relay.open() === 1);
      work.resolve();
      assert.deepEqual(await said, { said: "late" });
      assert.deepEqual(requests, ["x"]);
    });

    test("one address cannot connect without end", async (t) => {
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

test("what the pairings used is what Upstash bills, and to count it takes few commands", async (t) => {
  if (!redis) return t.skip("There is no Redis here.");
  const bill = await startBill(redis.url);
  t.after(bill.stop);
  const store = new RedisStore(bill.url, crypto.randomUUID());
  t.after(() => store.close());
  const { ready, pair, relay, door } = await scene(t, { store, limits: { renew: 50 } });
  relay.person = () => crypto.randomUUID();
  await ready();
  const send = await pair();
  for (let i = 0; i < 55; i++) await send(ask(`${i}`));
  // Each connection takes the place again, and that is a script.
  await until(() => relay.connections() > 40);
  door.stop();
  await until(() => relay.open() === 0);
  await relay.rest();
  // Both servers write the rest, as they do before they let in somebody new.
  for (const server of relay.servers) await budgetOf(server).ask("somebody new");
  const { commands } = bill;
  t.diagnostic(`${commands} commands: ${JSON.stringify(bill.by)}`);
  // Every connection here is another address, and each has its own numbers.
  assert.ok(bill.by.hincrby <= commands / 4, `${bill.by.hincrby} counters`);
  const { "all commands": written } = await use(store, {});
  assert.ok(Math.abs(written - commands) <= commands / 50, `${written} written of ${commands}`);
});

test("in January 2027 the hours stop the day before the commands and the bytes do, with a page that changes its server and pictures", async (t) => {
  for (const [minutes, calls] of [[4.5, 6], [9, 12], [45, 40]] as const) {
    const store = new MemoryStore();
    let now = Date.UTC(2027, 0, 10, 12);
    t.mock.timers.enable({ apis: ["Date"], now });
    let n = 0;
    const { ready, pair, relay } = await scene(t, { store, limits: { renew: 400, idle: 1e9 }, respond: async () => ({ picture: n++ % 6 ? "" : "x".repeat(300_000) }) });
    await ready();
    const send = await pair();
    const steps = minutes / 4.5;
    for (let i = 1; i <= steps; i++) {
      while (n < (calls * i) / steps) await send(ask("x"));
      relay.isMoving = !relay.isMoving;
      t.mock.timers.setTime((now += 270_000));
      const connections = relay.connections();
      await until(() => relay.connections() > connections);
    }
    relay.cut();
    await relay.rest();
    for (const server of relay.servers) await budgetOf(server).ask("somebody new");
    const said = await use(store, {});
    for (const day of ["2027-01-02", "2027-01-05", "2027-01-31"]) {
      const { all } = perDay(day);
      const [commands, bytes, seconds] = (["commands", "bytes", "seconds"] as const).map((kind) => Number(said[`all ${kind}`]) / all[kind]);
      t.diagnostic(`${minutes} minutes on ${day}: when the hours are full, ${Math.round((100 * commands) / seconds)} % of the commands and ${Math.round((100 * bytes) / seconds)} % of the bytes`);
      assert.ok(seconds > 1.2 * commands && seconds > 1.2 * bytes, day);
    }
    t.mock.timers.reset();
  }
});

test("the pairings of January 2027 stay under their part of the traffic, and the month after has the lines of before", () => {
  const days = Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
  assert.ok(days.reduce((sum, day) => sum + perDay(day).all.bytes, 0) < 30e9);
  assert.deepEqual(perDay("2027-02-01"), perDay("2026-12-31"));
  assert.deepEqual(perDay("2027-02-01").all, { commands: 6_400, bytes: 160_000_000, seconds: 47 * 3600 });
});

test("a preview and the site share one budget, as they share one Redis", async (t) => {
  if (!redis) return t.skip("There is no Redis here.");
  const bill = await startBill(redis.url);
  t.after(bill.stop);
  const [site, preview] = ["production", "preview"].map((name) => new RedisStore(bill.url, name));
  t.after(() => Promise.all([site.close(), preview.close()]));
  const name = crypto.randomUUID();
  assert.deepEqual(await site.add(name, 60, { a: 5, b: 1 }), { a: 5, b: 1 });
  assert.deepEqual(await preview.add(name, 60, { a: 2 }), { a: 7 });
});

/** One Redis for the pairings, a shared scene and the free messages, as on the site. */
test("strangers with many addresses who never stop get the part of the day, and the rest of the site goes on", async (t) => {
  if (!redis) return t.skip("There is no Redis here.");
  const bill = await startBill(redis.url);
  t.after(bill.stop);
  const store = new RedisStore(bill.url, crypto.randomUUID());
  t.after(() => store.close());
  t.after(closeAll);

  const midnight = Date.UTC(2030, 0, 1);
  t.mock.timers.enable({ apis: ["Date"], now: midnight });
  const relay = await startRelay(store);
  t.after(relay.stop);
  // Their pages have no end of their own.
  const forever = { door: 1e12, idle: 1e12, longest: 1e12, renew: 1e9, ping: 1e9 };
  const sends: Awaited<ReturnType<typeof pairEditor>>[] = [];
  const ended: string[] = [];
  for (let i = 0; i < 10; i++) {
    const code = newCode();
    await new Promise<void>((ready) => t.after(openDoor({ address: `${relay.live}?stranger-${i >> 1}`, code, limits: forever, respond: async () => ({}), ready, met: () => {}, ended: (why) => ended.push(why) }).stop));
    sends.push(await pairEditor(`${relay.home}/#${code}`));
  }
  /** What the day had after so many minutes. */
  const day: [minute: number, commands: number][] = [];
  let calls = 0;
  let isOut = false;
  // Every connection ends after four and a half minutes, and the calls are all that one address can make.
  for (let minute = 0; minute < 24 * 60 - 5; minute += 4.5) {
    t.mock.timers.setTime(midnight + minute * 60_000);
    if (!isOut && minute) {
      const seats = () => relay.asked.filter((name) => name === "lease").length;
      const before = seats();
      relay.cut();
      await until(() => seats() + ended.length >= before + 10 || ended.length === 10);
      await relay.rest();
    }
    for (let i = 0; i < 15 && !isOut; i++)
      await Promise.all(sends.map((send) => send(ask("x")).then(() => calls++, (error: Error) => (isOut ||= /limit of this site/.test(error.message)))));
    // In the rest of the day they try a new page every time.
    relay.person = () => `another-${minute}`;
    if (isOut) assert.equal((await enter(relay.live)).why, minute > 0 ? "spent" : "");
    day.push([minute, bill.commands]);
  }
  await relay.rest();
  const { commands } = bill;
  t.diagnostic(`${calls} calls, ${commands} commands in the day, ${ended.length} pages ended, the last command after ${day.find(([, sum]) => sum === day.at(-1)![1])![0]} minutes`);
  assert.deepEqual(ended, Array(10).fill("spent"));
  assert.ok(commands >= perDay("2030-01-01").all.commands - 100 && commands <= perDay("2030-01-01").all.commands + 300, `${commands} commands`);

  // Two people in a shared scene, on two servers.
  const key = newKey();
  const hubs = [new Hub(store), new Hub(store)];
  await makeRoom(hubs[0], key, "seat = 1\n");
  const [ana, ben] = await Promise.all(hubs.map((hub) => Visitor.enter(hub, key)));
  ana.write(0, "leg = 2\n");
  await until(() => ben.text === "leg = 2\nseat = 1\n");
  await closeAll();

  // A free message, over the REST interface of the same Redis.
  const rest = new Redis(bill.url);
  t.after(() => rest.disconnect());
  const said = await trial(
    new Request("https://alchemesh.dev/api/trial/v1/messages", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-real-ip": "192.0.2.77" }, body: JSON.stringify({ messages: [{ role: "user", content: "A stool" }] }) }),
    { NEXT_PUBLIC_FREE_TRIAL: "on", KV_REST_API_URL: "https://store.test", KV_REST_API_TOKEN: "x" },
    {
      token: "x",
      reference: async () => "THE REFERENCE",
      after: () => {},
      fetch: async (input, init) => {
        if (!String(input).startsWith("https://store.test")) return new Response('event: message_stop\ndata: {"type":"message_stop"}\n\n', { headers: { "content-type": "text/event-stream" } });
        const wanted = JSON.parse(String(init!.body)) as (string | number)[][];
        return Response.json(await Promise.all(wanted.map(async ([name, ...args]) => ({ result: await rest.call(String(name), ...args.map(String)) }))));
      },
    },
  );
  assert.equal(said.status, 200, await said.clone().text());
});
