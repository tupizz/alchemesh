import assert from "node:assert/strict";
import { test } from "node:test";
import { leaving, MOST_BYTES, MOST_VERSIONS } from "../../src/projects/versions.ts";

const MB = 2 ** 20;
/** The newest one comes first, as in the list. */
const version = (id: number, script = `part_${id} = box(1, 1, 1)`, bytes = 15_000) => ({ id, project: "lamp", made: id, script, isBroken: false, bytes });
const newestFirst = (count: number, bytes?: number) => Array.from({ length: count }, (_, i) => version(count - i, undefined, bytes));
const ids = (versions: { id: number }[]) => versions.map(({ id }) => id).sort((a, b) => a - b);

test("a project has at most 100 versions, and the oldest leaves first", () => {
  assert.equal(MOST_VERSIONS, 100);
  assert.deepEqual(ids(leaving(newestFirst(100), "", new Map())), []);
  assert.deepEqual(ids(leaving(newestFirst(102), "", new Map())), [1, 2]);
});

test("the versions of a project take at most 20 MB, and the newest stays however large it is", () => {
  assert.equal(MOST_BYTES, 20 * MB);
  // The newest one, and 20 MB of others.
  assert.deepEqual(ids(leaving(newestFirst(8, 5 * MB), "", new Map())), [1, 2, 3]);
  assert.deepEqual(ids(leaving([version(1, undefined, 50 * MB)], "", new Map())), []);
});

test("a file that several versions name counts once", () => {
  const naming = (id: number) => version(id, `logo = svg("logo.svg") | move(${id}, 0, 0)`);
  const files = new Map([["logo.svg", 12 * MB], ["hall.glb", 12 * MB]]);
  const plain = version(9);
  assert.deepEqual(ids(leaving([plain, naming(4), naming(3), naming(2)], "", files)), []);
  // The second file does not fit beside the first one.
  assert.deepEqual(ids(leaving([plain, naming(4), version(3, 'hall = load("hall.glb")'), naming(2)], "", files)), [2, 3]);
});

test("a file that stays with the scene of now takes no place from the versions", () => {
  const naming = (id: number) => version(id, `hall = load("hall.glb") | move(${id}, 0, 0)`);
  const files = new Map([["hall.glb", 30 * MB]]);
  assert.deepEqual(ids(leaving([version(9), naming(2), naming(1)], 'hall = load("hall.glb")', files)), []);
  // Nobody wants this file any more, only the versions.
  assert.deepEqual(ids(leaving([version(9), naming(2), naming(1)], "cup = cyl(1, 2)", files)), [1, 2]);
});

test("the one that was kept a moment ago leaves last, also when it is an old scene", () => {
  assert.deepEqual(ids(leaving(newestFirst(102), "", new Map(), 1)), [2, 3]);
});
