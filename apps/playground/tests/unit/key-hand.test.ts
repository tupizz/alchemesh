/** The hand of the sheet, with a page that only writes down what it hears. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Chosen, type Desk, KeyHand } from "../../src/studio/key-hand.ts";
import { tick } from "../../src/language/keys.ts";

const SCRIPT = `hold = 2
turn = animate(keys=[(0, 0), (1, 70), (hold, 0), (4, 0)])  # slow
arm = box(3, 1, 1) | rot(0, 0, turn)`;

function page(script = SCRIPT) {
  const heard: string[] = [];
  const at = { text: script, settled: script, why: null as string | null, second: 0.5, isPlaying: false, isTaken: false };
  const desk: Desk = {
    get settled() {
      return at.settled;
    },
    get time() {
      return { second: at.second, length: 4, isPlaying: at.isPlaying };
    },
    closed: () => at.why,
    show: (text) => void (at.text = text),
    restore: () => void (at.text = at.settled),
    write: (text) => {
      if (at.isTaken) return null;
      heard.push("write");
      at.text = at.settled = text;
      return Promise.resolve();
    },
    play: (isPlaying) => void (at.isPlaying = isPlaying),
    goTo: (second) => void (at.second = second),
    say: (words) => void heard.push(`say ${words}`),
    refuse: (why) => void heard.push(`refuse ${why}`),
  };
  const hand = new KeyHand(desk);
  hand.open(true);
  return { hand, at, heard };
}
const chosen = (...seconds: number[]): Chosen => new Map([["turn", new Set(seconds.map(tick))]]);
const chosenIn = (hand: KeyHand) => [...(hand.state.chosen.get("turn") ?? [])];

test("a drag shows each place and writes once, when the hand lets go", () => {
  const { hand, at, heard } = page();
  hand.choose(chosen(1));
  assert.ok(hand.take());
  hand.carry(3);
  assert.equal(at.text, SCRIPT.replace("(1, 70)", "(1.1, 70)"));
  assert.equal(at.settled, SCRIPT);
  hand.carry(6);
  hand.letGo(true);
  assert.equal(at.settled, SCRIPT.replace("(1, 70)", "(1.2, 70)"));
  assert.equal(heard.filter((what) => what === "write").length, 1);
  assert.deepEqual(chosenIn(hand), [tick(1.2)]);
  assert.equal(hand.state.by, null);
});

test("a hand that comes back to where it was, or is taken back, writes nothing", () => {
  for (const end of ["back", "taken back"]) {
    const { hand, at, heard } = page();
    hand.choose(chosen(1));
    hand.take();
    hand.carry(5);
    if (end === "back") hand.carry(0);
    hand.letGo(end === "back");
    assert.equal(at.text, SCRIPT);
    assert.ok(!heard.includes("write"));
    assert.deepEqual(chosenIn(hand), [tick(1)]);
  }
});

test("what others write while the hand has a key stays, and the key goes on from there", () => {
  const { hand, at } = page();
  hand.choose(chosen(1));
  hand.take();
  hand.carry(3);
  const theirs = SCRIPT.replace("box(3, 1, 1)", "box(5, 1, 1)").replace("# slow", "# fast");
  at.settled = theirs;
  hand.hear(theirs);
  assert.equal(at.text, theirs.replace("(1, 70)", "(1.1, 70)"));
  hand.letGo(true);
  assert.equal(at.settled, theirs.replace("(1, 70)", "(1.1, 70)"));
});

test("a key that somebody else took away leaves the hand empty, and their text as it is", () => {
  const { hand, at, heard } = page();
  hand.choose(chosen(1));
  hand.take();
  hand.carry(3);
  const theirs = SCRIPT.replace("(1, 70), ", "");
  at.settled = theirs;
  hand.hear(theirs);
  assert.equal(hand.state.by, null);
  assert.equal(at.text, theirs);
  assert.ok(!heard.includes("write"));
});

const keys = (list: string) => `turn = animate(keys=[${list}])\narm = box(3, 1, 1) | rot(0, 0, turn)`;
const listOf = (script: string) => /keys=\[(.*)\]/.exec(script)![1];

for (const [what, theirs, inHand, after] of [
  ["puts another key where it was", "(0, 0), (2, 10), (2, 70), (4, 0)", "(0, 0), (2, 10), (2.5, 70), (4, 0)", "(0, 0), (2, 10), (3, 70), (4, 0)"],
  ["moves another key past where it was", "(0, 0), (2.2, 10), (2, 70), (4, 0)", "(0, 0), (2.2, 10), (2.5, 70), (4, 0)", "(0, 0), (2.2, 10), (3, 70), (4, 0)"],
  ["gives it another time", "(0, 0), (1, 10), (2.2, 70), (4, 0)", "(0, 0), (1, 10), (2.7, 70), (4, 0)", "(0, 0), (1, 10), (3.2, 70), (4, 0)"],
  ["gives it another value", "(0, 0), (1, 10), (2, 80), (4, 0)", "(0, 0), (1, 10), (2.5, 80), (4, 0)", "(0, 0), (1, 10), (3, 80), (4, 0)"],
  ["writes a key before it", "(0, 0), (0.5, 5), (1, 10), (2, 70), (4, 0)", "(0, 0), (0.5, 5), (1, 10), (2.5, 70), (4, 0)", "(0, 0), (0.5, 5), (1, 10), (3, 70), (4, 0)"],
  ["moves all of them, each to the time of the next one", "(1, 0), (2, 10), (3, 70), (5, 0)", "(1, 0), (2, 10), (3.5, 70), (5, 0)", "(1, 0), (2, 10), (4, 70), (5, 0)"],
]) {
  test(`somebody else ${what}: the hand still has the same key`, () => {
    const { hand, at } = page(keys("(0, 0), (1, 10), (2, 70), (4, 0)"));
    hand.choose(chosen(2));
    hand.take();
    hand.carry(15);
    at.settled = keys(theirs);
    hand.hear(at.settled);
    assert.equal(listOf(at.text), inHand);
    hand.carry(30);
    hand.letGo(true);
    assert.equal(listOf(at.settled), after);
  });
}

test("a hand that gives up leaves its key where it is when somebody else has the place, and goes back when nobody does", () => {
  for (const [theirs, left] of [["(0, 0), (2, 10), (2, 70), (4, 0)", "(0, 0), (2, 10), (2.5, 70), (4, 0)"], ["(0, 0), (2.2, 10), (2, 70), (4, 0)", "(0, 0), (2.2, 10), (2.5, 70), (4, 0)"], ["(0, 0), (1.5, 10), (2, 70), (4, 0)", "(0, 0), (1.5, 10), (2, 70), (4, 0)"]]) {
    const { hand, at } = page(keys("(0, 0), (1, 10), (2, 70), (4, 0)"));
    hand.choose(chosen(2));
    hand.take(true);
    hand.carry(15, { by: 5 });
    at.settled = keys(theirs);
    hand.letGo(false);
    assert.equal(listOf(at.text), left);
    assert.equal(at.text, at.settled);
  }
});

test("a key that somebody else moved is still the chosen one, also before its scene comes", () => {
  const { hand, at } = page(keys("(0, 0), (1, 10), (2, 70), (4, 0)"));
  hand.choose(chosen(2));
  at.text = at.settled = keys("(0, 0), (2, 10), (3, 70), (4, 0)");
  hand.remove();
  assert.equal(listOf(at.settled), "(0, 0), (2, 10), (4, 0)");
});

test("what somebody else has in their hand stays in the sheet as it is, whatever this hand asks for", () => {
  for (const ask of [(hand: KeyHand) => hand.remove(), (hand: KeyHand) => hand.ease("hold"), (hand: KeyHand) => (hand.take(), hand.carry(5), hand.letGo(true))]) {
    const { hand, at } = page();
    hand.choose(chosen(1));
    at.isTaken = true;
    const before = hand.state;
    ask(hand);
    assert.equal(at.settled, SCRIPT);
    assert.deepEqual(hand.state, before);
  }
});

test("a time that a name sets does not move, and the hand says which name", () => {
  const { hand, at, heard } = page();
  hand.choose(chosen(2));
  assert.equal(hand.take(), false);
  assert.deepEqual(heard, ["refuse “hold” in the script sets this time"]);
  hand.choose(chosen(1, 2));
  assert.ok(hand.take());
  hand.carry(3);
  assert.equal(at.text, SCRIPT.replace("(1, 70)", "(1.1, 70)"));
  assert.equal(heard.at(-1), "say 3 frames later, “hold” stays");
});

test("nobody changes a key while the script is closed", () => {
  const { hand, at, heard } = page();
  at.why = "The model is building";
  hand.choose(chosen(1));
  assert.equal(hand.take(), false);
  hand.insert();
  hand.remove();
  assert.equal(at.text, SCRIPT);
  assert.deepEqual(new Set(heard), new Set(["refuse The model is building"]));
});

test("a new key takes the value of now, and going away it leaves the script as it was", () => {
  const { hand, at } = page();
  hand.insert();
  assert.equal(at.text, SCRIPT.replace("(0, 0), ", "(0, 0), (0.5, 35), "));
  assert.deepEqual(chosenIn(hand), [tick(0.5)]);
  hand.remove();
  assert.equal(at.text, SCRIPT);
});

test("the motion waits while a key is in the hand, and goes on after it", async () => {
  const { hand, at } = page();
  at.isPlaying = true;
  hand.choose(chosen(1));
  hand.take();
  assert.equal(at.isPlaying, false);
  hand.carry(2);
  hand.letGo(true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(at.isPlaying, true);
});

test("what is chosen stays chosen when another line changes, and the arrows go from key to key", () => {
  const { hand, at } = page();
  hand.choose(chosen(0, 4));
  hand.hear(`note = 1\n${SCRIPT}`);
  assert.deepEqual(chosenIn(hand), [0, tick(4)]);
  hand.jump(1);
  assert.equal(at.second, 1);
  hand.jump(1);
  hand.jump(-1);
  assert.equal(at.second, 1);
});

test("a key goes up in its value, says how far, and both ways are one step", () => {
  const { hand, at, heard } = page();
  hand.choose(chosen(1));
  hand.take();
  hand.carry(0, { by: 5 });
  assert.equal(at.text, SCRIPT.replace("(1, 70)", "(1, 75)"));
  assert.equal(heard.at(-1), "say 5 higher");
  hand.carry(3, { by: -2.5 });
  assert.equal(heard.at(-1), "say 3 frames later, 2.5 lower");
  hand.letGo(true);
  assert.equal(at.settled, SCRIPT.replace("(1, 70)", "(1.1, 67.5)"));
  assert.equal(heard.filter((what) => what === "write").length, 1);
});

test("a value that comes back, or is taken back, writes nothing", () => {
  for (const isKept of [true, false]) {
    const { hand, at, heard } = page();
    hand.choose(chosen(1));
    hand.take();
    hand.carry(0, { by: 5 });
    if (isKept) hand.carry(0, { by: 0 });
    hand.letGo(isKept);
    assert.equal(at.text, SCRIPT);
    assert.ok(!heard.includes("write"));
  }
});

test("a key with a time from a name can be taken where its value can change", () => {
  const { hand, at, heard } = page();
  hand.choose(chosen(2));
  assert.equal(hand.take(), false);
  assert.ok(hand.take(true));
  hand.carry(4, { by: 8 });
  assert.equal(at.text, SCRIPT.replace("(hold, 0)", "(hold, 8)"));
  assert.equal(heard.at(-1), "say 8 higher, “hold” stays");
});

test("what others write while a value goes up stays, and the value goes on from there", () => {
  const { hand, at } = page();
  hand.choose(chosen(1));
  hand.take();
  hand.carry(0, { by: 5 });
  at.settled = SCRIPT.replace("(1, 70)", "(1, 30)");
  hand.hear(at.settled);
  assert.match(at.text, /\(1, 35\)/);
  assert.equal(hand.carried.find(({ name }) => name === "Z Rotation")!.keys![1].value, 35);
  hand.letGo(false);
  assert.equal(at.text, at.settled);
  assert.equal(hand.carried.find(({ name }) => name === "Z Rotation")!.keys![1].value, 30);
});

test("a value that stays is not said to go anywhere", () => {
  const script = SCRIPT.replace("(1, 70)", "(1, far)").replace("hold = 2", "hold = 2\nfar = 70");
  const { hand, at, heard } = page(script);
  hand.choose(chosen(1));
  hand.take(true);
  hand.carry(0, { by: 5 });
  assert.equal(heard.at(-1), "say 0 frames, “far” stays");
  hand.carry(3, { by: 5 });
  assert.equal(heard.at(-1), "say 3 frames later, “far” stays");
  hand.carry(0, { by: 5 });
  hand.letGo(true);
  assert.equal(at.settled, script);
  assert.ok(!heard.includes("write"));
});

test("the chosen keys go to the next one in another way, as one step, and stay chosen", () => {
  const { hand, at, heard } = page();
  hand.choose(chosen(1, 2));
  assert.deepEqual([...hand.eases], ["linear"]);
  hand.ease("hold");
  assert.equal(at.settled, SCRIPT.replace("(1, 70), (hold, 0)", '(1, 70, "hold"), (hold, 0, "hold")'));
  assert.deepEqual(heard, ["write"]);
  assert.deepEqual(chosenIn(hand), [tick(1), tick(2)]);
  hand.choose(chosen(0, 1));
  assert.deepEqual([...hand.eases], ["linear", "hold"]);
});

test("the last key has no way to go, and the same way again writes nothing", () => {
  const { hand, heard } = page();
  hand.choose(chosen(4));
  assert.equal(hand.eases.size, 0);
  hand.choose(chosen(1));
  hand.ease("linear");
  assert.deepEqual(heard, []);
});

test("nobody changes the way of a key while the script is closed, or while the hand has it", () => {
  const { hand, at, heard } = page();
  hand.choose(chosen(1));
  hand.take();
  hand.ease("hold");
  hand.letGo(false);
  at.why = "Wait for the answer";
  hand.ease("hold");
  assert.equal(at.settled, SCRIPT);
  assert.ok(heard.includes("refuse Wait for the answer") && !heard.includes("write"));
});
