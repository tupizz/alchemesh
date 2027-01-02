/** Several people, on one server and on two that only share a store. */
import assert from "node:assert/strict";
import { after, before, describe, mock, test, type TestContext } from "node:test";
import * as encoding from "lib0/encoding";
import { encodeStateAsUpdate, encodeStateVector } from "yjs";
import { fromHash, type Key, newKey, roomOf, toHash, toView } from "../../src/room/key.ts";
import { Closed, Kind, LEFT, LIMITS } from "../../src/room/protocol.ts";
import { scriptOf } from "../../src/room/script.ts";
import { Hub } from "../../src/room/server/hub.ts";
import { RedisStore } from "../../src/room/server/redis-store.ts";
import { report } from "../../src/room/server/report.ts";
import { createRoom, storeFor } from "../../src/room/server/rooms.ts";
import { type Kept, type Listener, MemoryStore, type RoomStore } from "../../src/room/server/store.ts";
import { closeAll, makeRoom, presenceOf, until, Visitor } from "../fakes/people.ts";
import { type LocalRedis, startLine, startRedis } from "../fakes/redis.ts";

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const LOST = "rooms: the last changes of a room were lost, because the store did not take them";

/** What the store does from now on waits until the function that this returns is called. */
function holdBack(t: TestContext, store: RoomStore, what: "append" | "delete"): () => void {
  const silence = Promise.withResolvers<void>();
  const work = store[what].bind(store) as (...args: unknown[]) => Promise<unknown>;
  Object.assign(store, { [what]: (...args: unknown[]) => silence.promise.then(() => work(...args)) });
  t.after(() => silence.resolve());
  return silence.resolve;
}

describe("the link", () => {
  test("a link to look does not tell how to edit, and both lead to the same room", async () => {
    const edit = newKey();
    const view = await toView(edit);
    assert.equal(await roomOf(edit), await roomOf(view));
    assert.notEqual(view.code, edit.code);
    // Someone who only has the link to look and claims to edit asks for another room.
    assert.notEqual(await roomOf({ access: "edit", code: view.code }), await roomOf(edit));
  });

  test("a code has 128 random bits and goes after #, which browsers never send", () => {
    const codes = Array.from({ length: 200 }, () => newKey().code);
    assert.equal(new Set(codes).size, 200);
    for (const code of codes) assert.equal(atob(code.replaceAll("-", "+").replaceAll("_", "/")).length, 16);
    const key = newKey();
    assert.equal(toHash(key), `#edit=${key.code}`);
    assert.deepEqual(fromHash(toHash(key)), key);
  });

  for (const hash of ["", "#s=abc", "#edit=short", `#edit=${"a".repeat(23)}`, `#admin=${"a".repeat(22)}`, `#edit=${"/".repeat(22)}`]) {
    test(`"${hash}" is not a link to a room`, () => assert.equal(fromHash(hash), null));
  }
});

describe("on one server", () => {
  async function room(script = "seat\n") {
    const store = new MemoryStore();
    const hub = new Hub(store);
    const key = newKey();
    await makeRoom(hub, key, script);
    return { store, hub, key };
  }

  test("two people write in the same place at the same time and see the same text, with every letter", async () => {
    const { hub, key } = await room("");
    const [ana, leo] = [await Visitor.enter(hub, key), await Visitor.enter(hub, key)];
    for (let i = 0; i < 10; i++) {
      ana.write(0, "a");
      leo.write(leo.text.length, "l");
    }
    assert.equal(ana.text, leo.text);
    assert.equal([...ana.text].sort().join(""), "a".repeat(10) + "l".repeat(10));
  });

  test("a code that leads nowhere is refused", async () => {
    const { hub } = await room();
    assert.equal((await Visitor.enter(hub, newKey())).closed, Closed.Missing);
  });

  test("someone with the link to look reads everything and changes nothing, even with a page of their own", async () => {
    const { hub, key } = await room();
    const [ana, eva] = [await Visitor.enter(hub, key), await Visitor.enter(hub, await toView(key))];
    ana.write(0, "a ");
    assert.equal(eva.text, "a seat\n");
    eva.write(0, "vandal ");
    assert.equal(eva.closed, Closed.ReadOnly);
    assert.equal(ana.text, "a seat\n");
    assert.equal((await Visitor.enter(hub, key)).text, "a seat\n");
  });

  test("the thirteenth person does not fit, until someone leaves", async () => {
    const { hub, key } = await room();
    const people = [];
    for (let i = 0; i < LIMITS.people; i++) people.push(await Visitor.enter(hub, key));
    assert.deepEqual(people.map(({ closed }) => closed), Array(12).fill(null));
    assert.equal((await Visitor.enter(hub, key)).closed, Closed.Full);
    await people[0].drop(LEFT);
    assert.equal((await Visitor.enter(hub, key)).closed, null);
  });

  test("whoever can edit has a place, however many people only look", async () => {
    const { hub, key } = await room();
    const look = await toView(key);
    const enter = (key: Key) => Promise.all(Array.from({ length: LIMITS.people }, () => Visitor.enter(hub, key)));
    const open = Array(LIMITS.people).fill(null);
    assert.deepEqual((await enter(look)).map(({ closed }) => closed), open);
    assert.equal((await Visitor.enter(hub, look)).closed, Closed.Full);
    const editors = await enter(key);
    assert.deepEqual(editors.map(({ closed }) => closed), open);
    assert.equal((await Visitor.enter(hub, key)).closed, Closed.Full);
    await editors[0].drop(LEFT);
    assert.equal((await Visitor.enter(hub, look)).closed, Closed.Full);
    assert.equal((await Visitor.enter(hub, key)).closed, null);
  });

  test("everybody on a server that runs the code of before counts as somebody who can edit", async () => {
    const { hub, key, store } = await room();
    const ana = await Visitor.enter(hub, key);
    const hello = encoding.encode((encoder) => {
      encoding.writeVarString(encoder, "the server of before");
      encoding.writeVarUint(encoder, 3);
      encoding.writeVarUint(encoder, LIMITS.people - 2);
      encoding.writeUint8(encoder, 0);
      encoding.writeVarUint8Array(encoder, encodeStateVector(ana.doc));
    });
    await store.tell(await roomOf(key), hello);
    assert.equal((await Visitor.enter(hub, key)).closed, null);
    assert.equal((await Visitor.enter(hub, key)).closed, Closed.Full);
  });

  test("who only looks is seen by the others, and never with something in the hand or a model at work", async () => {
    const { hub, key } = await room();
    const [ana, bo, eve] = [await Visitor.enter(hub, key), await Visitor.enter(hub, key), await Visitor.enter(hub, await toView(key))];
    for (const [visitor, name] of [[bo, "Bo"], [eve, "Eve"]] as const) {
      visitor.say(Kind.Presence, presenceOf(visitor.doc.clientID, 1, { name, selected: "seat", builds: true, holds: 0 }));
    }
    assert.deepEqual(ana.presence.getStates().get(bo.doc.clientID), { name: "Bo", selected: "seat", builds: true, holds: 0 });
    assert.deepEqual(ana.presence.getStates().get(eve.doc.clientID), { name: "Eve", selected: "seat", builds: false, holds: null });
    await eve.drop(LEFT);
    assert.deepEqual(ana.others, ["Bo"]);
  });

  test("a script over 100 KB is refused, and the others keep the one they had", async () => {
    const { hub, key } = await room("x".repeat(LIMITS.script - 10));
    const [ana, leo] = [await Visitor.enter(hub, key), await Visitor.enter(hub, key)];
    ana.write(0, "y".repeat(10));
    assert.equal(ana.closed, null);
    ana.write(0, "z");
    assert.equal(ana.closed, Closed.TooLong);
    assert.equal(leo.text.length, LIMITS.script);
    // The room still works for the others.
    leo.write(0, "", 5);
    assert.equal((await Visitor.enter(hub, key)).text.length, LIMITS.script - 5);
  });

  test("more than 30 messages in a second end the connection", async () => {
    const { hub, key } = await room();
    const ana = await Visitor.enter(hub, key);
    for (let i = 0; i < 40; i++) ana.appear(`ana ${i}`);
    assert.equal(ana.closed, Closed.TooFast);
  });

  test("30 messages a second go on for as long as the person wants", async () => {
    const { hub, key } = await room();
    const ana = await Visitor.enter(hub, key);
    for (let i = 0; i < 50; i++) {
      ana.appear(`ana ${i}`);
      await settle(36);
    }
    assert.equal(ana.closed, null);
  });

  const garbage: Record<string, (ana: Visitor) => void> = {
    "bytes that mean nothing": (ana) => ana.sayRaw(new Uint8Array([9, 9, 9])),
    "a change that is cut": (ana) => ana.say(Kind.Change, new Uint8Array([1, 200])),
    "an empty message": (ana) => ana.sayRaw(new Uint8Array()),
    "presence that is not JSON": (ana) => ana.say(Kind.Presence, new Uint8Array([1, 5, 1, 3, 97, 98, 99])),
    "presence that is a text": (ana) => ana.say(Kind.Presence, presenceOf(ana.doc.clientID, 1, "me")),
    "presence that is huge": (ana) => ana.say(Kind.Presence, presenceOf(ana.doc.clientID, 1, { name: "x".repeat(3000) })),
    "presence of someone else": (ana) => ana.say(Kind.Presence, presenceOf(5, 1, { name: "leo" })),
    "a line that ends as in Windows": (ana) => ana.write(0, "a\r\n"),
    "a script with something that is not text": (ana) => {
      const before = encodeStateVector(ana.doc);
      scriptOf(ana.doc).insertEmbed(0, { image: "x" });
      ana.say(Kind.Change, encodeStateAsUpdate(ana.doc, before));
    },
  };
  for (const [what, send] of Object.entries(garbage)) {
    test(`${what} ends that connection and no other`, async () => {
      const { hub, key } = await room();
      const [ana, leo] = [await Visitor.enter(hub, key), await Visitor.enter(hub, key)];
      send(ana);
      assert.equal(ana.closed, Closed.Garbled);
      leo.write(0, "a ");
      assert.equal(leo.closed, null);
      assert.equal((await Visitor.enter(hub, key)).text, "a seat\n");
    });
  }

  test("what someone wrote while the connection was down reaches the others when they come back", async () => {
    const { hub, key } = await room();
    const [ana, leo] = [await Visitor.enter(hub, key), await Visitor.enter(hub, key)];
    await ana.drop();
    ana.write(0, "ana ");
    leo.write(leo.text.length, "leo");
    const back = await Visitor.enter(hub, key, ana);
    await settle();
    assert.equal(back.text, "ana seat\nleo");
    assert.equal(leo.text, "ana seat\nleo");
  });

  test("nobody sees a person blink when their connection drops and comes back", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { hub, key } = await room();
    const [ana, leo] = [await Visitor.enter(hub, key), await Visitor.enter(hub, key)];
    ana.appear("ana");
    const seen: string[][] = [];
    leo.presence.on("change", () => seen.push(leo.others));
    void ana.drop();
    assert.deepEqual(leo.others, ["ana"]);
    const back = await Visitor.enter(hub, key, ana);
    back.appear("ana");
    t.mock.timers.tick(20_000);
    assert.deepEqual(leo.others, ["ana"]);
    assert.ok(seen.every((others) => others.length === 1));

    void back.drop();
    t.mock.timers.tick(20_000);
    assert.deepEqual(leo.others, []);
  });

  test("someone who comes back takes the place of their dead connection, even in a full room", async () => {
    const { hub, key } = await room();
    const people: Visitor[] = [];
    for (let i = 0; i < LIMITS.people; i++) people.push(await Visitor.enter(hub, key));
    people[0].appear("ana");
    let blinks = 0;
    people[1].presence.on("change", () => (blinks += people[1].others.length ? 0 : 1));
    const back = await Visitor.enter(hub, key, people[0]);
    assert.equal(back.closed, null);
    assert.equal(blinks, 0);
    assert.equal(people[0].closed, Closed.Lost);
  });

  test("nobody can pass for someone else to throw them out", async () => {
    const { hub, key } = await room();
    const ana = await Visitor.enter(hub, key);
    const thief = await Visitor.enter(hub, await toView(key), { doc: ana.doc, presence: ana.presence, secret: "another secret of a thief" } as Visitor);
    assert.equal(thief.closed, Closed.Garbled);
    assert.equal(ana.closed, null);
  });

  test("a connection that says nothing for 45 seconds is over, and one that asks now and then is not", async (t) => {
    const { hub, key } = await room();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const [ana, leo] = [await Visitor.enter(hub, key), await Visitor.enter(hub, key)];
    for (const visitor of [ana, leo]) visitor.say(Kind.Ask, encodeStateVector(visitor.doc));
    for (let i = 0; i < 6; i++) {
      t.mock.timers.tick(8_000);
      ana.say(Kind.Ask, encodeStateVector(ana.doc));
    }
    assert.deepEqual([ana.closed, leo.closed], [null, Closed.Lost]);
  });

  test("a person who leaves is gone at once", async () => {
    const { hub, key } = await room();
    const [ana, leo] = [await Visitor.enter(hub, key), await Visitor.enter(hub, key)];
    ana.appear("ana");
    assert.deepEqual(leo.others, ["ana"]);
    void ana.drop(LEFT);
    assert.deepEqual(leo.others, []);
  });

  test("the last change is there after everyone left", async () => {
    const { hub, key } = await room();
    const ana = await Visitor.enter(hub, key);
    ana.write(0, "last ");
    void ana.drop();
    assert.equal((await Visitor.enter(hub, key)).text, "last seat\n");
  });

  test("a store that fails for a while loses nothing", async () => {
    const { hub, key, store } = await room();
    const append = store.append.bind(store);
    store.append = async () => {
      throw new Error("out of reach");
    };
    const ana = await Visitor.enter(hub, key);
    ana.write(0, "a ");
    const open = (await hub.open(await roomOf(key), { pay: () => true, keep: () => {}, end: () => {} }))!;
    await open.save();
    store.append = append;
    ana.write(0, "still ");
    await open.save();
    await ana.drop();
    await hub.release(open);
    assert.equal((await Visitor.enter(new Hub(store), key)).text, "still a seat\n");
  });

  /** A store whose next saves fail, and what the log says meanwhile. */
  async function failing(t: TestContext, save: (n: number) => Promise<Kept> | null) {
    const { hub, key, store } = await room();
    const append = store.append.bind(store);
    let tries = 0;
    store.append = (name, change) => save(++tries) ?? append(name, change);
    const logged = t.mock.method(console, "error", () => {});
    return { hub, key, store, tries: () => tries, log: () => logged.mock.calls.map(({ arguments: words }) => words.join(" ")) };
  }
  const outOfReach = () => Promise.reject(new Error("out of reach"));

  test("the last words of a room are tried three times before it closes", async (t) => {
    const { hub, key, store, tries } = await failing(t, (n) => (n < 3 ? outOfReach() : null));
    const ana = await Visitor.enter(hub, key);
    ana.write(0, "last words and a ");
    await ana.drop(LEFT);
    assert.equal(tries(), 3);
    assert.equal((await Visitor.enter(new Hub(store), key)).text, "last words and a seat\n");
  });

  test("a room that cannot save its last words says so once in the log, and can be opened again", async (t) => {
    const { hub, key, tries, log } = await failing(t, outOfReach);
    const ana = await Visitor.enter(hub, key);
    ana.write(0, "my secret ");
    await ana.drop(LEFT);
    assert.equal(tries(), 3);
    assert.equal(log().filter((line) => line === LOST).length, 1);
    assert.doesNotMatch(log().join(), /secret|seat/);
    assert.equal((await Visitor.enter(hub, key)).text, "seat\n");
  });

  test("whoever comes while the last words are still on their way finds them, and does not wait", async (t) => {
    const { hub, key, store } = await room();
    holdBack(t, store, "append");
    const ana = await Visitor.enter(hub, key);
    ana.write(0, "a ");
    void ana.drop(LEFT);
    const start = performance.now();
    assert.equal((await Visitor.enter(hub, key)).text, "a seat\n");
    // Their page waits for 8 seconds, `OPEN_MS` in src/room/client/connection.ts.
    assert.ok(performance.now() - start < 4_000);
  });

  test("the server stays awake until the last words are safe, however long the store takes", async (t) => {
    const { hub, key, store } = await room();
    const speak = holdBack(t, store, "append");
    const ana = await Visitor.enter(hub, key);
    ana.write(0, "a ");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let maySleep = false;
    const gone = ana.drop(LEFT).then(() => (maySleep = true));
    for (let i = 0; i < 60; i++) (t.mock.timers.tick(1000), await new Promise((resolve) => setImmediate(resolve)));
    assert.equal(maySleep, false);
    speak();
    await gone;
    assert.equal((await Visitor.enter(new Hub(store), key)).text, "a seat\n");
  });

  test("words that do not fit when nobody is there to hear it are lost, and the log says so", async (t) => {
    const store = new MemoryStore({ space: { roomy: 0, toMake: 1_000, toWrite: 2_000 } });
    const hub = new Hub(store);
    const key = newKey();
    await makeRoom(hub, key, "seat\n");
    const [ana, eva] = [await Visitor.enter(hub, key), await Visitor.enter(hub, await toView(key))];
    ana.write(0, "x".repeat(3000));
    const logged = t.mock.method(console, "error", () => {});
    await Promise.all([ana.drop(LEFT), eva.drop(LEFT)]);
    assert.equal(logged.mock.calls.filter(({ arguments: [line] }) => line === LOST).length, 1);
    assert.equal((await Visitor.enter(hub, key)).text, "seat\n");
  });

  test("a room that cannot be deleted stays, and nobody is told that it went", async () => {
    const { hub, key, store } = await room();
    store.delete = async () => {
      throw new Error("out of reach");
    };
    const ana = await Visitor.enter(hub, key);
    ana.delete();
    await settle();
    assert.equal(ana.closed, null);
    assert.equal((await Visitor.enter(hub, key)).text, "seat\n");
  });

  test("a delete that worked is told to everyone, also when its answer got lost", async (t) => {
    t.mock.method(console, "error", () => {});
    const { hub, key, store } = await room();
    const remove = store.delete.bind(store);
    store.delete = async (name) => {
      await remove(name);
      throw new Error("the connection broke");
    };
    const [ana, leo] = [await Visitor.enter(hub, key), await Visitor.enter(hub, key)];
    ana.delete();
    await settle();
    assert.deepEqual([ana.closed, leo.closed], [Closed.Deleted, Closed.Deleted]);
  });

  test("people learn that their changes cannot be kept any more, instead of losing them later", async () => {
    const store = new MemoryStore({ space: { roomy: 0, toMake: 1_000, toWrite: 2_000 } });
    const hub = new Hub(store);
    const key = newKey();
    await makeRoom(hub, key, "seat\n");
    const ana = await Visitor.enter(hub, key);
    ana.write(0, "x".repeat(3000));
    const open = (await hub.open(await roomOf(key), { pay: () => true, keep: () => {}, end: () => {} }))!;
    await open.save();
    assert.equal(ana.closed, Closed.NoSpace);
    await hub.release(open);
    await ana.drop();
    assert.equal((await Visitor.enter(hub, key)).text, "seat\n");
  });

  test("a store that is out of reach says so instead of an empty room, and the log names it", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const { hub, key, store } = await room();
    store.load = async () => {
      throw new Error("out of reach");
    };
    const ana = await Visitor.enter(hub, key);
    assert.equal(ana.closed, Closed.Lost);
    await ana.drop();
    assert.deepEqual(logged.mock.calls.map(({ arguments: words }) => words.join(" ")), ["rooms: the store failed (Error)"]);
    assert.equal(await store.tell(await roomOf(key), new Uint8Array()), 0, "nothing stays behind that listens");
  });

  test("someone who cannot get in leaves nothing running on the server", async (t) => {
    t.mock.method(console, "error", () => {});
    const { hub, key, store } = await room();
    store.listen = async () => {
      throw new Error("out of reach");
    };
    const running = () => process.getActiveResourcesInfo().filter((what) => what === "Timeout").length;
    const before = running();
    const ana = await Visitor.enter(hub, key);
    assert.equal(ana.closed, Closed.Lost);
    await ana.drop();
    ana.doc.destroy();
    assert.ok(running() <= before);
  });
});

/** What must hold whatever is between the servers. */
function betweenServers(name: string, stores: () => { one: RoomStore; two: RoomStore } | null) {
  describe(name, () => {
    const world = async (t: { skip: (why: string) => void }, script = "seat\n") => {
      const pair = stores();
      if (!pair) return t.skip("There is no Redis here.");
      const [one, two] = [new Hub(pair.one), new Hub(pair.two)];
      const key = newKey();
      await makeRoom(one, key, script);
      return { one, two, key, pair };
    };
    const leave = (...people: Visitor[]) => Promise.all(people.map((person) => person.drop(LEFT)));

    test("people on two servers see the same text and each other", async (t) => {
      const { one, two, key } = (await world(t)) ?? {};
      if (!one || !two || !key) return;
      const ana = await Visitor.enter(one, key);
      ana.appear("ana");
      const leo = await Visitor.enter(two, key);
      leo.appear("leo");
      await until(() => ana.others.join() === "leo" && leo.others.join() === "ana", "each other");
      ana.write(0, "a ");
      leo.write(leo.text.length, "leg\n");
      await until(() => ana.text === "a seat\nleg\n" && leo.text === ana.text, "the same text");
      void ana.drop(LEFT);
      await until(() => !leo.others.length, "ana to be gone");
      await leave(leo);
    });

    test("a change that was not saved yet reaches someone who arrives on another server", async (t) => {
      const { one, two, key } = (await world(t)) ?? {};
      if (!one || !two || !key) return;
      const ana = await Visitor.enter(one, key);
      ana.write(0, "fresh ");
      const leo = await Visitor.enter(two, key);
      await until(() => leo.text === "fresh seat\n", "the fresh text");
      await leave(ana, leo);
    });

    test("the twelve people count on every server", async (t) => {
      const { one, two, key } = (await world(t)) ?? {};
      if (!one || !two || !key) return;
      const people = [];
      for (let i = 0; i < LIMITS.people; i++) people.push(await Visitor.enter(i % 2 ? one : two, key));
      await settle(100);
      assert.equal((await Visitor.enter(one, key)).closed, Closed.Full);
      assert.equal((await Visitor.enter(two, key)).closed, Closed.Full);
      await leave(...people);
    });

    test("nobody can be somebody else on another server, and that person comes in there", async (t) => {
      const { one, two, key } = (await world(t)) ?? {};
      if (!one || !two || !key) return;
      const [ana, bo] = [await Visitor.enter(one, key), await Visitor.enter(two, key)];
      ana.appear("Ana");
      await until(() => bo.others.length === 1, "Ana");
      const mask = { doc: ana.doc, presence: ana.presence, secret: crypto.randomUUID() } as Visitor;
      for (const as of [key, await toView(key)]) assert.equal((await Visitor.enter(two, as, mask)).closed, Closed.Garbled);
      const cy = await Visitor.enter(two, key);
      assert.deepEqual(cy.others, ["Ana"]);
      // Her connection breaks, and the next one ends up on the other server.
      void ana.drop();
      const back = await Visitor.enter(two, key, ana);
      assert.equal(back.closed, null);
      back.write(0, "back ");
      assert.equal(bo.text, "back seat\n");
      await leave(back, bo, cy);
    });

    test("whoever can edit has a place when the people who only look are on another server", async (t) => {
      const { one, two, key } = (await world(t)) ?? {};
      if (!one || !two || !key) return;
      const look = await toView(key);
      const people = [await Visitor.enter(two, key)];
      for (let i = 0; i < LIMITS.people - 1; i++) people.push(await Visitor.enter(one, look));
      await settle(100);
      assert.equal((await Visitor.enter(two, look)).closed, Closed.Full);
      const bo = await Visitor.enter(two, key);
      assert.equal(bo.closed, null);
      await leave(bo, ...people);
    });

    test("a server that dies takes nothing with it that another one heard", async (t) => {
      const { one, two, key, pair } = (await world(t)) ?? {};
      if (!one || !two || !key || !pair) return;
      const ana = await Visitor.enter(one, key);
      const leo = await Visitor.enter(two, key);
      // The server of Ana never saves.
      const dead = Promise.withResolvers<"kept">();
      t.after(() => dead.resolve("kept"));
      pair.one.append = () => dead.promise;
      ana.write(0, "a ");
      await until(() => leo.text === "a seat\n", "the text of Ana");
      // And now it is gone, so it answers nobody.
      pair.one.tell = async () => 0;
      leo.write(0, "still ");
      await leo.drop(LEFT);
      assert.equal((await Visitor.enter(new Hub(pair.two), key)).text, "still a seat\n");
    });

    test("whoever can edit deletes the room for everyone, on every server", async (t) => {
      const { one, two, key } = (await world(t)) ?? {};
      if (!one || !two || !key) return;
      const [ana, leo, eva] = [await Visitor.enter(one, key), await Visitor.enter(two, key), await Visitor.enter(two, await toView(key))];
      eva.delete();
      assert.equal(eva.closed, Closed.ReadOnly);
      leo.write(0, "late ");
      ana.delete();
      await until(() => ana.closed !== null && leo.closed !== null, "both to be out");
      assert.deepEqual([ana.closed, leo.closed], [Closed.Deleted, Closed.Deleted]);
      await leave(ana, leo);
      assert.equal((await Visitor.enter(one, key)).closed, Closed.Missing);
      assert.equal((await Visitor.enter(two, key)).closed, Closed.Missing);
    });

    test("a delete that takes long is told to everyone, also when whoever asked for it is gone", async (t) => {
      const { one, two, key, pair } = (await world(t)) ?? {};
      if (!one || !two || !key || !pair) return;
      const speak = holdBack(t, pair.one, "delete");
      const [ana, eva] = [await Visitor.enter(one, key), await Visitor.enter(two, key)];
      ana.delete();
      let maySleep = false;
      const gone = ana.drop(LEFT).then(() => (maySleep = true));
      const leo = await Visitor.enter(one, key);
      await settle(100);
      assert.deepEqual([leo.closed, eva.closed, maySleep], [null, null, false]);
      speak();
      await until(() => leo.closed !== null && eva.closed !== null, "both to be out");
      assert.deepEqual([leo.closed, eva.closed], [Closed.Deleted, Closed.Deleted]);
      await gone;
      await leave(leo, eva);
    });

    test("a room that someone deletes while the last words of another are on their way stays gone", async (t) => {
      const { one, two, key, pair } = (await world(t)) ?? {};
      if (!one || !two || !key || !pair) return;
      const logged = t.mock.method(console, "error", () => {});
      const speak = holdBack(t, pair.one, "append");
      const [ana, eva] = [await Visitor.enter(one, key), await Visitor.enter(two, key)];
      ana.write(0, "a ");
      const gone = ana.drop(LEFT);
      eva.delete();
      await until(() => eva.closed !== null, "the delete");
      speak();
      await gone;
      assert.equal(await pair.two.load(await roomOf(key)), null);
      assert.ok(logged.mock.calls.every(({ arguments: [line] }) => line !== LOST));
      await leave(eva);
    });

    test("someone who comes back while the last words are on their way hears the other server as before", async (t) => {
      const { one, two, key, pair } = (await world(t)) ?? {};
      if (!one || !two || !key || !pair) return;
      const speak = holdBack(t, pair.one, "append");
      const [ana, eva] = [await Visitor.enter(one, key), await Visitor.enter(two, key)];
      ana.write(0, "a ");
      const gone = ana.drop(LEFT);
      await settle(100);
      eva.write(eva.text.length, "while away\n");
      const back = await Visitor.enter(one, key);
      await until(() => back.text === "a seat\nwhile away\n" && eva.text === back.text, "what each one missed");
      speak();
      await gone;
      eva.write(0, "still ");
      back.write(back.text.length, "here\n");
      await until(() => back.text === "still a seat\nwhile away\nhere\n" && eva.text === back.text, "each other, after the save");
      await leave(back, eva);
      assert.equal((await Visitor.enter(two, key)).text, "still a seat\nwhile away\nhere\n");
    });

    for (const [hears, what] of [[true, "are with another server that heard them, and the log is silent"], [false, "are lost when the other server did not hear them, and the log says so"]] as const) {
      test(`last words that the store refuses ${what}`, async (t) => {
        const { one, two, key, pair } = (await world(t)) ?? {};
        if (!one || !two || !key || !pair) return;
        const logged = t.mock.method(console, "error", () => {});
        const [ana, eva] = [await Visitor.enter(one, key), await Visitor.enter(two, key)];
        const refuses = async () => {
          throw new Error("out of reach");
        };
        pair.one.append = refuses;
        if (!hears) pair.one.tell = refuses;
        ana.write(0, "a ");
        await ana.drop(LEFT);
        assert.equal(logged.mock.calls.filter(({ arguments: [line] }) => line === LOST).length, hears ? 0 : 1);
        assert.equal(eva.text, hears ? "a seat\n" : "seat\n");
        await leave(eva);
        assert.equal((await Visitor.enter(new Hub(pair.two), key)).text, hears ? "a seat\n" : "seat\n");
      });
    }

    test("a person who is alone costs nothing while they look around", async (t) => {
      const { one, key, pair } = (await world(t)) ?? {};
      if (!one || !key || !pair) return;
      const ana = await Visitor.enter(one, key);
      let told = 0;
      const tell = pair.one.tell.bind(pair.one);
      pair.one.tell = (...args) => (told++, tell(...args));
      for (let i = 0; i < 10; i++) ana.appear(`ana ${i}`);
      await settle(300);
      assert.equal(told, 0);
      await leave(ana);
    });
  });
}

betweenServers("on two servers with one memory", () => {
  const store = new MemoryStore();
  const view = () => Object.assign(Object.create(null), Object.fromEntries((["create", "load", "append", "delete", "listen", "tell", "count"] as const).map((name) => [name, store[name].bind(store)]))) as RoomStore;
  return { one: view(), two: view() };
});

let redis: LocalRedis | null = null;
const opened: RedisStore[] = [];
before(async () => {
  redis = await startRedis();
  if (!redis && process.env.CI) throw new Error("CI must test the rooms on Redis.");
});
after(async () => {
  await closeAll();
  for (const store of opened) store.close();
  await redis?.stop();
});
betweenServers("on two servers with a Redis", () => {
  if (!redis) return null;
  const [one, two] = [new RedisStore(redis.url, "rooms"), new RedisStore(redis.url, "rooms")];
  opened.push(one, two);
  return { one, two };
});

test("two servers that stop hearing each other end with the same text, whoever hears again first", async () => {
  const memory = new MemoryStore();
  const ears = new Map<string, { deaf: boolean; listener: Listener }>();
  const hubOf = (name: string) => {
    const store: RoomStore = Object.create(memory);
    for (const method of ["create", "load", "append", "delete", "tell"] as const) store[method] = memory[method].bind(memory) as never;
    store.listen = (room, listener) => {
      const ear = { deaf: false, listener };
      ears.set(name, ear);
      return memory.listen(room, { ...listener, heard: (message) => ear.deaf || listener.heard(message) });
    };
    return new Hub(store);
  };
  const key = newKey();
  const [one, two] = [hubOf("one"), hubOf("two")];
  await makeRoom(one, key, "seat\n");
  const [ana, leo] = [await Visitor.enter(one, key), await Visitor.enter(two, key)];
  for (const ear of ears.values()) ear.deaf = true;
  ana.write(0, "a ");
  leo.write(leo.text.length, "leg\n");
  await settle(300);
  for (const name of ["one", "two"]) {
    const ear = ears.get(name)!;
    ear.deaf = false;
    ear.listener.missed();
    await settle(50);
  }
  await until(() => ana.text === "a seat\nleg\n" && leo.text === ana.text, "the same text on both servers");
  await Promise.all([ana.drop(LEFT), leo.drop(LEFT)]);
});

describe("when the way of a server to Redis fails", { concurrency: true }, () => {
  before(() => mock.method(console, "error", () => {}));
  after(() => mock.restoreAll());

  /** Two servers. The first one has a way of its own to Redis. */
  const world = async (t: TestContext) => {
    if (!redis) return t.skip("There is no Redis here.");
    const line = await startLine(redis.url);
    const [near, far] = [new RedisStore(line.url, "rooms"), new RedisStore(redis.url, "rooms")];
    t.after(async () => {
      for (const store of [near, far]) store.close();
      await line.stop();
    });
    const [one, two] = [new Hub(near), new Hub(far)];
    const key = newKey();
    await makeRoom(two, key, "seat\n");
    return { line, one, two, key, near };
  };

  test("the last words of a person arrive after seven seconds of silence, and the server may sleep right after", async (t) => {
    const { line, one, two, key, near } = (await world(t)) ?? {};
    if (!line || !one || !two || !key || !near) return;
    const ana = await Visitor.enter(one, key);
    line.hush();
    ana.write(0, "last ");
    const asleep = ana.drop(LEFT).then(() => near.close());
    await settle(7_000);
    line.speak();
    await asleep;
    assert.equal((await Visitor.enter(two, key)).text, "last seat\n");
  });

  test("a delete that waits for six seconds is told to everyone as soon as it is done, on every server", async (t) => {
    const { line, one, two, key } = (await world(t)) ?? {};
    if (!line || !one || !two || !key) return;
    const people = [await Visitor.enter(one, key), await Visitor.enter(one, key), await Visitor.enter(two, key)];
    line.hush();
    people[0].delete();
    await settle(6_000);
    assert.deepEqual(people.map(({ closed }) => closed), [null, null, null]);
    line.speak();
    await until(() => people.every(({ closed }) => closed !== null), "everyone to be out");
    assert.deepEqual(people.map(({ closed }) => closed), Array(3).fill(Closed.Deleted));
    await Promise.all(people.map((person) => person.drop(LEFT)));
  });

  test("people whose server could not hear that the room was deleted learn it when it hears again", async (t) => {
    const { line, one, two, key } = (await world(t)) ?? {};
    if (!line || !one || !two || !key) return;
    const [ana, eva] = [await Visitor.enter(one, key), await Visitor.enter(two, key)];
    await line.cut();
    eva.delete();
    await until(() => eva.closed === Closed.Deleted, "the delete");
    await line.mend();
    await until(() => ana.closed !== null, "the first server to learn it");
    assert.equal(ana.closed, Closed.Missing);
    await Promise.all([ana, eva].map((person) => person.drop(LEFT)));
  });

  test("whoever knocks at a server whose connections died without a word gets in", async (t) => {
    const { line, one, key } = (await world(t)) ?? {};
    if (!line || !one || !key) return;
    await (await Visitor.enter(one, key)).drop(LEFT);
    line.strand();
    const ana = await Visitor.enter(one, key);
    assert.deepEqual([ana.closed, ana.text], [null, "seat\n"]);
    await ana.drop(LEFT);
  });
});

test("servers that lose Redis for a moment catch up when it is back", async (t) => {
  if (!redis) return t.skip("There is no Redis here.");
  const { Redis } = await import("ioredis");
  // A database of its own, to know which connections to end when other tests use the same Redis.
  const pair = [new RedisStore(`${redis.url}/7`, "drop"), new RedisStore(`${redis.url}/7`, "drop")];
  opened.push(...pair);
  const [one, two] = pair.map((store) => new Hub(store));
  const key = newKey();
  await makeRoom(one, key, "seat\n");
  const [ana, leo] = [await Visitor.enter(one, key), await Visitor.enter(two, key)];
  const admin = new Redis(redis.url);
  const ears = String(await admin.call("CLIENT", "LIST", "TYPE", "pubsub")).split("\n").filter((line) => line.includes(" db=7 "));
  assert.equal(ears.length, 2);
  for (const ear of ears) await admin.call("CLIENT", "KILL", "ID", /^id=(\d+)/.exec(ear)![1]);
  ana.write(0, "a ");
  leo.write(leo.text.length, "leg\n");
  await until(() => ana.text === "a seat\nleg\n" && leo.text === ana.text, "the same text after the drop");
  admin.disconnect();
  await Promise.all([ana.drop(LEFT), leo.drop(LEFT)]);
});

describe("making a room", () => {
  const ask = (body: unknown, headers: Record<string, string> = { "sec-fetch-site": "same-origin", "x-real-ip": "1.2.3.4" }) =>
    new Request("https://alchemesh.test/api/rooms", { method: "POST", headers, body: JSON.stringify(body) });

  test("answers with a code to edit, and the scene is in the room", async () => {
    const store = new MemoryStore();
    const answer = await createRoom(ask({ script: "seat\n" }), store);
    assert.equal(answer.status, 200);
    const key = (await answer.json()) as Key;
    assert.equal((await Visitor.enter(new Hub(store), key)).text, "seat\n");
  });

  test("a site without a store has no rooms, and memory only counts when asked for", async () => {
    assert.equal((await createRoom(ask({ script: "" }), storeFor({}))).status, 404);
    assert.ok(storeFor({ ROOMS: "memory" }) instanceof MemoryStore);
  });

  test("another site, a script that is too long and a body that is not one are refused", async () => {
    const store = new MemoryStore();
    assert.equal((await createRoom(ask({ script: "" }, { "sec-fetch-site": "cross-site" }), store)).status, 403);
    assert.equal((await createRoom(ask({ script: "" }, {}), store)).status, 403);
    assert.equal((await createRoom(ask({ script: "x".repeat(LIMITS.script + 1) }), store)).status, 413);
    assert.equal((await createRoom(ask("nothing"), store)).status, 413);
  });

  // The limits start again at each full hour, and the test may run at that moment.
  const stopTime = (t: TestContext) => t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 12, 30) });

  test("one address cannot fill the store", async (t) => {
    stopTime(t);
    const store = new MemoryStore();
    const statuses = [];
    for (let i = 0; i < 31; i++) statuses.push((await createRoom(ask({ script: "" }), store)).status);
    assert.deepEqual(statuses.slice(29), [200, 429]);
    assert.equal((await createRoom(ask({ script: "" }, { "sec-fetch-site": "same-origin", "x-real-ip": "5.6.7.8" }), store)).status, 200);
  });

  test("whoever is refused while an hour ends can make a room in the next one", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 12, 59, 59, 900) });
    const store = new MemoryStore();
    const mine = () => createRoom(ask({ script: "" }, { "sec-fetch-site": "same-origin", "x-real-ip": "5.6.7.9" }), store);
    for (let i = 0; i < 30; i++) assert.equal((await mine()).status, 200);
    const count = store.count.bind(store);
    // The answer of the store takes a moment, and the hour ends in it.
    store.count = async (...what) => {
      const counted = await count(...what);
      t.mock.timers.setTime(Date.UTC(2026, 0, 1, 13, 0, 0, 100));
      return counted;
    };
    assert.equal((await mine()).status, 429);
    t.mock.timers.setTime(Date.UTC(2026, 0, 1, 13, 0, 1));
    assert.equal((await mine()).status, 200);
  });

  test("many addresses together cannot fill it either", async (t) => {
    stopTime(t);
    const store = new MemoryStore();
    const from = (i: number) => ask({ script: "" }, { "sec-fetch-site": "same-origin", "x-real-ip": `10.0.${i >> 8}.${i & 255}` });
    const made = await Promise.all(Array.from({ length: 600 }, (_, i) => createRoom(from(i), store)));
    assert.ok(made.every(({ status }) => status === 200));
    assert.equal((await createRoom(from(600), store)).status, 429);
  });

  test("when the space for rooms is used up the answer says so, and what else to do", async () => {
    const store = new MemoryStore({ space: { roomy: 0, toMake: 3_000, toWrite: 5_000 } });
    const script = "x".repeat(1000);
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push(await createRoom(ask({ script }), store));
    assert.deepEqual(statuses.map(({ status }) => status), [200, 200, 507]);
    assert.match(((await statuses[2].json()) as { message: string }).message, /no space.*Copy link/);
  });

  test("the log says why Redis refused, and not with which words", (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const refused = Object.assign(new Error("OOM command not allowed when used memory > 'maxmemory'. script: a secret seat"), { name: "ReplyError", command: { args: ["a secret seat"] } });
    report(refused);
    report(Object.assign(new Error("connect ECONNREFUSED 10.0.0.1"), { code: "ECONNREFUSED" }));
    assert.deepEqual(logged.mock.calls.map(({ arguments: words }) => words.join(" ")), ["rooms: the store failed (ReplyError OOM)", "rooms: the store failed (Error ECONNREFUSED)"]);
  });

  test("a store that is out of reach is an answer, not a crash", async () => {
    const store = new MemoryStore();
    store.create = async () => {
      throw new Error("out of reach");
    };
    assert.equal((await createRoom(ask({ script: "" }), store)).status, 503);
  });
});

test("people who never stop do not use up the store: after a while the servers speak once a second", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(performance, "now", () => Date.now());
  const store = new MemoryStore();
  const key = newKey();
  const [near, far] = [new Hub(store), new Hub(store)];
  await makeRoom(near, key, "a = box(1, 1, 1)");
  const entered = [Visitor.enter(near, key), Visitor.enter(far, key)];
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  for (let i = 0; i < 20; i++) (await turn(), t.mock.timers.tick(100));
  const [ana, bo] = await Promise.all(entered);
  const told = t.mock.method(store, "tell");
  const saved = t.mock.method(store, "append");

  const wait = async (ms: number) => {
    for (let i = 0; i < ms; i += 50) (t.mock.timers.tick(50), await turn());
  };
  ana.write(0, "#");
  await wait(250);
  assert.equal(bo.text[0], "#", "the first change arrives at once");
  for (let i = 0; i < 6000; i++) {
    if (i % 20 === 0) ana.write(0, String((i / 20) % 10));
    ana.appear(`ana ${i}`);
    if (i % 80 === 0) bo.say(Kind.Ask, encodeStateVector(bo.doc));
    await wait(100);
  }
  await wait(1000);
  assert.equal(bo.text, ana.text);
  // Ten minutes: 300 to begin with, and then one a second. Without a limit it is 3000.
  assert.ok(told.mock.callCount() < 1000, String(told.mock.callCount()));
  assert.ok(saved.mock.callCount() <= 201, String(saved.mock.callCount()));
  await Promise.all([ana.drop(4000), bo.drop(4000)]);
});
