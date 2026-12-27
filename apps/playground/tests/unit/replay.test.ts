import assert from "node:assert/strict";
import { test } from "node:test";
import { replay } from "../../src/agent/replay.ts";

/** Milliseconds that a replay takes when the page needs `busy` of them for each event. No real time passes. */
async function played(busy: number, t: { mock: typeof import("node:test").mock }, rest = 0): Promise<number> {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "setTimeout", (go: () => void, wait: number) => {
    now += wait;
    queueMicrotask(go);
  });
  const answer = await replay([{ blocks: [{ text: "x".repeat(100) }] }], { characters: 1, every: 20, pause: 0, rest })("", {});
  for await (const _ of answer.body!) now += busy;
  return now;
}

test("a page that draws in time gets an answer at the pace of the demo", async (t) => {
  assert.equal(await played(0, t), 2000);
});

test("a page that is slow to draw does not make the demo longer", async (t) => {
  const time = await played(15, t);
  assert.ok(time < 2100, `100 pieces of 20 ms took ${time} ms`);
});

test("a page that is slow to draw keeps the time to read the last words", async (t) => {
  const time = (await played(50, t, 1600)) - (await played(50, t));
  assert.ok(time >= 1500, `the rest of 1600 ms took ${time} ms`);
});

test("two replies in one conversation never give a step the same name", async () => {
  const step = async () => {
    const answer = await replay([{ blocks: [{ tool: "look", input: {} }] }], { characters: 1e6, every: 0, pause: 0 })("", {});
    return (await answer.text()).match(/"id":"(toolu_[^"]+)"/)![1];
  };
  assert.notEqual(await step(), await step());
});
