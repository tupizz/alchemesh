/** A guest who can edit runs a program of their own. Whatever it sends, the work of the others arrives and stays. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { ChangeSet, type ChangeSpec, Text } from "@codemirror/state";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, Map as YMap, type Text as YText } from "yjs";
import { Binding } from "../../src/room/client/binding.ts";
import { newKey, roomOf } from "../../src/room/key.ts";
import { Closed, Kind, LIMITS } from "../../src/room/protocol.ts";
import { scriptOf } from "../../src/room/script.ts";
import { Hub } from "../../src/room/server/hub.ts";
import { MemoryStore } from "../../src/room/server/store.ts";
import { closeAll, makeRoom, Visitor } from "../fakes/people.ts";

after(closeAll);

/** Somebody with the real binding of the page, and an editor that is only a text. */
class Writer {
  readonly visitor: Visitor;
  readonly #binding: Binding;
  text = "";

  constructor(visitor: Visitor) {
    this.visitor = visitor;
    const editor = this;
    this.#binding = new Binding(
      visitor.doc,
      {
        get text() {
          return editor.text;
        },
        receive: (changes: ChangeSpec[]) => this.#apply(ChangeSet.of(changes, this.text.length)),
      },
      () => {},
    );
  }

  type(at: number, insert: string, remove = 0): void {
    const changes = ChangeSet.of({ from: at, to: at + remove, insert }, this.text.length);
    const before = encodeStateVector(this.visitor.doc);
    this.#apply(changes);
    this.#binding.send(changes);
    this.visitor.say(Kind.Change, encodeStateAsUpdate(this.visitor.doc, before));
  }

  #apply(changes: ChangeSet): void {
    this.text = changes.apply(Text.of(this.text.split("\n"))).toString();
  }
}

async function scene() {
  const hub = new Hub(new MemoryStore());
  const key = newKey();
  await makeRoom(hub, key, "seat = box(4, 4, 1)\n");
  const [ana, bo, bad] = [new Writer(await Visitor.enter(hub, key)), new Writer(await Visitor.enter(hub, key)), await Visitor.enter(hub, key)];
  ana.type(0, "# ana\n");
  return { hub, key, ana, bo, bad };
}

/** What `change` does to the document of the guest, sent under a number that they choose. */
function send(bad: Visitor, change: (doc: Doc) => void, person = bad.doc.clientID): void {
  const doc = new Doc();
  applyUpdate(doc, encodeStateAsUpdate(bad.doc));
  doc.clientID = person;
  const before = encodeStateVector(doc);
  doc.transact(() => change(doc));
  bad.say(Kind.Change, encodeStateAsUpdate(doc, before));
}

/** The first of two changes gets lost, so the second one waits for it. */
function sendSecond(bad: Visitor, person: number): void {
  const doc = new Doc();
  applyUpdate(doc, encodeStateAsUpdate(bad.doc));
  doc.clientID = person;
  scriptOf(doc).insert(0, "lost\n");
  const between = encodeStateVector(doc);
  scriptOf(doc).insert(2, "late\n");
  bad.say(Kind.Change, encodeStateAsUpdate(doc, between));
}

const turns = (value: unknown) => (bad: Visitor, ana: number) => send(bad, (doc) => doc.getMap("turns").set(String(ana), value));

const SENT: Record<string, (bad: Visitor, ana: number) => void> = {
  "a number for the turns of another one": turns(5),
  "a text for the turns of another one": turns("turns"),
  "a list of what is no turn": turns([null, 7, [], ["0", "1"], [0, null], [0, 1, 2], { 0: 0, 1: 1 }]),
  "a turn that never ends": turns([[0, Number.MAX_VALUE]]),
  "a turn before the first letter": turns([[-1, -1]]),
  "a map for the turns of another one": turns(new YMap([["findLast", 1]])),
  "formats and names on the script": (bad) => send(bad, (doc) => (scriptOf(doc).format(0, 4, { bold: true }), scriptOf(doc).setAttribute("length", 0))),
  "a change that waits for one that never comes": (bad) => sendSecond(bad, bad.doc.clientID),
  "letters under the number of another one": (bad, ana) => send(bad, (doc) => scriptOf(doc).insert(0, "mine\n"), ana),
  "letters under the number of another one that wait for their turn": (bad, ana) => sendSecond(bad, ana),
};
for (const [what, act] of Object.entries(SENT)) {
  test(`a guest sends ${what}: what the others write still arrives`, async () => {
    const { hub, key, ana, bo, bad } = await scene();
    act(bad, ana.visitor.doc.clientID);
    ana.type(0, "work = box(1, 1, 1)\n");
    ana.type(ana.text.indexOf("4"), "57", 1);
    bo.type(bo.text.length, "leg = cyl(1, 2)\n");
    const expected = ["work = box(1, 1, 1)", "# ana", "seat = box(57, 4, 1)", "leg = cyl(1, 2)"];
    assert.deepEqual([ana.visitor.closed, bo.visitor.closed], [null, null]);
    const late = await Visitor.enter(hub, key);
    for (const text of [ana.text, bo.text, late.text]) assert.deepEqual(expected.filter((line) => !text.includes(line)), []);
    assert.deepEqual([bo.text, late.text], [ana.text, ana.text]);
  });
}

const KILOBYTES = "x".repeat(50_000);
const STRANGE: Record<string, (doc: Doc) => void> = {
  "a list of their own": (doc) => doc.getArray("others").push([KILOBYTES]),
  "a text of their own": (doc) => doc.getText("more").insert(0, KILOBYTES),
  "a format": (doc) => scriptOf(doc).format(0, 4, { [KILOBYTES]: true }),
  "a name on the script": (doc) => scriptOf(doc).setAttribute("more", KILOBYTES),
  "something for nobody": (doc) => doc.getMap("turns").set(KILOBYTES, [[0, 1]]),
  "words instead of a turn": (doc) => doc.getMap("turns").set("7", KILOBYTES),
  "more turns than a page keeps": (doc) => doc.getMap("turns").set("7", Array.from({ length: 10_000 }, (_, i) => [i, i])),
  "a list in the turns": (doc) => doc.getMap("turns").set("7", new YMap([["more", KILOBYTES]])),
};
for (const [what, change] of Object.entries(STRANGE)) {
  test(`a scene takes a script and turns, and not ${what}`, async () => {
    const { hub, key, ana, bo, bad } = await scene();
    send(bad, change);
    assert.equal(bad.closed, Closed.Garbled);
    ana.type(0, "work = 1\n");
    assert.ok(bo.text.startsWith("work = 1\n"));
    const late = await Visitor.enter(hub, key);
    assert.equal(late.text, ana.text);
    assert.ok(encodeStateAsUpdate(late.doc).length < 1000);
  });
}

test("a scene that has something strange from before goes on, also for a page that brings all of it back", async () => {
  const hub = new Hub(new MemoryStore());
  const key = newKey();
  const doc = new Doc();
  scriptOf(doc).insert(0, "seat = 1\n");
  for (const change of Object.values(STRANGE)) change(doc);
  await hub.store.create(await roomOf(key), encodeStateAsUpdate(doc));
  const [ana, bo] = [new Writer(await Visitor.enter(hub, key)), new Writer(await Visitor.enter(hub, key))];
  ana.type(0, "work = 1\n");
  ana.visitor.say(Kind.Change, encodeStateAsUpdate(ana.visitor.doc));
  assert.equal(ana.visitor.closed, null);
  assert.ok(bo.text.startsWith("work = 1\n"));
});

test("a scene keeps the history of a long day, and ends before it takes the space of many", async () => {
  /** Of `count` pairs of letters one goes each time, so the script stays small and what is left of the others grows. */
  const history = (count: number) => (doc: Doc) => {
    const script = scriptOf(doc);
    script.insert(0, "ab".repeat(count));
    for (let at = 2 * count - 1; at > 0; at -= 2) script.delete(at, 1);
  };
  const { ana, bo, bad } = await scene();
  send(bad, history(11_000));
  assert.equal(bad.closed, null);
  const size = encodeStateAsUpdate(bo.visitor.doc).length;
  assert.ok(size > 330_000 && size < 450_000, `${size} bytes`);
  send(bo.visitor, history(6_000));
  assert.equal(bo.visitor.closed, Closed.NoSpace);
  assert.equal(ana.visitor.closed, null);
});

test("a letter that is on its way is not lost when a guest uses its number first", async () => {
  const { ana, bo, bad } = await scene();
  const { doc } = ana.visitor;
  const before = encodeStateVector(doc);
  scriptOf(doc).insert(0, "work = 2\n");
  send(bad, (copy) => scriptOf(copy).insert(0, "mine = 3\n"), doc.clientID);
  ana.visitor.say(Kind.Change, encodeStateAsUpdate(doc, before));
  assert.ok(bo.text.startsWith("work = 2\n"));
  assert.equal(bo.text, ana.text);
  // An honest page that was only faster than the other one comes back.
  assert.equal(bad.closed, Closed.Lost);
});

test("a friend brings what somebody wrote who is gone, when the server does not have it", async () => {
  const { hub, key, bo } = await scene();
  const gone = new Doc();
  applyUpdate(gone, encodeStateAsUpdate(bo.visitor.doc));
  scriptOf(gone).insert(0, "last = 1\n");
  bo.visitor.say(Kind.Change, encodeStateAsUpdate(gone));
  assert.equal(bo.visitor.closed, null);
  assert.ok((await Visitor.enter(hub, key)).text.startsWith("last = 1\n"));
});

const TRAPS: Record<string, (script: YText) => void> = {
  "a picture in the script": (script) => script.insertEmbed(1, { image: "x" }),
  "the end of a line in Windows": (script) => script.insert(1, "\r"),
  "more than a script can have": (script) => script.insert(1, "x".repeat(LIMITS.script)),
};
for (const [what, set] of Object.entries(TRAPS)) {
  test(`a change that waits for the next letter of somebody, with ${what}, does not put them out`, async () => {
    const { ana, bo, bad } = await scene();
    const doc = new Doc();
    applyUpdate(doc, encodeStateAsUpdate(bad.doc));
    const own = doc.clientID;
    doc.clientID = ana.visitor.doc.clientID;
    scriptOf(doc).insert(0, "w");
    const next = encodeStateVector(doc);
    doc.clientID = own;
    set(scriptOf(doc));
    bad.say(Kind.Change, encodeStateAsUpdate(doc, next));
    ana.type(0, "work = 1\n");
    assert.equal(ana.visitor.closed, null);
    assert.ok(bo.text.startsWith("work = 1\n"));
    assert.equal(bo.text, ana.text);
  });
}
