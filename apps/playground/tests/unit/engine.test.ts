/** The queue of the engine, with a simulated worker and clock. Whatever people do, and in any order, the page keeps its promises. */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { WAITS_MS } from "../../src/arrival.ts";
import { Engine } from "../../src/engine/engine.ts";
import type { Reply, Request, RunResult } from "../../src/engine/types.ts";

const ORDERS = 1000;
const STEPS = 14;
const LOADING_MS = 300;
const LIMIT_MS = 20_000;
const FOREVER = "forever";
const BROKEN = "broken";
const CRASH = "crash";
/** Works in the worker that made it, and breaks every other one. */
const FRAGILE = "fragile";
/** Makes the lines after it quick, as a smaller number does. */
const FEW = "few 0";
/** Needs a download of its own, the first time in each worker. */
const PERSON = "person";
const BODY_MS = 45_000;
/** Makes no part, as a number or a function does. */
const SIZE = "size 10";
const NO_SCENE = "There is no scene.";

/** Every promise that can go on has gone on. */
const settled = () => new Promise<void>((resolve) => process.nextTick(resolve));

/** Time passes only here, from one timer to the next. */
class Clock {
  #now = 0;
  #last = 0;
  readonly #timers = new Map<number, { at: number; then: () => void }>();

  set = (then: () => void, ms = 0): number => {
    this.#timers.set(++this.#last, { at: this.#now + ms, then });
    return this.#last;
  };
  clear = (id: number): void => void this.#timers.delete(id);

  async pass(ms: number): Promise<void> {
    const end = this.#now + ms;
    for (;;) {
      const [next] = [...this.#timers].filter(([, { at }]) => at <= end).sort(([, a], [, b]) => a.at - b.at);
      if (!next) break;
      const [id, { at, then }] = next;
      this.#timers.delete(id);
      this.#now = at;
      then();
      await settled();
    }
    this.#now = end;
    await settled();
  }
}
const clock = new Clock();

/**
 * How long a script takes and how it ends, for an engine that has the results of `known`. Each line is
 * a name and its time, as in `lamp 3000`. The lines before an error, or before the end, are known after it.
 */
function calculate(script: string, known: Set<string>): { ms: number; end: "scene" | "error" | "crash" | "never" } {
  let ms = 1;
  let isQuick = false;
  for (const line of script.split("\n")) {
    const code = line.replace(/#.*/, "").trim();
    const time = code.split(" ")[1];
    const result = `${isQuick} ${code}`;
    if (!code || known.has(result)) continue;
    if (time === PERSON) continue;
    if (time === BROKEN) return { ms, end: "error" };
    if (time === CRASH || (time === FRAGILE && FakeWorker.made.has(code))) return { ms, end: "crash" };
    if (time === FOREVER && !isQuick) return { ms, end: "never" };
    ms += time === FRAGILE ? 0 : isQuick ? 10 : Number(time);
    if (code === FEW) isQuick = true;
    else known.add(result);
  }
  return { ms, end: "scene" };
}

/** Like the real one, it keeps what it calculated, stays at the last scene after an error, and can break. */
class FakeWorker {
  static alive = new Set<FakeWorker>();
  static most = 0;
  static sent: string[] = [];
  static made = new Set<string>();
  /** What each of the next workers does not get: a file of its code, as the browser says it, or the engine. */
  static losses: (string | null)[] = [];
  /** A file that a worker cannot take: it says so, or it breaks. */
  static hard = new Map<string, "refuses" | "breaks">();
  /** The scripts of the questions about measures, one for each turn. An answer takes this many turns. */
  static measured: string[] = [];
  static turns = 1;
  /** How far each question about a pull or a length went. */
  static pulled: number[] = [];
  readonly files = new Set<string>();
  onmessage: (event: { data: Reply }) => void = () => {};
  onerror: (event: { message?: string; preventDefault: () => void }) => void = () => {};
  scene: string | null = null;
  hasBody = false;
  readonly known = new Set<string>();
  readonly #timers = new Set<number>();

  constructor() {
    FakeWorker.alive.add(this);
    FakeWorker.most = Math.max(FakeWorker.most, FakeWorker.alive.size);
    const loss = FakeWorker.losses.shift();
    this.#later(LOADING_MS, () => {
      if (loss) this.onerror({ message: loss, preventDefault: () => {} });
      else this.onmessage({ data: loss === undefined ? { isLoaded: true, reference: "the language" } : { isLoaded: false } });
    });
  }

  get isWorking(): boolean {
    return this.#timers.size > 0;
  }

  postMessage(message: { id: number; request: Request } | { gift: { name: string } } | { module: WebAssembly.Module | null }): void {
    if ("module" in message) return;
    if ("gift" in message) {
      const { name } = message.gift;
      const how = FakeWorker.hard.get(name);
      if (!how) return void this.files.add(name);
      return this.#later(LOADING_MS + 1, () => this.onmessage({ data: { lost: name, why: "no memory", isBroken: how === "breaks" } }));
    }
    const { id, request } = message;
    if (request.kind === "give") {
      return this.#later(5, () => {
        const how = FakeWorker.hard.get(request.name);
        if (how === "breaks") return this.onerror({ preventDefault: () => {} });
        if (!how) this.files.add(request.name);
        this.onmessage({ data: how ? { id, error: "no memory" } : { id, value: true } });
      });
    }
    const say = (value: unknown) => this.onmessage({ data: { id, value } as Reply });
    // The real one runs the script of the scene before, to know what it was.
    if (request.kind === "effects" && request.before.some((script) => calculate(script, this.known).end === "never")) return this.#later(1e12, () => {});
    if (request.kind === "extent" || request.kind === "coat") {
      FakeWorker.measured.push(request.script);
      return this.#later(30, () => say(FakeWorker.measured.length % FakeWorker.turns ? "later" : { size: [1, 1, 1] }));
    }
    if (request.kind === "pull") FakeWorker.pulled.push(request.by);
    if (request.kind === "resize") FakeWorker.pulled.push(request.length);
    if (request.kind === "instant") FakeWorker.pulled.push(request.second);
    if (request.kind !== "run") return this.#later(200, () => (this.scene === null ? this.onmessage({ data: { id, error: NO_SCENE } }) : say(this.scene)));
    const { script } = request;
    FakeWorker.sent.push(script);
    if (!script.includes(PERSON) || this.hasBody) return this.#run(script, say);
    this.onmessage({ data: { id, isFetching: true } });
    this.#later(BODY_MS, () => {
      this.hasBody = true;
      this.onmessage({ data: { id, isFetching: false } });
      this.#run(script, say);
    });
  }

  #run(script: string, say: (value: unknown) => void): void {
    const { ms, end } = calculate(script, this.known);
    for (const [code] of script.matchAll(/\w+ fragile/g)) if (this.known.has(`false ${code}`)) FakeWorker.made.add(code);
    if (end === "never") return this.#later(1e12, () => {});
    this.#later(ms, () => {
      if (end === "crash") return this.onerror({ preventDefault: () => {} });
      if (end === "error") return say({ ok: false, line: 1, message: "An error." });
      this.scene = script;
      say({ ok: true, report: script, parts: script.split("\n").filter((line) => line && line !== SIZE) });
    });
  }

  terminate(): void {
    for (const timer of this.#timers) clock.clear(timer);
    this.#timers.clear();
    FakeWorker.alive.delete(this);
  }

  #later(ms: number, then: () => void): void {
    const timer = clock.set(() => {
      this.#timers.delete(timer);
      then();
    }, ms);
    this.#timers.add(timer);
  }
}

/** The page around the queue: what it shows, what it waits for, and what went wrong. */
class Page {
  script = "";
  scene: string | null = null;
  /** Why the script on the page has no scene. */
  told: string | null = null;
  work: string | null = null;
  readonly open = new Set<string>();
  readonly wrong: string[] = [];
  readonly engine = new Engine((work) => (this.work = work));
  /** Scripts that somebody lets take their time. */
  readonly patient = new Set<string>();
  /** The person did not want to wait for the scene of before, so a script can start from nothing. */
  #isStopped = false;
  #asked = 0;

  run(script: string, { isNew, isPiece = false }: { isNew: boolean; isPiece?: boolean }): void {
    this.script = script;
    this.told = null;
    if (!isNew) this.patient.add(script);
    const since = FakeWorker.sent.length;
    this.#follow("run", this.engine.run(script, { isNew, isPiece }), (result) => {
      // The start of a script that makes nothing yet leaves the scene of before where it is.
      if (result?.ok && isPiece && !result.parts.length && this.scene !== null) return;
      if (result?.ok) {
        this.scene = result.report;
        this.told = null;
        this.#isStopped = false;
      } else if (result) this.told = result.message;
      // While a script arrives, each piece can have the answer of the last one. The whole script comes after them.
      const isUntried = !isPiece && !FakeWorker.sent.includes(script, since);
      if (result && !result.ok && result.trouble === "slow" && isUntried && this.#isQuick(script)) this.wrong.push(`"${script}" is not slow`);
    });
  }

  /** A model's script runs while it arrives, and again when it is whole. */
  async arrive(scripts: string[], pause: number): Promise<void> {
    for (const script of scripts) {
      this.run(script, { isNew: true, isPiece: true });
      await clock.pass(pause);
    }
    this.run(scripts.at(-1)!, { isNew: true });
  }

  /** What a friend changed has a limit only while a slow line of someone else is in it. A comment changes nothing. */
  receive(script: string): void {
    const isComment = codeOf(script) === codeOf(this.script);
    const isPatient = !isComment || [script, this.script].some((text) => this.patient.has(text));
    this.run(script, { isNew: this.engine.isOnTrial(script) });
    if (!isPatient) this.patient.delete(script);
  }

  stop(): void {
    this.#isStopped = true;
    this.engine.stop();
  }

  /** A download, a check or a picture is of the scene on the page. */
  ask(what: "export" | "check" | "look"): void {
    const work: Promise<unknown> = what === "export" ? this.engine.export("glb") : what === "check" ? this.engine.check() : this.engine.look("iso");
    this.#follow(what, work, (of) => {
      // One that breaks the next engine cannot come back, and then the engine has only the start of the new one.
      const isLost = this.scene?.includes(FRAGILE) && typeof of === "string" && codeOf(of).split("\n").every((line) => line === SIZE);
      if (of !== this.scene && !isLost) this.wrong.push(`${what} of "${of}" and not of "${this.scene}"`);
    });
  }

  wait(what: "turn" | "reference"): void {
    this.#follow<unknown>(what, this.engine[what](), () => {});
  }

  #follow<T>(what: string, work: Promise<T>, then: (value: T) => void): void {
    const name = `${what} ${++this.#asked}`;
    this.open.add(name);
    const failed = ({ message }: Error) => {
      if (message === NO_SCENE && this.scene !== null && !this.scene.includes(FRAGILE)) this.wrong.push(`${what} lost the scene`);
    };
    void work.then(then, failed).finally(() => this.open.delete(name));
  }

  /** Whether a script would have a scene or an error in time, now. An empty worker gets the last scene back first. */
  #isQuick(script: string): boolean {
    const known = new Set([...FakeWorker.alive].flatMap((worker) => [...worker.known]));
    if (!known.size && this.scene !== null && !this.#isStopped && calculate(this.scene, known).end !== "scene") known.clear();
    const { ms, end } = calculate(script, known);
    return (end === "scene" || end === "error") && ms <= LIMIT_MS;
  }
}

const codeOf = (script: string) => script.replace(/ *#.*/g, "").replace(/\n+/g, "\n").trim();

/** The same numbers each time (mulberry32). */
function dice(seed: number): (sides: number) => number {
  return (sides) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * sides);
  };
}

const NEW = { isNew: true };

before(() => {
  Object.assign(globalThis, { window: globalThis, Worker: FakeWorker, setTimeout: clock.set, clearTimeout: clock.clear });
});

/** What people and models do. */
function steps(page: Page, roll: (sides: number) => number): [string, () => void | Promise<void>][] {
  const one = <T,>(...choices: T[]): T => choices[roll(choices.length)];
  const line = () => `${one(..."abcdef")} ${one<number | string>(10, 3000, 8000, 13_000, FOREVER, FOREVER, FRAGILE, PERSON)}`;
  const lines = () => page.script.split("\n");
  const add = (text: string, at = roll(lines().length + 1)) => lines().toSpliced(at, 0, text).join("\n");
  let slow = ["a 13000", "b 13000"];
  return [
    ["types a line", () => page.run(add(line(), lines().length), NEW)],
    ["types a line somewhere", () => page.run(add(line()), NEW)],
    ["types an error", () => page.run(add(`x ${one(BROKEN, CRASH)}`), NEW)],
    ["types a letter and takes it back", () => [`${page.script}\n# 0`, page.script].forEach((script) => page.run(script, NEW))],
    ["starts again", () => page.run(line(), NEW)],
    ["goes back", () => page.run(lines().slice(0, -1).join("\n") || line(), { isNew: false })],
    ["calculates anyway", () => page.run(page.script, { isNew: false })],
    ["stops", () => page.stop()],
    ["the model writes", () => {
      slow = one(["a 13000", "b 13000"], [line(), line(), line()]);
      return page.arrive(slow.map((_, i) => slow.slice(0, i + 1).join("\n")), one(0, 5000, 21_000));
    }],
    ["the model writes its sizes first, and somebody asks for the scene meanwhile", async () => {
      page.run(SIZE, { isNew: true, isPiece: true });
      await clock.pass(one(0, 400));
      page.ask(one("export", "check", "look"));
      await clock.pass(one(0, 5000));
      await page.arrive([`${SIZE}\n${SIZE}`, one(`${SIZE}\n${line()}`, SIZE)], one(0, 5000));
    }],
    ["the model writes all of it again", () => page.run(slow.join("\n"), NEW)],
    ["the model writes it in two halves", async () => {
      page.run(one(slow[0], `${slow[0]}\nx ${BROKEN}`), NEW);
      await clock.pass(one(5000, 21_000));
      page.run(slow.join("\n"), NEW);
    }],
    ["the model changes a line", () => {
      const at = roll(lines().length);
      const added = [line(), one(FEW, line())];
      return page.arrive(added.map((_, i) => lines().toSpliced(at, 1, ...added.slice(0, i + 1)).join("\n")), one(0, 5000, 21_000));
    }],
    ["a friend adds a line", () => page.receive(add(line()))],
    ["a friend adds a comment", () => page.receive(add("# nice"))],
    ["a friend adds a comment to a line", () => {
      const at = roll(lines().length);
      page.receive(lines().with(at, `${lines()[at]}  # nice`).join("\n"));
    }],
    ["downloads", () => page.ask("export")],
    ["checks", () => page.ask("check")],
    ["looks", () => page.ask("look")],
    ["waits for its turn", () => page.wait("turn")],
    ["asks for the language", () => page.wait("reference")],
    ["loses the network for a moment", () => void (FakeWorker.losses = one([null], Array(1 + roll(5)).fill("A file.")))],
  ];
}

test(`${ORDERS} random orders keep the promises of the queue`, async () => {
  for (let seed = 1; seed <= ORDERS; seed++) {
    const roll = dice(seed);
    FakeWorker.made.clear();
    FakeWorker.sent.length = FakeWorker.most = 0;
    FakeWorker.losses = [];
    const page = new Page();
    const all = steps(page, roll);
    const story: string[] = [];
    page.run(["a 10", "a 10", "a 8000\nb 8000\nc 8000"][roll(3)], { isNew: false });
    for (let i = 0; i < STEPS; i++) {
      const [name, step] = all[roll(all.length)];
      await step();
      const ms = [0, 0, 400, 5000, 21_000][roll(5)];
      story.push(name, ...(ms ? [`${ms} ms`] : []));
      await clock.pass(ms);
    }

    const told = (what: string) => `seed ${seed}: ${story.join(", ")}\nthe script:\n${page.script}\nthe scene:\n${page.scene}\n${what}`;
    const isWorking = () => [...FakeWorker.alive].some((worker) => worker.isWorking);
    await clock.pass(300_000);
    // Only what somebody lets take its time still runs, and they can stop it. What a friend added to it may need one more.
    for (let stops = 0; stops < 3 && isWorking(); stops++) {
      const now = FakeWorker.sent.at(-1)!;
      assert.ok(page.patient.has(now) && page.script.startsWith(now), told(`still calculates "${now}"`));
      assert.equal(page.work, "calculating", told("does not say that it calculates"));
      page.stop();
      await clock.pass(300_000);
    }
    assert.ok(!isWorking(), told("still works"));
    assert.deepEqual([...page.open], [], told("has no answer"));
    assert.deepEqual(page.wrong, [], told(page.wrong.join("\n")));
    assert.ok(page.scene === page.script || page.told, told("no words say why"));
    assert.equal(page.work, null, told("says that it works"));
    assert.ok(FakeWorker.most <= 1, told("two workers"));
    page.engine.dispose();
    assert.equal(FakeWorker.alive.size, 0, told("a worker is left"));
  }
});

/** The outcome of a run, once it has one. */
function hear<T>(work: Promise<T>): { said: T | undefined } {
  const heard: { said: T | undefined } = { said: undefined };
  void work.then((value) => (heard.said = value));
  return heard;
}
const later = (ms: number) => clock.pass(ms);

test("a scene from the disk has the limit, until somebody lets it take its time", async () => {
  const engine = new Engine(() => {});
  const heavy = "heavy 30000";
  const opened = hear(engine.run(heavy, { isNew: false, isLimited: true }));
  await later(19_000);
  assert.equal(opened.said, undefined);
  await later(2000);
  assert.equal((opened.said as unknown as { trouble?: string }).trouble, "slow");
  const anyway = hear(engine.run(heavy, { isNew: false }));
  await later(31_000);
  assert.equal(anyway.said?.ok, true);
  engine.dispose();
});

for (const isLimited of [true, false]) {
  test(`a new script takes the place of the first scene at once, ${isLimited ? "with" : "without"} a limit on that scene`, async () => {
    const engine = new Engine(() => {});
    const opened = hear(engine.run(`slow ${FOREVER}`, { isNew: false, isLimited }));
    await later(5000);
    const box = hear(engine.run("box 10", NEW));
    await later(1000);
    assert.equal(opened.said, null);
    assert.equal(box.said?.ok, true);
    const checked = hear(engine.check());
    await later(1000);
    assert.equal(checked.said as unknown, "box 10");
    // What nobody waited for is no scene to compare with.
    const compared = hear(engine.effects([`slow ${FOREVER}`]));
    await later(1000);
    assert.notEqual(compared.said, undefined);
    engine.dispose();
  });
}

test("a line more does not start the first scene again, nor its limit", async () => {
  const engine = new Engine(() => {});
  void engine.run("heavy 15000", { isNew: false, isLimited: true });
  await later(12_000);
  const typed = hear(engine.run("heavy 15000\nbox 10", NEW));
  await later(4000);
  assert.equal(typed.said?.ok, true);
  engine.dispose();

  const other = new Engine(() => {});
  void other.run(`slow ${FOREVER}`, { isNew: false, isLimited: true });
  await later(12_000);
  const more = hear(other.run(`slow ${FOREVER}\nbox 10`, NEW));
  await later(9000);
  assert.equal((more.said as { trouble?: string }).trouble, "slow");
  other.dispose();
});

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

test("one stop is enough for a slow line, when more lines come after it", async () => {
  const engine = new Engine(() => {});
  void engine.run(`slow ${FOREVER}`, { isNew: true, isPiece: true });
  await later(2000);
  engine.stop();
  const whole = hear(engine.run(`slow ${FOREVER}\nb 10\nc 10`, NEW));
  await later(1000);
  assert.equal((whole.said as { trouble?: string }).trouble, "stopped");
  // A person who types a line above it may have made it quick.
  const other = hear(engine.run("quick 10\nslow 10", NEW));
  await later(1000);
  assert.equal(other.said?.ok, true);
  engine.dispose();
});

test("an edit that was too slow while it arrived has the limit once more when it is whole", async () => {
  const engine = new Engine(() => {});
  void engine.run(`a 10\nslow ${FOREVER}\nz 10`, { isNew: true, isPiece: true });
  await later(21_000);
  // The last line of the edit can make the ones around it quick, and only the engine knows.
  const script = `a 10\nslow ${FOREVER}\nb 10\nz 10`;
  const trouble = ({ said }: ReturnType<typeof hear>) => (said as { trouble?: string } | undefined)?.trouble;
  const whole = hear(engine.run(script, NEW));
  await later(19_000);
  assert.equal(trouble(whole), undefined);
  await later(2000);
  assert.equal(trouble(whole), "slow");
  const again = hear(engine.run(script, NEW));
  await later(100);
  assert.equal(trouble(again), "slow");
  engine.dispose();
});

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
  FakeWorker.losses = Array(WAITS_MS.length).fill("A file.");
  const first = hear(engine.run("box 10", NEW));
  const language = hear(engine.reference());
  await later(10_000);
  assert.equal(first.said?.ok, true);
  assert.equal(language.said, "the language");
  engine.stop();

  void engine.run(`slow ${FOREVER}`, NEW);
  await later(1000);
  engine.stop();
  FakeWorker.losses = Array(WAITS_MS.length + 1).fill("A file.");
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
  FakeWorker.losses = ["first.js", "second.js", "third.js", "third.js", "third.js"].map((file) => `The script at ${file} failed to load.`);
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
  for (const text of [`${slow}\n#nice 0`, `#nice 0\n${slow}`, `${slow}  # nice`]) assert.equal(engine.isOnTrial(text), true, text);
  // Without the slow line it is only what the friend made.
  assert.equal(engine.isOnTrial("a 10\nheavy 25000"), false);
  await later(21_000);
  assert.equal(engine.isOnTrial(`${slow}\n#nice 0`), true);
  // The scene of before comes back for a check.
  void engine.check();
  await later(1000);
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
  const quick = hear(engine.run(`a 10\n${FEW}\nslow ${FOREVER}`, NEW));
  await later(1000);
  assert.equal(quick.said?.ok, true);
  engine.dispose();
});

test("a file that the engine does not take fails, and no other engine gets it", async () => {
  const lost: string[] = [];
  const engine = new Engine(() => {}, () => {}, (name) => lost.push(name));
  FakeWorker.hard = new Map([["full.glb", "refuses"], ["bomb.glb", "breaks"]]);
  void engine.run("a 10", NEW);
  const taken: string[] = [];
  const told: string[] = [];
  for (const name of ["chair.glb", "full.glb", "bomb.glb"]) void engine.give(name, new Uint8Array(1)).then(() => taken.push(name), ({ message }) => told.push(`${name}: ${message}`));
  await later(2000);
  assert.deepEqual(taken, ["chair.glb"]);
  assert.equal(told[0], "full.glb: no memory");
  assert.match(told[1], /^bomb\.glb: the engine stopped on this file/);
  const after = hear(engine.run("a 10\nb 10", NEW));
  await later(2000);
  assert.equal(after.said?.ok, true);
  assert.deepEqual([...FakeWorker.alive].flatMap(({ files }) => [...files]), ["chair.glb"]);
  assert.deepEqual(lost, []);
  engine.dispose();
  FakeWorker.hard.clear();
});

test("a file that breaks the next engine is given up once, and the scene still comes", async () => {
  const lost: string[] = [];
  const engine = new Engine(() => {}, () => {}, (name, why) => lost.push(`${name}: ${why}`));
  for (const name of ["chair.glb", "bomb.glb", "full.glb"]) void engine.give(name, new Uint8Array(1));
  void engine.run("a 10", NEW);
  await later(1000);
  FakeWorker.hard = new Map([["full.glb", "refuses"], ["bomb.glb", "breaks"]]);
  void engine.run(`a 10\nslow ${FOREVER}`, NEW);
  await later(1000);
  engine.stop();
  const next = hear(engine.run("a 10\nb 500", NEW));
  await later(5000);
  assert.equal(next.said?.ok, true);
  assert.deepEqual(lost.toSorted(), ["bomb.glb: no memory", "full.glb: no memory"]);
  assert.deepEqual([...FakeWorker.alive].flatMap(({ files }) => [...files]), ["chair.glb"]);
  engine.dispose();
  FakeWorker.hard.clear();
});

test("an engine whose project was closed answers nobody, however late they ask", async () => {
  const engine = new Engine(() => {});
  void engine.run("box 10", NEW);
  await later(1000);
  const during = hear(engine.measure("early.glb", new Uint8Array(1), "m"));
  await later(1);
  engine.dispose();
  const after = [engine.measure("late.glb", new Uint8Array(1), "m"), engine.give("late.glb", new Uint8Array(1)), engine.run("box 20", NEW)].map((work) => hear<unknown>(work));
  for (let i = 0; i < 5; i++) await later(LIMIT_MS + 1000);
  assert.equal(during.said, undefined);
  for (const { said } of after) assert.equal(said, undefined);
  assert.equal([...FakeWorker.alive].length, 0, "and there is no worker for them");
});

test("the time that a download takes does not count for the script", async () => {
  const engine = new Engine(() => {});
  const person = hear(engine.run(`ana ${PERSON}\nbox 15000`, NEW));
  await later(BODY_MS + 16_000);
  assert.equal(person.said?.ok, true);
  engine.dispose();
});

test("a script that is slow after its download is stopped", async () => {
  const engine = new Engine(() => {});
  const slow = hear(engine.run(`ana ${PERSON}\nslow ${FOREVER}`, NEW));
  await later(BODY_MS + 19_000);
  assert.equal(slow.said, undefined);
  await later(2000);
  assert.equal((slow.said as unknown as { trouble?: string }).trouble, "slow");
  engine.dispose();
});

test("somebody who types during a download does not start it again", async () => {
  const engine = new Engine(() => {});
  void engine.run(`ana ${PERSON}`, NEW);
  await later(5000);
  const typed = hear(engine.run(`ana ${PERSON}\nbox 10`, NEW));
  await later(BODY_MS);
  assert.equal(typed.said?.ok, true);
  engine.dispose();
});

test("a script that never ends is no scene to compare with, and at most one question waits for it", async () => {
  const endless = `slow ${FOREVER}`;
  const engine = new Engine(() => {});
  const answers: string[] = [];
  const ask = (before: string[]) => void engine.effects(before).then((said) => answers.push(String(said)), () => answers.push("no answer"));
  void engine.run("lamp 10", { isNew: true });
  await clock.pass(LOADING_MS + 100);
  // The person wrote it, and a change of the model took its place while it ran.
  void engine.run(endless, { isNew: true });
  void engine.run("desk 10", { isNew: true });
  await clock.pass(LIMIT_MS + LOADING_MS + 100);
  ask([endless, "lamp 10"]);
  await clock.pass(500);
  assert.deepEqual(answers, ["desk 10"]);

  // Another one never had its turn, so nobody knows that yet.
  const unknown = `slower ${FOREVER}`;
  ask([unknown, "lamp 10"]);
  await clock.pass(LIMIT_MS + LOADING_MS + 500);
  ask([unknown, "lamp 10"]);
  await clock.pass(LOADING_MS + 500);
  assert.deepEqual(answers, ["desk 10", "no answer", "desk 10"]);
  engine.dispose();
});

test("the question about a side gives its turn to what comes later, and ends when another side is chosen or the script changes", async () => {
  FakeWorker.turns = 20;
  FakeWorker.measured = [];
  const engine = new Engine(() => {});
  const spot = { at: [0, 0, 0], normal: [0, 0, 1] } as const;
  const ask = (part: string) => {
    const heard: { said?: unknown } = {};
    void engine.coat("lamp 10", part, spot as never).then((said) => (heard.said = said));
    return heard;
  };
  void engine.run("lamp 10", { isNew: true });
  await clock.pass(LOADING_MS + 100);
  const first = ask("lamp");
  await clock.pass(100);
  let isSeen = false;
  void engine.look("front" as never).then(() => (isSeen = true));
  // One turn of 30 ms and the picture itself, not all 20 turns.
  await clock.pass(240);
  assert.equal(isSeen, true);
  assert.equal(first.said, undefined);

  const second = ask("desk");
  await clock.pass(40);
  assert.equal(first.said, null);
  await clock.pass(1000);
  assert.deepEqual(second.said, { size: [1, 1, 1] });

  const old = ask("lamp");
  await clock.pass(100);
  void engine.run("lamp 3000", { isNew: true });
  const turns = FakeWorker.measured.length;
  await clock.pass(5000);
  assert.equal(FakeWorker.measured.length, turns);
  assert.equal(old.said, null);
  engine.dispose();
});

for (const kind of ["pull", "resize"] as const) {
  test(`only the newest place of a hand waits for its ${kind}, and where it let go is never lost`, async () => {
    FakeWorker.pulled = [];
    const engine = new Engine(() => {});
    const heard: unknown[] = [];
    const ask = (by: number, isPassing: boolean) => {
      const answer = kind === "pull" ? engine.pull("lamp 10", "lamp", [], { at: [0, 0, 0], normal: [0, 0, 1] }, by, true, isPassing) : engine.resize("lamp 10", "lamp", [], 0, by, true, isPassing);
      void answer.then((said) => (heard[by] = said));
    };
    void engine.run("lamp 10", { isNew: true });
    await clock.pass(LOADING_MS + 100);
    // Each answer takes 200 ms, and the hand has 9 more places before the first one.
    for (let by = 1; by <= 10; by++) ask(by, true);
    await clock.pass(400);
    assert.deepEqual(FakeWorker.pulled, [1, 10]);
    assert.deepEqual(heard.slice(1), ["lamp 10", ...Array(8).fill(null), "lamp 10"]);

    // The hand lets go at 12, and takes the side again before that has its answer.
    ask(11, true);
    ask(12, false);
    ask(13, true);
    await clock.pass(1000);
    assert.deepEqual(FakeWorker.pulled, [1, 10, 11, 12, 13]);
    assert.equal(heard[12], "lamp 10");
    engine.dispose();
  });
}

test("a key in the hand asks only for its newest place", async () => {
  FakeWorker.pulled = [];
  const engine = new Engine(() => {});
  void engine.run("lamp 10", { isNew: true });
  await clock.pass(LOADING_MS + 100);
  const heard: unknown[] = [];
  for (let second = 1; second <= 10; second++) void engine.instant("lamp 10", second, "lamp 10").then((said) => (heard[second] = said));
  await clock.pass(1000);
  assert.deepEqual(FakeWorker.pulled, [1, 10]);
  assert.deepEqual(heard.slice(1), ["lamp 10", ...Array(8).fill(null), "lamp 10"]);
  engine.dispose();
});

test("the question about the measures of a script ends when the script changes, and not when it runs again", async () => {
  FakeWorker.turns = 20;
  const engine = new Engine(() => {});
  const ask = (script: string) => {
    const heard: { said?: unknown } = {};
    void engine.extent(script, "lamp", []).then((said) => (heard.said = said));
    return heard;
  };
  void engine.run("lamp 10", { isNew: true });
  await clock.pass(LOADING_MS + 100);
  const same = ask("lamp 10");
  await clock.pass(100);
  void engine.run("lamp 10", { isNew: true });
  await clock.pass(1000);
  assert.deepEqual(same.said, { size: [1, 1, 1] });

  const old = ask("lamp 10");
  await clock.pass(100);
  // The new scene takes long, so each turn about the old script would be for nothing.
  void engine.run("lamp 3000", { isNew: true });
  const turns = FakeWorker.measured.length;
  await clock.pass(5000);
  assert.equal(FakeWorker.measured.length, turns);
  // It is not "there are no measures", which would empty the panel.
  assert.equal(old.said, "later");
  engine.dispose();
});
