/** The key that the browser keeps, and the account that it stands for. */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { keep, keptConnection } from "../../src/studio/connection.ts";

/** A storage where another tab does something after one of the steps of this one, or the disk is full from there on. */
class Storage {
  readonly items = new Map<string, string>();
  steps = Infinity;
  then = () => {};
  #step() {
    if (this.steps-- === 0) this.then();
  }
  getItem = (name: string) => {
    this.#step();
    return this.items.get(name) ?? null;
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

test("a key that an earlier page kept without its account is no known account, and stays the same from then on", () => {
  storage.items.set("alchemesh.anthropic-key", "key-1");
  const first = keptConnection()!;
  assert.equal(first.key, "key-1");
  assert.equal(keptConnection()!.id, first.id);
  // It writes over what this page made of it.
  storage.items.set("alchemesh.anthropic-key", "key-2");
  const second = keptConnection()!;
  assert.equal(second.key, "key-2");
  assert.notEqual(second.id, first.id);
});
