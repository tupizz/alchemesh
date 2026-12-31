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

/** A store that can refuse everything, and keeps what it had. */
function refusing() {
  const inner = new MemoryStore();
  const state = { refuses: false };
  const store = new Proxy(inner, {
    get: (_, name) => async (...args: never[]) => {
      if (state.refuses && name !== "close") throw new Error("ERR max requests limit exceeded");
      return (inner[name as keyof RoomStore] as (...args: never[]) => unknown).apply(inner, args);
    },
  });
  return { store, state };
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
