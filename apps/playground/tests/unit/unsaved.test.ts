/** The store refuses, as Redis does when its month is used up: people hear it, and what they wrote is not lost. */
import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { applyUpdate } from "yjs";
import { type Key, newKey } from "../../src/room/key.ts";
import { Closed, Kind, LEFT } from "../../src/room/protocol.ts";
import { missingFrom } from "../../src/room/script.ts";
import { Hub } from "../../src/room/server/hub.ts";
import { MemoryStore, type RoomStore } from "../../src/room/server/store.ts";
import { closeAll, makeRoom, Visitor } from "../fakes/people.ts";

after(closeAll);

/** A store that can refuse, and keeps what it had. `inner` is a second way in, for another server. */
function refusing() {
  const inner = new MemoryStore();
  // `tells` still passes on what servers say to each other.
  const state = { refuses: false, refusesAll: false, tells: false };
  const way = (isRefused: (name: string) => boolean) =>
    new Proxy(inner, {
      get: (_, name) => async (...args: never[]) => {
        if (isRefused(String(name))) throw new Error("ERR max requests limit exceeded");
        return (inner[name as keyof RoomStore] as (...args: never[]) => unknown).apply(inner, args);
      },
    }) as RoomStore;
  const second = way(() => state.refusesAll);
  const first = way((name) => state.refusesAll || (state.refuses && !(state.tells && name === "tell")));
  return { store: Object.assign(Object.create(first) as RoomStore, { inner: second }), state };
}

async function scene(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "error", () => {});
  const { store, state } = refusing();
  const hub = new Hub(store);
  const key = newKey();
  await makeRoom(hub, key, "seat = 1\n");
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 500) {
      t.mock.timers.tick(500);
      for (let i = 0; i < 30; i++) await Promise.resolve();
    }
  };
  return { hub, store, state, key, pass, ana: await Visitor.enter(hub, key), bo: await Visitor.enter(hub, key) };
}

/** What a page keeps for itself: all that the store does not have, whoever wrote it. */
const left = ({ doc, kept }: Visitor) => missingFrom(kept!.state, doc);

/** A page that opens the link again, with what it kept. */
async function comeBack(hub: Hub, key: Key, rest: Uint8Array): Promise<Visitor> {
  const page = await Visitor.enter(hub, key);
  applyUpdate(page.doc, rest);
  page.say(Kind.Change, rest);
  return page;
}

test("everybody hears that the scene is not kept, also who comes later, and that it is kept again", async (t) => {
  const { hub, state, key, pass, ana, bo } = await scene(t);
  assert.deepEqual([ana.kept?.takesMore, bo.kept?.takesMore], [true, true]);
  state.refuses = true;
  ana.write(0, "leg = 2\n");
  await pass(3500);
  assert.deepEqual([ana.kept?.takesMore, bo.kept?.takesMore], [false, false]);
  assert.deepEqual([ana.closed, bo.closed], [null, null], "they go on together");
  const late = await Visitor.enter(hub, key);
  assert.equal(late.kept?.takesMore, false);
  assert.equal(late.text, "leg = 2\nseat = 1\n");
  state.refuses = false;
  await pass(5500);
  for (const one of [ana, bo, late]) {
    assert.equal(one.kept?.takesMore, true);
    assert.equal(left(one), null, "nothing is left to keep");
  }
});

test("what was written while the store refused comes back with any page that was there, also with one that wrote nothing", async (t) => {
  const { hub, store, state, key, pass, ana, bo } = await scene(t);
  state.refuses = true;
  ana.write(0, "leg = 2\n");
  await pass(3500);
  const rest = left(bo)!;
  const gone = Promise.all([ana.drop(LEFT), bo.drop(LEFT)]);
  await pass(10_000);
  await gone;
  state.refuses = false;
  const cleo = await Visitor.enter(new Hub(store), key);
  assert.equal(cleo.text, "seat = 1\n", "the store never had it");
  cleo.write(0, "arm = 3\n");
  const back = await comeBack(hub, key, rest);
  await pass(3500);
  await back.drop(LEFT);
  await cleo.drop(LEFT);
  const { text } = await Visitor.enter(new Hub(store), key);
  assert.deepEqual(text.trim().split("\n").sort(), ["arm = 3", "leg = 2", "seat = 1"]);
});

test("a page that leaves before the first try of the store knows what is not safe yet", async (t) => {
  const { hub, store, state, key, pass, ana, bo } = await scene(t);
  state.refuses = true;
  ana.write(0, "leg = 2\n", "seat = 1\n".length);
  const rest = left(ana)!;
  const gone = Promise.all([ana.drop(LEFT), bo.drop(LEFT)]);
  await pass(10_000);
  await gone;
  state.refuses = false;
  // Twice, as with two tabs.
  await comeBack(hub, key, rest);
  const back = await comeBack(new Hub(store), key, rest);
  await pass(3500);
  assert.equal(back.text, "leg = 2\n");
  assert.equal((await Visitor.enter(new Hub(store), key)).text, "leg = 2\n");
});

test("a server says only of what it saved itself that it is safe, and not of what another server could not save", async (t) => {
  const { hub: far, state, key, pass, ana, store } = await scene(t);
  // The same store by another way, which nobody refuses.
  const near = new Hub(store.inner);
  const bo = await Visitor.enter(near, key);
  state.refuses = true;
  state.tells = true;
  ana.write(0, "leg = 2\n");
  await pass(3500);
  assert.equal(ana.kept?.takesMore, false);
  assert.equal(bo.text, "leg = 2\nseat = 1\n", "the other server heard of it");
  bo.write(bo.text.length, "arm = 3\n");
  await pass(3500);
  // The connection of Ana ends, and the next one is on the server that can save.
  const again = await Visitor.enter(near, key, ana);
  const rest = left(again);
  assert.ok(rest, "her page still has something to keep");
  // Everybody leaves, and this server cannot save what it only heard.
  state.refusesAll = true;
  const gone = Promise.all([again, bo, ana].map((one) => one.drop(LEFT)));
  await pass(12_000);
  await gone;
  Object.assign(state, { refuses: false, refusesAll: false });
  void far;
  const back = await comeBack(new Hub(store.inner), key, rest!);
  await pass(3500);
  assert.deepEqual(back.text.trim().split("\n").sort(), ["arm = 3", "leg = 2", "seat = 1"]);
  assert.equal((await Visitor.enter(new Hub(store.inner), key)).text, back.text);
});

test("a page from before this hears nothing that it does not know", async (t) => {
  const { hub, state, key, pass, ana } = await scene(t);
  const old = await Visitor.enter(hub, key, undefined, null, false);
  state.refuses = true;
  ana.write(0, "leg = 2\n");
  await pass(3500);
  assert.equal(old.text, "leg = 2\nseat = 1\n");
  assert.equal(old.kept, null);
  assert.notEqual(old.closed, Closed.Garbled);
});

/** What the page does when the server ends its connection: it tries again, later each time. Returns how long that took. */
async function until(enter: () => Promise<Visitor>, pass: (ms: number) => Promise<void>): Promise<{ page: Visitor; seconds: number }> {
  let gone = 0;
  for (let wait = 250; gone < 120_000; wait = Math.min(wait * 2, 10_000)) {
    const page = await enter();
    await pass(500);
    gone += 500;
    if (page.closed === null) return { page, seconds: gone / 1000 };
    await pass(wait);
    gone += wait;
  }
  throw new Error("The page never got in.");
}

test("a page that brings the line of somebody who comes back at the same moment gets in with it", { timeout: 30_000 }, async (t) => {
  const { hub, store, state, key, pass, ana, bo } = await scene(t);
  state.refuses = true;
  ana.write(0, "leg = 2\n");
  await pass(3500);
  const gone = Promise.all([ana.drop(LEFT), bo.drop(LEFT)]);
  await pass(10_000);
  await gone;
  state.refuses = false;
  void hub;
  const next = new Hub(store);
  // Ana is there again, and what she has is still on its way.
  const back = new Visitor(next, key, ana);
  const { say } = back;
  const late: Parameters<Visitor["say"]>[] = [];
  const waiting = Promise.withResolvers<void>();
  back.say = (...message) => {
    late.push(message);
    if (message[0] === Kind.Change) waiting.resolve();
  };
  // Advancing the fake clock cannot finish the asynchronous handshake.
  // Bo must arrive while Ana's reply is actually in transit.
  await waiting.promise;
  assert.equal(back.closed, null);
  bo.write(bo.text.length, "arm = 3\n");
  const first = await Visitor.enter(next, key, bo);
  await pass(500);
  assert.equal(first.closed, Closed.Lost, "the letters of Ana come from her");
  back.say = say;
  for (const message of late) back.say(...message);
  const { page } = await until(() => Visitor.enter(next, key, bo), pass);
  for (const one of [page, back]) assert.deepEqual(one.text.trim().split("\n"), ["leg = 2", "seat = 1", "arm = 3"]);
});

/** Ana and Bo on one server, Dan on another one that knows Ana. Then the store refuses everything, and Ana writes. */
async function twoServers(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "error", () => {});
  const { store, state } = refusing();
  const [one, two] = [new Hub(store), new Hub(store.inner)];
  const key = newKey();
  await makeRoom(one, key, "seat = 1\n");
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 250) {
      t.mock.timers.tick(250);
      for (let i = 0; i < 30; i++) await Promise.resolve();
    }
  };
  const dan = await Visitor.enter(two, key);
  const entering = [Visitor.enter(one, key), Visitor.enter(one, key)];
  await pass(1500);
  const [ana, bo] = await Promise.all(entering);
  ana.appear("Ana");
  await pass(500);
  assert.deepEqual(dan.others, ["Ana"]);
  state.refusesAll = true;
  ana.write(0, "leg = 2\n");
  bo.write(bo.text.length, "arm = 3\n");
  return { state, two, key, pass, ana, bo, dan };
}

test("who changes the server while the store refuses gets in soon, with a line that the next server never heard", async (t) => {
  const { two, key, pass, bo, dan } = await twoServers(t);
  void bo.drop();
  const { page, seconds } = await until(() => Visitor.enter(two, key, bo), pass);
  t.diagnostic(`Bo was away for ${seconds} seconds`);
  assert.ok(seconds < 5, `${seconds} seconds`);
  assert.equal(page.text, "leg = 2\nseat = 1\narm = 3\n");
  assert.equal(dan.text, page.text);
});

test("as soon as the servers hear each other again, nobody writes under the number of somebody on the other one", async (t) => {
  const { state, two, key, pass, ana, bo, dan } = await twoServers(t);
  void bo.drop();
  await until(() => Visitor.enter(two, key, bo), pass);
  state.refusesAll = false;
  dan.write(dan.text.length, "top = 4\n");
  await pass(1500);
  assert.equal(dan.text, ana.text);
  const guest = await Visitor.enter(two, key);
  guest.doc.clientID = ana.doc.clientID;
  guest.write(0, "mine = 5\n");
  assert.equal(guest.closed, Closed.Lost);
  ana.write(0, "work = 6\n");
  await pass(1500);
  assert.ok(dan.text.startsWith("work = 6\n"));
  assert.equal(dan.text, ana.text);
});
