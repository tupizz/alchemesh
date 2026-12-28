/** What the panel of a person writes: the colours that they wear, and a hand that goes back to the pose. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { Session } from "../../src/engine/session.ts";
import { edit } from "../../src/language/change.ts";
import { wornBy } from "../../src/language/person.ts";

const session = new Session((await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never);
session.people = await loadPeople();
const runs = (script: string) => {
  const result = session.run(script);
  assert.ok(result.ok, `${JSON.stringify(result)}\n${script}`);
};

test("a person has a colour for the skin, the hair, the top and the trousers, and for what the script names", () => {
  assert.deepEqual(wornBy("ana = person()", "ana"), ["skin", "hair", "top", "trousers"]);
  assert.deepEqual(wornBy('ana = person("sit", eyes=(0, 0, 1), shoes=(1, 0, 0)) | move(1, 0, 0)', "ana"), ["skin", "hair", "top", "trousers", "shoes", "eyes"]);
});

test("a part that is no person has one colour, and so has somebody who is painted all over or is a copy", () => {
  for (const script of ["ana = box(1, 1, 1)", "ana = person() | color(1, 0, 0)", 'ana = person() | mat("clay", color=(1, 0, 0))', "leo = person()\nana = leo | move(1, 0, 0)"]) assert.equal(wornBy(script, "ana"), null, script);
  assert.deepEqual(wornBy('ana = person() | mat("cap", color=(1, 0, 0), faces="hair")', "ana")?.length, 4);
});

for (const [before, after] of [
  ["ana = person()", "ana = person(top=(0.1, 0.2, 0.3))"],
  ['ana = person("sit", smile=0.5) | move(1, 0, 0)  # here', 'ana = person("sit", smile=0.5, top=(0.1, 0.2, 0.3)) | move(1, 0, 0)  # here'],
  ["ana = person(top=(1, 0, 0), smile=0.5)", "ana = person(top=(0.1, 0.2, 0.3), smile=0.5)"],
  ["ana = person(\n  smile=0.5,\n  height=1.6,\n)", "ana = person(\n  smile=0.5,\n  height=1.6, top=(0.1, 0.2, 0.3),\n)"],
]) {
  test(`a new colour for the top changes nothing else in ${JSON.stringify(before)}`, () => {
    const script = edit(before, "ana", { kind: "wear", what: "top", color: [0.1, 0.2, 0.3] });
    assert.equal(script, after);
    runs(script!);
  });
}

for (const [before, after] of [
  ["ana = person(left_hand=(0.3, -0.4, 1.1))", "ana = person()"],
  ["ana = person(smile=0.5, left_hand=(0.3, -0.4, 1.1))", "ana = person(smile=0.5)"],
  ["ana = person(left_hand=(0.3, -0.4, 1.1), smile=0.5) | move(1, 0, 0)", "ana = person(smile=0.5) | move(1, 0, 0)"],
  ["ana = person(\n  left_hand=(0.3, -0.4, 1.1),\n  smile=0.5,\n)", "ana = person(\n  smile=0.5,\n)"],
  ["ana = person(\n  smile=0.5,\n  left_hand=(0.3, -0.4, 1.1),\n)", "ana = person(\n  smile=0.5,\n)"],
  // A variable often has the name of what it is for.
  ["skin = (0.8, 0.6, 0.5)\nana = person(left_hand=(0.3, -0.4, 1.1), skin=skin)", "skin = (0.8, 0.6, 0.5)\nana = person(skin=skin)"],
  ["hair = (0.2, 0.1, 0)\nana = person(left_hand=(0.3, -0.4, 1.1), hair = hair, smile=0.5)", "hair = (0.2, 0.1, 0)\nana = person(hair = hair, smile=0.5)"],
  ["top = (0, 0, 1)\nana = person(smile=0.5, left_hand=(0.3, -0.4, 1.1), top=top)", "top = (0, 0, 1)\nana = person(smile=0.5, top=top)"],
  ["left_hand = (0.3, -0.4, 1.1)\nana = person(left_hand=left_hand)", "left_hand = (0.3, -0.4, 1.1)\nana = person()"],
  ["left_hand = (0.3, -0.4, 1.1)\nana = person(left_hand=left_hand, smile=0.5)", "left_hand = (0.3, -0.4, 1.1)\nana = person(smile=0.5)"],
  ["left_hand = (0.3, -0.4, 1.1)\nana = person(smile=0.5, left_hand=left_hand)", "left_hand = (0.3, -0.4, 1.1)\nana = person(smile=0.5)"],
]) {
  test(`a hand goes back to the pose in ${JSON.stringify(before)}`, () => {
    const script = edit(before, "ana", { kind: "release", point: "left_hand" });
    assert.equal(script, after);
    runs(script!);
  });
}

test("nothing changes for a point that the script does not have", () => {
  assert.equal(edit("ana = person()", "ana", { kind: "release", point: "left_hand" }), null);
});
