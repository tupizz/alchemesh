/**
 * Two or three people at one script, on the parts of the page that need no browser. Each has the text, the
 * steps to undo and the room; the room between them gives everyone the messages in one order, late.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ChangeDesc, ChangeSet, EditorState, Transaction, type TransactionSpec } from "@codemirror/state";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import { differences } from "../../src/language/diff.ts";
import { Binding } from "../../src/room/client/binding.ts";
import { scriptOf } from "../../src/room/script.ts";
import { type Held, steps, travel, turn, under } from "../../src/studio/steps.ts";

const START = `units("mm")\ntop = box(120, 80, 6) | color(0.8, 0.8, 0.8)\nleg = cyl(5, 57)\n`;
type Message = { change: Uint8Array } | { from: number; holds: number | null };

class Person {
  readonly id: number;
  readonly doc = new Doc();
  state = EditorState.create({ doc: START, extensions: steps(() => false) });
  held: Held | null = null;
  holds = new Map<number, number | null>();
  sent: Message[] = [];
  readonly #binding: Binding;
  #turn = 0;

  constructor(id: number, start: Uint8Array) {
    this.id = this.doc.clientID = id;
    applyUpdate(this.doc, start);
    const person = this;
    this.#binding = new Binding(this.doc, { get text() { return person.text; }, receive: (specs) => person.#receive(ChangeSet.of(specs, person.state.doc.length)) }, () => {});
    this.doc.on("update", (change: Uint8Array, from: unknown) => from !== "room" && this.sent.push({ change }));
  }

  get text(): string {
    return this.state.doc.toString();
  }
  get settled(): string {
    return this.held?.state.doc.toString() ?? this.text;
  }

  #receive(changes: ChangeSet): void {
    const annotations = [Transaction.addToHistory.of(false)];
    if (this.held) this.held = under(this.held, this.state.doc, changes, annotations);
    this.state = this.state.update({ changes, annotations }).state;
  }
  #write(spec: TransactionSpec, isStep = true): ChangeSet {
    const { state, changes } = this.state.update({ ...spec, ...(!isStep && { annotations: Transaction.addToHistory.of(false) }) });
    this.state = state;
    return changes;
  }
  #hold(isHeld: boolean): void {
    this.sent.push({ from: this.id, holds: isHeld ? this.#binding.next : null });
  }

  hear(message: Message): void {
    if ("change" in message) applyUpdate(this.doc, message.change, "room");
    else if (message.from !== this.id) this.holds.set(message.from, message.holds);
  }
  /** Who has the value in the hand that this would change. */
  holder(change: (text: string) => string): number | null {
    return this.#binding.holder(differences(this.text, change(this.settled)), [...this.holds].map(([id, holds]) => ({ id, holds })));
  }
  /** Returns false when somebody else has it. */
  drag(change: (text: string) => string): boolean {
    if (this.holder(change) !== null) {
      this.cancel();
      return false;
    }
    const next = change(this.settled);
    if (!this.held) {
      this.#hold(true);
      this.held = { state: this.state, back: ChangeSet.empty(this.state.doc.length) };
    }
    const { doc } = this.state;
    const changes = this.#write({ changes: differences(this.text, next) }, false);
    this.held.back = changes.invert(doc).compose(this.held.back);
    this.#binding.send(changes);
    return true;
  }
  #goBack(): void {
    if (!this.held) return;
    const { state, back } = this.held;
    this.held = null;
    assert.equal(back.apply(this.state.doc).toString(), state.doc.toString());
    this.state = state;
    this.#binding.send(back);
  }
  cancel(): void {
    if (!this.held) return;
    this.#goBack();
    this.#hold(false);
  }
  /** The hand opens, or clicks. */
  keep(change: (text: string) => string): boolean {
    if (this.holder(change) !== null) {
      this.cancel();
      return false;
    }
    const isHeld = this.held !== null;
    const next = change(this.settled);
    this.#goBack();
    this.write(next, ++this.#turn);
    if (isHeld) this.#hold(false);
    return true;
  }
  /** What a model writes asks nobody. */
  write(next: string, id = ++this.#turn): void {
    if (next !== this.text) this.#binding.send(this.#write({ changes: differences(this.text, next), annotations: turn.of(id) }));
  }
  go(way: "undo" | "redo"): void {
    this.cancel();
    const made = travel(this.state, way);
    if (!made.length) return;
    this.state = made.at(-1)!.state;
    this.#binding.send(made.map(({ changes }) => changes).reduce((all, one) => all.compose(one)));
  }
}

function room(...ids: number[]) {
  const first = new Doc();
  first.clientID = 9000;
  scriptOf(first).insert(0, START);
  const people = ids.map((id) => new Person(id, encodeStateAsUpdate(first)));
  const waiting = new Map(people.map((person) => [person, [] as Message[]]));
  /** What this person did reaches the room, which hands it on to the others. */
  const send = (person: Person, count = Infinity) => {
    for (const message of person.sent.splice(0, count)) for (const other of people) if (other !== person) waiting.get(other)!.push(message);
  };
  const hear = (person: Person, count = Infinity) => {
    for (const message of waiting.get(person)!.splice(0, count)) person.hear(message);
  };
  const settle = () => {
    while (people.some((person) => person.sent.length || waiting.get(person)!.length)) for (const person of people) (send(person), hear(person));
    for (const person of people) {
      assert.equal(person.text, people[0].text);
      assert.equal(scriptOf(person.doc).toString(), person.text);
    }
    return people[0].text;
  };
  return { people, send, hear, settle };
}

const color = (value: string) => (text: string) => (/\| color/.test(text) ? text.replace(/color\([^)]*\)/, `color(${value})`) : text.replace(/(top = box\([^)]*\))/, `$1 | color(${value})`));
const place = (value: string) => (text: string) => (/\| move/.test(text) ? text.replace(/move\([^)]*\)/, `move(${value})`) : text.replace(/(top = .*)/, `$1 | move(${value})`));
const width = (value: number) => (text: string) => text.replace(/box\([\d.]+/, `box(${value}`);
const radius = (value: number) => (text: string) => text.replace(/cyl\([\d.]+/, `cyl(${value}`);
const none = (text: string) => text.replace(/ \| color\([^)]*\)/, "");
const RED = "0.7, 0.1, 0.1";
const BLUE = "0.1, 0.2, 0.8";

const VALUES = [
  ["a colour", color(RED), color(BLUE)],
  ["a number", radius(12), radius(30)],
  ["a new step", place("1, 2, 3"), place("4, 5, 6")],
] as const;

for (const [what, one, two] of VALUES) {
  test(`${what} in the hand of somebody is not for another hand, until the first one lets go`, () => {
    const { people: [ana, bea], settle } = room(1, 2);
    ana.drag(one);
    settle();
    assert.equal(bea.holder(two), ana.id);
    assert.equal(bea.drag(two), false);
    assert.equal(bea.keep(two), false);
    assert.equal(settle(), one(START));
    ana.keep(one);
    settle();
    assert.equal(bea.drag(two), true);
    bea.keep(two);
    assert.equal(settle(), two(one(START)));
    bea.go("undo");
    assert.equal(settle(), one(START));
    ana.go("undo");
    assert.equal(settle(), START);
    ana.go("redo");
    assert.equal(settle(), one(START));
    bea.go("redo");
    assert.equal(settle(), two(START));
  });

  for (const [ids, stays] of [[[1, 2], 0], [[2, 1], 1]] as const) for (const firstHears of [0, 1]) {
    test(`two people take ${what} at the same moment: ${stays ? "the second" : "the first"} has it, whoever hears first (${firstHears})`, () => {
      const { people, send, hear, settle } = room(...ids);
      people[0].drag(one);
      people[1].drag(two);
      for (const person of people) send(person);
      hear(people[firstHears]);
      send(people[firstHears]);
      hear(people[1 - firstHears]);
      const kept = [one, two][stays];
      assert.equal(settle(), kept(START));
      assert.equal(people[1 - stays].drag([one, two][1 - stays]), false);
      assert.equal(people[stays].drag(kept), true);
      people[stays].keep(kept);
      assert.equal(settle(), kept(START));
      people[1 - stays].go("undo");
      assert.equal(settle(), kept(START));
      people[stays].go("undo");
      assert.equal(settle(), START);
    });
    test(`two people click for ${what} at the same moment, and one of the two stays (${ids}, ${firstHears})`, () => {
      const { people, send, hear, settle } = room(...ids);
      people[0].keep(one);
      people[1].keep(two);
      for (const person of people) send(person);
      hear(people[firstHears]);
      send(people[firstHears]);
      assert.equal(settle(), [one, two][stays](START));
    });
  }
}

test("a colour and a size of one part can be in two hands", () => {
  const { people: [ana, bea], settle } = room(1, 2);
  ana.drag(color(RED));
  bea.drag(width(90));
  settle();
  assert.ok(ana.drag(color(BLUE)));
  assert.ok(bea.drag(width(91)));
  ana.keep(color(BLUE));
  bea.keep(width(91));
  assert.equal(settle(), width(91)(color(BLUE)(START)));
  ana.go("undo");
  assert.equal(settle(), width(91)(START));
});

test("a colour and a place that come at the same moment both stay", () => {
  const { people: [ana, bea], settle } = room(1, 2);
  ana.write(none(START));
  settle();
  ana.keep(color(RED));
  bea.keep(place("1, 2, 3"));
  const text = settle();
  assert.match(text, /color\(0\.7, 0\.1, 0\.1\)/);
  assert.match(text, /move\(1, 2, 3\)/);
});

test("undo leaves what somebody else wrote over it later, and takes back the step before", () => {
  const { people: [ana, bea], settle } = room(1, 2);
  ana.keep(radius(6));
  ana.keep(color(RED));
  settle();
  bea.keep(color(BLUE));
  settle();
  ana.go("undo");
  assert.equal(settle(), color(BLUE)(START));
  ana.go("undo");
  assert.equal(settle(), color(BLUE)(START));
  ana.go("redo");
  assert.equal(settle(), color(BLUE)(radius(6)(START)));
  for (let i = 0; i < 3; i++) ana.go("redo");
  assert.equal(settle(), color(BLUE)(radius(6)(START)));
  bea.go("undo");
  assert.equal(settle(), color(RED)(radius(6)(START)));
});

test("redo after all steps are gone writes no text twice", () => {
  const { people: [ana, bea], settle } = room(1, 2);
  ana.write(none(START));
  settle();
  bea.keep(color("1, 1, 1"));
  settle();
  ana.keep(color("0.9, 0.9, 0.9"));
  settle();
  bea.keep(color("0.4, 0.4, 0.4"));
  settle();
  for (const way of ["undo", "undo", "undo", "redo", "redo", "redo", "undo"] as const) {
    bea.go(way);
    const [line] = settle().split("\n").slice(1);
    assert.match(line, /^top = box\(120, 80, 6\)( \| color\([\d., ]+\))?$/);
  }
});

test("a drag that is taken back leaves the step of the other person as it was", () => {
  const { people: [ana, bea], settle } = room(1, 2);
  ana.keep(color(RED));
  settle();
  bea.drag(color(BLUE));
  settle();
  bea.cancel();
  assert.equal(settle(), color(RED)(START));
  ana.go("undo");
  assert.equal(settle(), START);
  ana.go("redo");
  assert.equal(settle(), color(RED)(START));
});

test("a model writes over a value in the hand: its value stands until the hand moves on, and stays when the hand gives up", () => {
  for (const goesOn of [true, false]) {
    const { people: [ana, bea], settle } = room(1, 2);
    ana.drag(color(RED));
    settle();
    bea.write(color(BLUE)(bea.text));
    assert.equal(settle(), color(BLUE)(START));
    if (goesOn) ana.keep(color("0.5, 0.5, 0.5"));
    else ana.cancel();
    assert.equal(settle(), goesOn ? color("0.5, 0.5, 0.5")(START) : color(BLUE)(START));
    ana.go("undo");
    assert.equal(settle(), color(BLUE)(START));
  }
});

test("the answer of a model is one step, and what a friend changed in it stays", () => {
  const { people: [ana, bea], settle } = room(1, 2);
  ana.write(color(RED)(START), 70);
  ana.write(radius(9)(ana.text), 70);
  settle();
  bea.keep(radius(20));
  settle();
  ana.go("undo");
  assert.equal(settle(), radius(20)(START));
  ana.go("redo");
  assert.equal(settle(), color(RED)(radius(20)(START)));
});

test("undo of two values in a line that somebody else wrote anew since leaves that line as it is", () => {
  const { people: [ana, bea], settle } = room(1, 2);
  ana.keep((text) => radius(6)(width(90)(color(RED)(text))));
  settle();
  bea.write(bea.text.replace(/top = .*/, "top = ball(33) & ball(9)"));
  const theirs = settle();
  ana.go("undo");
  assert.equal(settle(), radius(5)(theirs));
  ana.go("redo");
  assert.equal(settle(), theirs);
  bea.go("undo");
  assert.equal(settle(), radius(6)(width(90)(color(RED)(START))));
});

/** Numbers that repeat for the same seed. */
function dice(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 8) % below;
  };
}
const SEEDS = Number(process.env.SEEDS ?? 60);
const FIRST = Number(process.env.FIRST ?? 1);
const N = String.raw`-?[\d.]+`;
const WHOLE = new RegExp(String.raw`^units\("mm"\)\ntop = box\(${N}, 80, 6\)(?: \| (?:color|move)\(${N}, ${N}, ${N}\))*\nleg = cyl\(${N}, 57\)\n$`);

test(`whatever three people do, and whenever they hear of it, every value is whole and everyone has the same (${SEEDS} seeds)`, () => {
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
    const roll = dice(seed);
    const { people, send, hear, settle } = room(...[[1, 2, 3], [3, 1, 2], [2, 3, 1]][seed % 3]);
    const log: string[] = [];
    const change = () => {
      const n = roll(90) + 10;
      return [color(`0.${n}, 0.1, 0.1`), place(`${n}, 0, 0`), width(n), radius(n), none][roll(5)];
    };
    const doing = people.map(change);
    try {
      for (let i = 0; i < 60; i++) {
        const who = roll(people.length);
        const person = people[who];
        const what = roll(12);
        log.push(`${person.id}:${what}`);
        if (what < 3) send(person, 1 + roll(4));
        else if (what < 6) hear(person, 1 + roll(4));
        else if (what < 8) person.drag(doing[who]);
        else if (what === 8) person.keep(doing[who]);
        else if (what === 9) person.cancel();
        else person.go(roll(3) ? "undo" : "redo");
        if (!person.held) doing[who] = change();
      }
      for (const person of people) person.cancel();
      assert.match(settle(), WHOLE);
      for (const person of people) for (const way of ["undo", "undo", "undo", "undo", "redo", "redo"] as const) {
        person.go(way);
        assert.match(settle(), WHOLE);
      }
    } catch (error) {
      (error as Error).message = `seed ${seed}: ${(error as Error).message}\n${log.join(" ")}`;
      throw error;
    }
  }
});

test("somebody changes a value that won already, and a third person changed the old one: one value stays", () => {
  for (const ids of [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]]) {
    const { people: [ana, bea, cid], send, hear, settle } = room(...ids);
    ana.keep(width(79));
    send(ana);
    hear(bea);
    bea.keep(width(55));
    cid.keep(width(44));
    assert.match(settle(), /box\((55|44), 80, 6\)/);
  }
});

const keys = (count: number, up: number) => `go = animate(keys=[${Array.from({ length: count }, (_, i) => `(${(i / 100).toFixed(2)}, ${(i % 50) + up})`).join(", ")}])\nbox1 = box(1, 1, 1) | move(go, 0, 0)\n`;
const lines = (count: number, up: number) => `${Array.from({ length: count }, (_, i) => `p${i} = box(${i + up}, 10, 10) | move(${i}, 0, ${up})`).join("\n")}\n`;

for (const [what, make, few, many] of [
  ["keys in one line", keys, 10_000, 100_000],
  ["lines", lines, 400, 4_000],
] as const) {
  test(`a step of a drag over ten times as many ${what} takes no more than in proportion`, () => {
    const step = (count: number) => {
      const times: number[] = [];
      let state = EditorState.create({ doc: make(count, 1), extensions: steps(() => false) });
      const settled = state.doc.toString();
      let back = ChangeSet.empty(state.doc.length);
      for (let up = 2; up < 9; up++) {
        const next = make(count, up);
        const start = performance.now();
        const change = state.update({ changes: differences(state.doc.toString(), next), annotations: Transaction.addToHistory.of(false) });
        back = change.changes.invert(state.doc).compose(back);
        ({ state } = change);
        times.push(performance.now() - start);
        assert.equal(state.doc.toString(), next);
      }
      assert.equal(back.apply(state.doc).toString(), settled);
      return Math.min(...times);
    };
    step(few);
    // Three times the proportion, for a machine that does other work.
    const [small, large] = [step(few), step(many)];
    assert.ok(large < Math.max(small, 0.5) * 30, `${small.toFixed(1)} ms and ${large.toFixed(1)} ms`);
  });
}

test("undo and what a friend writes over eight times as many places take no more than in proportion", (t) => {
  const ranges = ChangeDesc.prototype.iterChangedRanges;
  const scans = [
    t.mock.method(ChangeDesc.prototype, "iterChangedRanges"),
    t.mock.method(ChangeSet.prototype, "iterChanges"),
    t.mock.method(ChangeDesc.prototype, "mapPos"),
  ];
  const work = (count: number) => {
    const original = lines(count, 1);
    const mine = lines(count, 2);
    let state = EditorState.create({ doc: original, extensions: steps(() => false) });
    const write = (next: string, isMine: boolean) => {
      state = state.update({ changes: differences(state.doc.toString(), next), annotations: isMine ? turn.of(1) : Transaction.addToHistory.of(false) }).state;
    };
    const theirs = lines(count, 3).replaceAll("box", "ball");
    write(mine, true);
    for (const scan of scans) scan.mock.resetCalls();
    state = travel(state, "undo").at(-1)!.state;
    assert.equal(state.doc.toString(), original);
    state = travel(state, "redo").at(-1)!.state;
    assert.equal(state.doc.toString(), mine);
    write(theirs, false);
    state = travel(state, "undo").at(-1)!.state;
    assert.equal(state.doc.toString(), theirs);

    // Charge each traversal for the ranges it can visit. Calling mapPos on the
    // entire change set for every place would make this grow quadratically.
    let visits = 0;
    for (const scan of scans) for (const call of scan.mock.calls) {
      ranges.call(call.this as ChangeDesc, () => visits++);
    }
    return visits;
  };
  const [small, large] = [work(1_000), work(8_000)];
  const measured = `${small} and ${large} change ranges`;
  t.diagnostic(measured);
  assert.ok(small > 0 && large > 0 && large < small * 24, measured);
});
