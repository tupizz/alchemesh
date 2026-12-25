/** The queue of the engine, with a simulated worker and clock. Whatever people do, and in any order, the page ends with the scene of its script. */
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { WAITS_MS } from "../../src/arrival.ts";
import { Engine } from "../../src/engine/engine.ts";
import type { Reply, Request, Scene } from "../../src/engine/types.ts";

const ORDERS = 1000;
const STEPS = 14;
const LOADING_MS = 300;
const FOREVER = "forever";
const BROKEN = "broken";
const NO_SCENE = "There is no scene.";
const CRASH = "crash";
/** Works in the worker that made it, and breaks every other one. */
const FRAGILE = "fragile";

/**
 * Each line is a name and the time that it takes, as in `lamp 3000`. Like the engine, it keeps what it
 * calculated, stops at an error with the last scene in its hands, and can break.
 */
class FakeWorker {
  static alive = new Set<FakeWorker>();
  static made = new Set<string>();
  /** How many of the next workers do not get their files. */
  static lost = 0;
  /** The file that each of them does not get, as the browser says it. */
  static files: string[] = [];
  onmessage: (event: { data: Reply }) => void = () => {};
  onerror: (event: { message?: string; preventDefault: () => void }) => void = () => {};
  scene: string | null = null;
  #known = new Set<string>();
  #timers = new Set<NodeJS.Timeout>();

  constructor() {
    FakeWorker.alive.add(this);
    const isLost = FakeWorker.lost > 0;
    if (isLost) FakeWorker.lost--;
    const message = isLost ? FakeWorker.files.shift() : undefined;
    this.#later(LOADING_MS, () => (isLost ? this.onerror({ message, preventDefault: () => {} }) : this.onmessage({ data: { isLoaded: true, reference: "the language" } })));
  }

  get isWorking(): boolean {
    return this.#timers.size > 0;
  }

  postMessage({ id, request }: { id: number; request: Request }): void {
    const say = (value: unknown) => this.onmessage({ data: { id, value } as Reply });
    if (request.kind !== "run") return this.#later(200, () => (this.scene === null ? this.onmessage({ data: { id, error: NO_SCENE } }) : say(this.scene)));
    let ms = 1;
    for (const line of request.script.split("\n")) {
      const [, time] = line.split(" ");
      if (time === FOREVER) return this.#later(1e9, () => {});
      if (time === CRASH || (time === FRAGILE && FakeWorker.made.has(line) && !this.#known.has(line))) return this.#later(ms, () => this.onerror({ preventDefault: () => {} }));
      if (time === BROKEN) return this.#later(ms, () => say({ ok: false, line: 1, message: "An error." }));
      if (time === FRAGILE) FakeWorker.made.add(line);
      else if (!this.#known.has(line)) ms += Number(time);
      this.#known.add(line);
    }
    this.#later(ms, () => {
      this.scene = request.script;
      say({ ok: true, report: request.script });
    });
  }

  terminate(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    FakeWorker.alive.delete(this);
  }

  #later(ms: number, then: () => void): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      then();
    }, ms);
    this.#timers.add(timer);
  }
}

/** The same numbers each time (mulberry32). */
function dice(seed: number): (sides: number) => number {
  return (sides) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * sides);
  };
}

/** In small steps, because a timer that starts during a step counts from the end of it. */
function advance(ms: number): void {
  for (let passed = 0; passed < ms; passed += 100) mock.timers.tick(Math.min(100, ms - passed));
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

before(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(globalThis, { window: globalThis, Worker: FakeWorker });
});
after(() => mock.timers.reset());

test(`${ORDERS} random orders end with the scene of the script, and with nothing left to do`, async () => {
  for (let seed = 1; seed <= ORDERS; seed++) {
    const roll = dice(seed);
    FakeWorker.made.clear();
    FakeWorker.lost = roll(3);
    const story: string[] = [];
    let words: string | null = null;
    let scene: string | null = null;
    const open = new Set<string>();
    const wrong: string[] = [];
    const engine = new Engine((work) => (words = work));
    const follow = <T>(name: string, work: Promise<T>, then: (value: T) => void = () => {}) => {
      open.add(name);
      void work.then(then, ({ message }: Error) => message === NO_SCENE && !scene?.includes(FRAGILE) && isOfScene(null)).finally(() => open.delete(name));
    };
    const run = (script: string, how: { isNew: boolean; isPiece?: boolean }) =>
      follow(`run ${story.length}`, engine.run(script, how), (result) => {
        if (result?.ok) scene = (result as Scene).report;
      });

    const isOfScene = (value: unknown) => {
      if (value !== scene) wrong.push(`${value} instead of ${scene}`);
    };

    let script = "first 28000";
    const steps: [string, () => void][] = [
      ["adds a line", () => run((script += `\npart${roll(9)} ${[10, 10, 3000, 12_000, FRAGILE][roll(5)]}`), { isNew: roll(4) > 0 })],
      ["adds a slow line", () => run((script += `\nslow ${FOREVER}`), { isNew: roll(4) > 0 })],
      ["adds a line with an error", () => run((script += `\n${roll(2) ? `bad ${BROKEN}` : `worse ${CRASH}`}`), { isNew: true })],
      ["starts again", () => run((script = `other${roll(9)} 10`), { isNew: roll(4) > 0 })],
      ["corrects the last line", () => run((script = script.split("\n").slice(0, -1).join("\n") || "first 28000"), { isNew: roll(4) > 0 })],
      ["writes, line by line", () => {
        const lines = [`a${roll(9)} 10`, `b ${roll(3) ? 500 : FOREVER}`, "c 10"];
        script = "";
        for (const line of lines) run((script += (script ? "\n" : "") + line), { isNew: true, isPiece: true });
        run(script, { isNew: true });
      }],
      ["types a letter and takes it back", () => {
        run(`${script}\n# 0`, { isNew: true });
        run(script, { isNew: true });
      }],
      ["calculates anyway", () => run(script, { isNew: false })],
      ["stops", () => engine.stop()],
      ["stops", () => engine.stop()],
      ["downloads", () => follow(`export ${story.length}`, engine.export("glb"), isOfScene)],
      ["checks", () => follow(`check ${story.length}`, engine.check(), isOfScene)],
      ["loses the next downloads", () => void (FakeWorker.lost = 1 + roll(5))],
      ["waits for its turn", () => follow(`turn ${story.length}`, engine.turn())],
      ["asks for the language", () => follow(`reference ${story.length}`, engine.reference())],
    ];
    run(script, { isNew: false });
    for (let i = 0; i < STEPS; i++) {
      const [name, step] = steps[roll(steps.length)];
      story.push(name);
      step();
      const ms = [0, 0, 400, 5000, 21_000][roll(5)];
      if (ms) story.push(`${ms} ms`);
      advance(ms);
      await settled();
      assert.ok(FakeWorker.alive.size <= 1, `seed ${seed}: ${story.join(", ")}: a second worker`);
    }

    FakeWorker.lost = 0;
    run("last 10", { isNew: roll(2) > 0 });
    // The longest wait is the limit of what runs, the scene of before and what somebody asked for before this.
    advance(200_000);
    await settled();
    const told = `seed ${seed}: ${story.join(", ")}`;
    assert.equal(scene, "last 10", told);
    assert.deepEqual([...open], [], told);
    assert.deepEqual(wrong, [], told);
    assert.equal(words, null, told);
    assert.ok([...FakeWorker.alive].every((worker) => !worker.isWorking), told);
    engine.dispose();
    assert.equal(FakeWorker.alive.size, 0, told);
  }
});

/** The outcome of a run, once it has one. */
function hear<T>(work: Promise<T>): { said: T | undefined } {
  const heard: { said: T | undefined } = { said: undefined };
  void work.then((value) => (heard.said = value));
  return heard;
}
const later = async (ms: number) => {
  advance(ms);
  await settled();
};
const NEW = { isNew: true };

test("a script is not blamed for the scene of before, which somebody stopped on its way back", async () => {
  const engine = new Engine(() => {});
  void engine.run("heavy 15000", NEW);
  await later(16_000);
  void engine.run(`heavy 15000\nslow ${FOREVER}`, NEW);
  await later(21_000);
  const box = hear(engine.run("box 10", NEW));
  await later(1000);
  engine.stop();
  await later(0);
  assert.match((box.said as { message: string }).message, /did not start/);
  const again = hear(engine.run("box 10", NEW));
  await later(1000);
  assert.equal(again.said?.ok, true);
  const saved = hear(engine.export("glb"));
  await later(1000);
  assert.equal(saved.said as unknown, "box 10");
  engine.dispose();
});

for (const [name, before, after] of [
  ["after it", "", ""],
  ["in the middle of a script", "a 10\n", "\nz 10"],
]) {
  test(`one stop is enough for a slow line ${name}, when more lines come`, async () => {
    const engine = new Engine(() => {});
    void engine.run(`${before}slow ${FOREVER}${after}`, { isNew: true, isPiece: true });
    await later(2000);
    engine.stop();
    const whole = hear(engine.run(`${before}slow ${FOREVER}\nb 10\nc 10${after}`, NEW));
    await later(1000);
    assert.equal((whole.said as { trouble?: string }).trouble, "stopped");
    // A person who types a line above it may have made it quick.
    const other = hear(engine.run(`quick 10\n${before}slow 10${after}`, NEW));
    await later(1000);
    assert.equal(other.said?.ok, true);
    engine.dispose();
  });
}

test("a scene that other people add to is not started again each time", async () => {
  const engine = new Engine(() => {});
  let script = "heavy 60000";
  void engine.run(script, { isNew: false });
  let last = hear(engine.run(script, { isNew: false }));
  for (let i = 0; i < 6; i++) {
    await later(9000);
    last = hear(engine.run((script += `\npart${i} 10`), { isNew: false }));
  }
  await later(8000);
  assert.equal(last.said?.ok, true);
  engine.dispose();
});

test("a heavy scene comes back after an undo, without a limit", async () => {
  const engine = new Engine(() => {});
  void engine.run("heavy 30000", { isNew: false });
  await later(31_000);
  void engine.run(`heavy 30000\nslow ${FOREVER}`, NEW);
  await later(21_000);
  const undone = hear(engine.run("heavy 30000", NEW));
  await later(5000);
  // The next change needs that scene too.
  const next = hear(engine.run("heavy 30000\nbox 10", NEW));
  await later(26_000);
  assert.equal(undone.said?.ok, true);
  assert.equal(next.said?.ok, true);
  engine.dispose();
});

test("a scene that is nearly there is not lost when somebody types", async () => {
  const engine = new Engine(() => {});
  void engine.run("heavy 30000", { isNew: false });
  await later(15_000);
  const typed = hear(engine.run("heavy 30000\nbox 10", NEW));
  await later(16_000);
  assert.equal(typed.said?.ok, true);
  engine.dispose();
});

test("an engine that does not arrive is asked for again, and then the page says so", async () => {
  const engine = new Engine(() => {});
  FakeWorker.lost = WAITS_MS.length;
  const first = hear(engine.run("box 10", NEW));
  const language = hear(engine.reference());
  await later(10_000);
  assert.equal(first.said?.ok, true);
  assert.equal(language.said, "the language");
  engine.stop();

  void engine.run(`slow ${FOREVER}`, NEW);
  await later(1000);
  engine.stop();
  FakeWorker.lost = WAITS_MS.length + 1;
  const second = hear(engine.run("box 20", NEW));
  await later(5000);
  assert.equal(second.said, undefined);
  await later(5000);
  assert.equal((second.said as unknown as { trouble?: string }).trouble, "missing");
  const third = hear(engine.run("box 20", NEW));
  await later(1000);
  assert.equal(third.said?.ok, true);
  engine.dispose();
});

test("each file of the worker has tries of its own", async () => {
  const engine = new Engine(() => {});
  FakeWorker.files = ["first.js", "second.js", "third.js", "third.js", "third.js"].map((file) => `The script at ${file} failed to load.`);
  FakeWorker.lost = FakeWorker.files.length;
  const scene = hear(engine.run("box 10", NEW));
  await later(12_000);
  assert.equal(scene.said?.ok, true);
  engine.dispose();
});

test("a script that was given up and then worked is not refused any more, nor what grows from it", async () => {
  const engine = new Engine(() => {});
  void engine.run("a 10", NEW);
  await later(1000);
  const heavy = hear(engine.run("a 10\nheavy 25000", NEW));
  await later(5000);
  // A friend adds a comment. It has no limit, and starts from the heavy line.
  const comment = hear(engine.run("a 10\nheavy 25000\n#nice 0", { isNew: false }));
  await later(16_000);
  assert.equal((heavy.said as { trouble?: string }).trouble, "slow");
  await later(30_000);
  assert.equal(comment.said?.ok, true);
  for (const box of ["box 10", "box 20"]) {
    const added = hear(engine.run(`a 10\nheavy 25000\n#nice 0\n${box}`, NEW));
    await later(1000);
    assert.equal(added.said?.ok, true, box);
  }
  engine.dispose();
});

test("a letter and its undo do not start a heavy scene again", async () => {
  const engine = new Engine(() => {});
  void engine.run("heavy 50000", { isNew: false });
  await later(3000);
  const [worker] = FakeWorker.alive;
  void engine.run("heavy 50000\n# 0", NEW);
  await later(400);
  const back = hear(engine.run("heavy 50000", NEW));
  await later(48_000);
  assert.equal(back.said?.ok, true);
  assert.ok(FakeWorker.alive.has(worker));
  engine.dispose();
});

test("a new script that comes back keeps the limit that it had", async () => {
  const engine = new Engine(() => {});
  void engine.run(`slow ${FOREVER}`, NEW);
  await later(3000);
  void engine.run(`slow ${FOREVER}\n# 0`, NEW);
  const back = hear(engine.run(`slow ${FOREVER}`, NEW));
  await later(18_000);
  assert.equal((back.said as { trouble?: string }).trouble, "slow");
  engine.dispose();
});

test("what a friend changes elsewhere leaves the limit and the refusal of a slow script as they are", async () => {
  const engine = new Engine(() => {});
  const slow = `a 10\nslow ${FOREVER}`;
  void engine.run("a 10", NEW);
  await later(1000);
  assert.equal(engine.isOnTrial(slow), false);
  void engine.run(slow, NEW);
  await later(1000);
  for (const text of [`${slow}\n#nice 0`, `#nice 0\n${slow}`]) assert.equal(engine.isOnTrial(text), true, text);
  // Without the slow line it is only what the friend made.
  assert.equal(engine.isOnTrial("a 10\nheavy 25000"), false);
  await later(21_000);
  assert.equal(engine.isOnTrial(`${slow}\n#nice 0`), true);
  void engine.run("a 10", NEW);
  await later(1000);
  engine.dispose();
});

test("a line that comes between two others can make a slow script quick", async () => {
  const engine = new Engine(() => {});
  void engine.run(`a 10\nslow ${FOREVER}`, { isNew: true, isPiece: true });
  await later(2000);
  engine.stop();
  const whole = hear(engine.run(`a 10\nslow ${FOREVER}`, NEW));
  await later(100);
  assert.equal((whole.said as { trouble?: string }).trouble, "stopped");
  let isAsked = false;
  const { postMessage } = FakeWorker.prototype;
  FakeWorker.prototype.postMessage = function (message) {
    isAsked ||= message.request.kind === "run" && message.request.script.includes("n 10");
    postMessage.call(this, message);
  };
  void engine.run(`a 10\nn 10\nslow ${FOREVER}`, NEW);
  await later(1000);
  FakeWorker.prototype.postMessage = postMessage;
  assert.ok(isAsked);
  engine.dispose();
});
