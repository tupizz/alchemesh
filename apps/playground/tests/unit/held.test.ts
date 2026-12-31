import assert from "node:assert/strict";
import { test } from "node:test";
import { held } from "../../src/held.ts";

test("the log says how many connections shared a server, and nothing about who had them", async (t) => {
  const lines: string[] = [];
  t.mock.method(console, "log", (line: string) => void lines.push(line));
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const [one, two, three] = [0, 1, 2].map(() => Promise.withResolvers<void>());
  const first = held("pairing", one.promise);
  const second = held("scene", two.promise);
  t.mock.timers.tick(60_000);
  one.resolve();
  await first;
  // One that comes later shares it with one other only, and three were never here at once.
  const third = held("scene", three.promise);
  t.mock.timers.tick(30_000);
  two.reject(new Error("broken"));
  await assert.rejects(second);
  three.resolve();
  await third;
  const read = lines.map((line) => /^held: (\w+) for (\d+) s, server ([\w-]{8}) is (\d+) s old with (\d+) more, at most (\d+) at once$/.exec(line)!.slice(1));
  assert.deepEqual(read.map(([kind, seconds, , , more, most]) => [kind, seconds, more, most]), [["pairing", "60", "1", "2"], ["scene", "90", "1", "2"], ["scene", "30", "0", "2"]]);
  assert.equal(new Set(read.map(([, , server]) => server)).size, 1);
  assert.equal(Number(read[1][3]) - Number(read[0][3]), 30);
});
