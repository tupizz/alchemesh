/** The key that the browser keeps, and the account that it stands for. */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { keep, keptConnection } from "../../src/studio/connection.ts";

/** A storage that refuses the writes after the first ones, as a full disk or a page that goes away does. */
class Storage {
  readonly items = new Map<string, string>();
  writes = Infinity;
  getItem = (name: string) => this.items.get(name) ?? null;
  setItem(name: string, value: string) {
    if (this.writes-- <= 0) throw new DOMException("Full.", "QuotaExceededError");
    this.items.set(name, value);
  }
  removeItem = (name: string) => void this.items.delete(name);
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

test("wherever the writing stops, no key passes for the account of another one", () => {
  for (const writes of [0, 1, 2]) {
    storage.items.clear();
    storage.writes = Infinity;
    keep(connection("key-1", "account-1"));
    storage.writes = writes;
    keep(connection("key-2", "account-2"));
    const kept = keptConnection();
    if (kept?.key === "key-2") assert.notEqual(kept.id, "account-1", `after ${writes} writes`);
    if (kept?.key === "key-1") assert.notEqual(kept.id, "account-2", `after ${writes} writes`);
  }
});

test("a key that an earlier page kept without its account is no known account, and stays the same from then on", () => {
  storage.items.set("alchemesh.anthropic-key", "key-1");
  const first = keptConnection()!;
  assert.equal(first.key, "key-1");
  assert.equal(keptConnection()!.id, first.id);
  storage.items.clear();
  storage.items.set("alchemesh.anthropic-key", "key-2");
  assert.notEqual(keptConnection()!.id, first.id);
});
