/** The files that a page has for each of its projects. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { KeptFiles } from "../../src/files/kept.ts";

const file = (size: number) => new Uint8Array(size);

test("the oldest closed projects give their files up first, and the open one never does", () => {
  const kept = new KeptFiles(10);
  kept.open("first").set("a.svg", file(6));
  kept.open("second").set("b.svg", file(4));
  // Only the open one is over the limit.
  kept.open("third").set("c.svg", file(50));
  assert.deepEqual([...kept.open("first").keys()], ["a.svg"]);
  // 54 bytes are closed now.
  assert.deepEqual([...kept.open("second").keys()], []);
  assert.deepEqual([...kept.open("third").keys()], []);
  assert.deepEqual([...kept.open("first").keys()], ["a.svg"]);
});

test("a copy shares the bytes, and what comes later belongs to one of them", () => {
  const kept = new KeptFiles(10);
  const logo = file(8);
  kept.open("chair").set("logo.svg", logo);
  kept.copy("chair", "chair copy");
  // Two closed projects with the same 8 bytes stay under a limit of 10.
  kept.open("other");
  kept.open("chair copy").set("mark.svg", file(1));
  assert.equal(kept.open("chair copy").get("logo.svg"), logo);
  assert.deepEqual([...kept.open("chair").keys()], ["logo.svg"]);
});

test("a deleted project gives its files up", () => {
  const kept = new KeptFiles();
  kept.open("chair").set("logo.svg", file(1));
  kept.forget("chair");
  assert.equal(kept.open("chair").size, 0);
});
