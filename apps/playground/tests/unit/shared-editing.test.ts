/**
 * What the document does with the changes of others, on the parts of CodeMirror that need no
 * browser: a gesture is in progress, someone else writes, and then the gesture is taken back.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ChangeSet, Text } from "@codemirror/state";
import { Doc } from "yjs";
import { Binding } from "../../src/room/client/binding.ts";
import { scriptOf } from "../../src/room/script.ts";

/** Numbers that repeat for the same seed. */
function dice(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % below;
  };
}

for (let seed = 1; seed <= 20; seed++) {
  test(`going back from a gesture keeps what others wrote in the meantime (seed ${seed})`, () => {
    const roll = dice(seed);
    const random = (doc: Text, word: string) => {
      const from = roll(doc.length + 1);
      return ChangeSet.of({ from, to: Math.min(doc.length, from + roll(4)), insert: word.repeat(roll(3)) }, doc.length);
    };
    let settled = Text.of(["units mm", "seat = cyl(150, 20)", "leg = cyl(20, 400)"]);
    let shown = settled;
    let back = ChangeSet.empty(shown.length);
    for (let i = 0; i < 40; i++) {
      if (roll(2)) {
        const gesture = random(shown, "G");
        back = gesture.invert(shown).compose(back);
        shown = gesture.apply(shown);
      } else {
        const theirs = random(shown, "t");
        settled = theirs.map(back).apply(settled);
        back = back.map(theirs, true);
        shown = theirs.apply(shown);
      }
      assert.equal(back.apply(shown).toString(), settled.toString());
      assert.ok(!settled.toString().includes("G"));
    }
  });
}

for (const [sent, now] of [
  ["seat\nleg\n", "seat\nback\nleg\n"],
  ["seat\n", "seat\n"],
  ["seat\nleg\n", ""],
  ["", "seat\n"],
  ["aa", "aaa"],
  ["# \u{1f600}\n", "# \u{1f601}\n"],
  ["# \u{1f600}\n", "# \u{1fa00}\n"],
]) {
  test(`whoever makes a room keeps what they wrote since: ${JSON.stringify([sent, now])}`, () => {
    const doc = new Doc();
    scriptOf(doc).insert(0, sent);
    let given = 0;
    new Binding(doc, { text: now, receive: () => given++ }, () => {}, true);
    assert.equal(scriptOf(doc).toString(), now);
    assert.equal(given, 0);
  });
}
