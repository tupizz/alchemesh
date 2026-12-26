/** The key that the browser keeps, and the account that it stands for. */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { keep, keptConnection } from "../../src/studio/connection.ts";

/** A storage where another tab does something at one of the steps of this one, and a read already has its value, or the disk is full from there on. */
class Storage {
  readonly items = new Map<string, string>();
  steps = Infinity;
  then = () => {};
  #step() {
    if (this.steps-- === 0) this.then();
  }
  getItem = (name: string) => {
    const value = this.items.get(name) ?? null;
    this.#step();
    return value;
  };
  setItem = (name: string, value: string) => {
    this.#step();
    this.items.set(name, value);
  };
  removeItem = (name: string) => {
    this.#step();
    this.items.delete(name);
  };
}
let storage: Storage;
beforeEach(() => Object.assign(globalThis, { localStorage: (storage = new Storage()) }));

const connection = (key: string, id: string) => ({ provider: "anthropic" as const, key, id });

test("a kept key comes back as the same account", () => {
  keep(connection("key-1", "account-1"));
  assert.deepEqual(keptConnection(), connection("key-1", "account-1"));
  keep(null);
  assert.equal(keptConnection(), null);
  assert.equal(storage.items.size, 0);
});

const [mine, theirs] = [connection("key-1", "account-1"), connection("key-2", "account-2")];
/** Whose key it is, or a name that nobody had. */
const isHonest = (kept: ReturnType<typeof keptConnection>) =>
  !kept || (kept.key === "key-1" ? kept.id !== "account-2" : kept.id !== "account-1");

test("wherever another tab comes in between, no key passes for the account of another one", () => {
  const begin = { "a page that reads": () => void keptConnection(), "a page that keeps its own": () => keep(mine), "a page that forgets": () => keep(null) };
  const meanwhile = {
    "keeps another account": () => keep(theirs),
    // It only knows the key.
    "of an earlier version keeps another key": () => storage.setItem("alchemesh.anthropic-key", "key-2"),
    "fills the disk": () => {
      throw new DOMException("Full.", "QuotaExceededError");
    },
  };
  for (const [what, act] of Object.entries(begin)) {
    for (const [other, then] of Object.entries(meanwhile)) {
      for (const before of [mine, theirs]) {
        for (let steps = 0; steps < 6; steps++) {
          storage = Object.assign(globalThis, { localStorage: new Storage() }).localStorage;
          keep(before);
          Object.assign(storage, { steps, then });
          act();
          const seen = keptConnection();
          storage.steps = Infinity;
          for (const kept of [seen, keptConnection()]) assert.ok(isHonest(kept), `${what}, another one ${other} after ${steps} steps: ${JSON.stringify(kept)}`);
        }
      }
    }
  }
});

test("a key that an earlier page kept alone is no known account, however often it is read", () => {
  storage.items.set("alchemesh.anthropic-key", "key-1");
  const [first, second] = [keptConnection()!, keptConnection()!];
  assert.equal(first.key, "key-1");
  assert.equal(second.key, "key-1");
  assert.notEqual(second.id, first.id);
  // The next time that the person keeps a key, it gets its name.
  keep(mine);
  assert.deepEqual(keptConnection(), mine);
});

test("whoever only reads a key takes back nothing that another tab decided in the meantime", () => {
  const before = { "an earlier page": "key-1", "this version": JSON.stringify({ key: "key-1", id: "account-1" }) };
  for (const [who, value] of Object.entries(before)) {
    for (const [what, then, left] of [["disconnects", () => keep(null), null], ["keeps another account", () => keep(theirs), theirs]] as const) {
      for (let steps = 0; steps < 4; steps++) {
        storage = Object.assign(globalThis, { localStorage: new Storage() }).localStorage;
        storage.items.set("alchemesh.anthropic-key", value);
        let isDecided = false;
        Object.assign(storage, { steps, then: () => ((isDecided = true), then()) });
        keptConnection();
        // With no step left in the reading, it comes right after it.
        if (!isDecided) then();
        storage.steps = Infinity;
        assert.deepEqual(keptConnection(), left, `a key of ${who}, another tab ${what} after ${steps} steps`);
      }
    }
  }
});
