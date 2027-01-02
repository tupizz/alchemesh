import { WAITS_MS } from "../arrival.ts";
import type { Field } from "../language/change.ts";
import { codeOf } from "../language/statements.ts";
import type { ScriptCamera } from "./cameras.ts";
import { engineModule, giveUpPerson, personModule } from "./modules.ts";
import { NO_MEMORY } from "./types.ts";
import type { Aimed, Bent, Coated, EdgePlace, Effects, Extent, Format, Instant, Limb, Measured, Origin, Picture, ToldFile, Pulled, Replies, Reply, Request, Rounding, RunResult, ScriptError, Side, Sized, Spot, Standing, Tint, Trouble, Vec3, View, WidthAnswer } from "./types.ts";

const canShare = typeof document !== "undefined" && typeof WebAssembly.compileStreaming === "function";

/** Start while the editor opens its project and loads the worker. The workshop waits for an edit. */
export function prepareEngine(): void {
  if (canShare) void engineModule().catch(() => {});
}

/** If a browser cannot share compiled code the worker gets its own copy. */
async function sendModule(worker: Worker, load: () => Promise<WebAssembly.Module>): Promise<void> {
  if (canShare) {
    try {
      worker.postMessage({ module: await load() });
      return;
    } catch {
      // Either the download failed or the browser cannot clone WebAssembly.Module.
    }
  }
  worker.postMessage({ module: null });
}

/** A script that needs longer than this is stopped, unless somebody let it take its time. */
const TIME_LIMIT_MS = 20_000;
/** What takes less than this needs no words. */
const NOTICE_MS = 1000;

const WHY: Record<Trouble, string> = {
  slow: `This script ran for more than ${TIME_LIMIT_MS / 1000} seconds and was stopped.`,
  stopped: "This script takes long. The person stopped it.",
  missing: "The engine could not be downloaded.",
};
/** Each level of it makes four faces from one, so it is why most scripts take long. */
export const DIVIDES = /\bsubsurf\(/;
const FEWER = " Fewer subsurf levels make it quicker: each one makes four faces from one.";
const why = (trouble: Trouble, script: string) => WHY[trouble] + (trouble === "slow" && DIVIDES.test(script) ? FEWER : "");
const NOT_STARTED = "This did not start: the scene of before was on its way back, and the person stopped that. Try again.";

/** What the person waits for. */
export type Work = "loading" | "calculating";

/** The engine gave no answer, for a reason that is not in the script. The message is for the person. */
export class EngineError extends Error {}

interface Job {
  /** `null` only waits for its turn. */
  request: Request | null;
  isLimited: boolean;
  /** A script that is new to this page. */
  isNew: boolean;
  /** The script still arrives, and more lines come. */
  isPiece: boolean;
  /** A place of a hand that goes on. Its next place makes this one useless. */
  isPassing: boolean;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

type RunJob = Job & { request: Extract<Request, { kind: "run" }> };
const isRun = (job: Job | null): job is RunJob => job?.request?.kind === "run";
const isTint = ({ request }: Job) => request?.kind === "tint";

/**
 * The engine, in a worker. Requests run one at a time, in order. Only the newest script matters: a
 * run that has not started is dropped when a newer one arrives, and one that has gets the limit. The
 * first scene of the page ends at once then, because nobody made it here.
 *
 * A worker that takes too long, or breaks, is replaced by an empty one. The last good scene then
 * comes back before what needs it, without a limit, so the limit is only for what is new.
 */
export class Engine {
  #worker: Worker | null = null;
  /** The worker has the engine. */
  #isLoaded = false;
  /** How many times in a row each of its files did not arrive, and the timer of the next try. */
  #losses = new Map<string, number>();
  #nextTry = 0;
  /** The worker has a scene. */
  #hasScene = false;
  /** The script of the last scene that worked. The start of one that arrives and makes nothing yet does not count. */
  #good: string | null = null;
  /** The worker is at such a start, and whoever asks about the scene means the one of before. */
  #isAtStart = false;
  /** The person did not want to wait for that scene, so a new script goes first. */
  #isGoodSkipped = false;
  /**
   * The last script that took too long, until the engine answers another one. A model's script runs
   * while it arrives and again when it is whole, and one no is enough.
   */
  #refused: { script: string; isPiece: boolean; trouble: "slow" | "stopped" } | null = null;
  /** Scripts that a worker did not come back from. A question about an earlier scene leaves them out. */
  #endless = new Set<string>();
  /** The newest script, if it has a limit. */
  #tried: string | null = null;
  #reference: string | null = null;
  #readers: { resolve: (reference: string) => void; reject: (error: Error) => void }[] = [];
  #queue: Job[] = [];
  #active: Job | null = null;
  /** The last good scene is on its way back, and nobody asked for it. */
  #isRestoring = false;
  /** A newer script waits for the end of the active one. */
  #isReplaced = false;
  #limit = 0;
  /** The active request waits for the network, and that time is nobody's fault. */
  #isFetching = false;
  #notice = 0;
  /** What the person waits for, and what they read. The words come later. */
  #work: Work | null = null;
  #said: Work | null = null;
  #id = 0;
  #isOver = false;
  /** The question about the measures of a part that still matters. */
  #measuring: { script: string } | null = null;
  /** The question about a side that still matters. */
  #coating: { script: string } | null = null;
  /** What scripts can load. Each new worker gets them all. */
  #files = new Map<string, Uint8Array>();
  readonly #waits: (work: Work | null) => void;
  readonly #arrives: () => void;
  readonly #loses: (file: string, why: string) => void;

  /**
   * `waits` hears what takes long enough for a person to ask themselves what happens, `arrives` when
   * there is an engine, and `loses` when a new one cannot take a file that the last one had.
   */
  constructor(waits: (work: Work | null) => void, arrives = () => {}, loses: (file: string, why: string) => void = () => {}) {
    this.#waits = waits;
    this.#arrives = arrives;
    this.#loses = loses;
  }

  /**
   * `null` means that a newer run took its place. A script that is new to this page has a limit of
   * time, and so has one with `isLimited`. `isPiece` says that more of it comes.
   */
  run(script: string, { isNew, isPiece = false, isLimited = isNew }: { isNew: boolean; isPiece?: boolean; isLimited?: boolean }): Promise<RunResult | null> {
    this.#tried = isNew ? script : null;
    if (this.#measuring?.script !== script) this.#measuring = null;
    if (this.#coating?.script !== script) this.#coating = null;
    if (!isNew) this.#refused = null;
    this.#drop((job) => isRun(job) || isTint(job));
    if (isRun(this.#active) && !this.#isRestoring) {
      const { script: before } = this.#active.request;
      // It goes on when the new script starts from it: from the last good scene, or, for the first scene and without a limit, from a part of itself.
      const isFirst = this.#good === null && !this.#active.isNew;
      const isStart = isNew && !isFirst ? before === this.#good : hasAll(script, before, false);
      if (script === before) this.#keep();
      else if (isNew && isFirst && !isStart) {
        this.#endless.add(before);
        this.#empty();
        this.#finish()!.resolve(null as never);
      } else if (!isStart) {
        this.#isReplaced = true;
        this.#startLimit();
      }
    }
    return this.#ask({ kind: "run", script }, isLimited, isPiece, false, isNew);
  }

  /** What a colour changes in the last scene, from the script with a trial of it. `null` when a new scene or another trial comes first. */
  tint(script: string): Promise<Tint | "scene" | null> {
    this.#drop(isTint);
    return this.#ask({ kind: "tint", script }, true);
  }

  /** Whether a script still has a line of the newest one with a limit, and that line has not worked. A comment does not count. */
  isOnTrial(script: string): boolean {
    const [tried, lines, known] = [this.#tried, script, this.#good].map((text) => new Set((text ?? "").split("\n").map(codeOf)));
    return [...tried].some((line) => line && lines.has(line) && !known.has(line));
  }

  /** Resolves when everything that was asked for until now has its answer. */
  turn(): Promise<void> {
    return this.#ask(null);
  }

  /** It comes with the engine, so it waits for no scene. */
  reference(): Promise<string> {
    if (this.#reference !== null) return Promise.resolve(this.#reference);
    return new Promise((resolve, reject) => {
      if (this.#isOver) return;
      this.#readers.push({ resolve, reject });
      this.#load();
    });
  }

  /** An empty name stands for the whole scene. */
  look(view: View, part = "", size = 640): Promise<Picture> {
    return this.#ask({ kind: "look", view, part, size }, true);
  }

  /** Measures a part, or the whole scene for an empty name, and compares the scene with what is `expected`. The first script of `before` that runs is the scene from before a change. */
  check(part?: string, expected: readonly string[] = [], before: readonly string[] = []): Promise<string> {
    return this.#ask({ kind: "check", part, expected, before: this.#ended(before) }, true);
  }

  /** What is other than in the scene of the first script of `before` that runs, and what nothing holds, in words for a model. */
  effects(before: readonly string[]): Promise<Effects> {
    return this.#ask({ kind: "effects", before: this.#ended(before) }, true);
  }

  #ended(scripts: readonly string[]): string[] {
    return scripts.filter((script) => !this.#endless.has(script));
  }

  /** The script with another target for a joint. Fails, in words for a person, when the joint cannot get there. */
  aim(script: string, joint: string, target: Vec3): Promise<Aimed> {
    return this.#ask({ kind: "aim", script, joint, target }, true);
  }

  /** Where a person has the hands, the feet, the hips and the head. `null` for a part without them. */
  points(script: string, part: string): Promise<Standing | null> {
    return this.#ask({ kind: "points", script, part }, true);
  }

  /** The script with a part of a person at a point of the scene, or as near to it as they reach. */
  put(script: string, part: string, limb: Limb, at: Vec3): Promise<Aimed> {
    return this.#ask({ kind: "put", script, part, limb, at }, true);
  }

  /** Prepares the mesh of a person for `bend`, which does it by itself when nobody asked before. */
  ready(script: string, part: string): Promise<boolean> {
    return this.#ask({ kind: "ready", script, part }, true);
  }

  /** The same person with a part at another point, and no other script. `null` when only a new scene can show that. */
  bend(script: string, part: string, limb: Limb, at: Vec3): Promise<Bent | null> {
    return this.#ask({ kind: "bend", script, part, limb, at }, true);
  }

  /** The step that made the face with this spot. `null` when no step of the part has it, or when somebody asks for another face first. */
  origin(script: string, part: string, spot: Spot): Promise<Origin | null> {
    this.#drop(({ request }) => request?.kind === "origin");
    return this.#ask({ kind: "origin", script, part, spot }, true);
  }

  /**
   * What the script calls the side with this spot, to paint no other. `null` when it has no words for it
   * alone, or when another script or another side came before the answer.
   */
  async coat(script: string, part: string, spot: Spot): Promise<Coated | null> {
    const mine = (this.#coating = { script });
    for (;;) {
      const answer = await this.#ask({ kind: "coat", script, part, spot }, true);
      if (mine !== this.#coating) return null;
      if (answer !== "later") return answer;
    }
  }

  /** Whether a number of the script takes this side out and leaves the rest. It ends as `coat` does, with no. */
  async canPull(script: string, part: string, fields: readonly Field[], spot: Spot): Promise<boolean> {
    const mine = (this.#coating = { script });
    for (;;) {
      const answer = await this.#ask({ kind: "canPull", script, part, fields, spot }, true);
      if (mine !== this.#coating) return false;
      if (answer !== "later") return answer;
    }
  }

  /**
   * The script where this side is `by` further out. `null` when no number does only that, or when the
   * hand was only `isPassing` there and went on. `isOnWay` takes the last place before one that it cannot have.
   */
  pull(script: string, part: string, fields: readonly Field[], spot: Spot, by: number, isOnWay: boolean, isPassing: boolean): Promise<Pulled | null> {
    return this.#askInHand({ kind: "pull", script, part, fields, spot, by, isOnWay }, isPassing);
  }

  /** How the script can round this edge and no other. `null` when no step of the part has it. */
  rounding(script: string, part: string, edge: EdgePlace): Promise<Rounding | null> {
    return this.#ask({ kind: "rounding", script, part, edge }, true);
  }

  /**
   * How wide, deep and high the part is. `null` when no statement makes it, and "later" when another
   * script or another question came before the answer.
   */
  async extent(script: string, part: string, fields: readonly Field[]): Promise<Extent | "later" | null> {
    const mine = (this.#measuring = { script });
    for (;;) {
      // Each time it waits behind everything that came since.
      const answer = await this.#ask({ kind: "extent", script, part, fields }, true);
      if (answer !== "later" || mine !== this.#measuring) return answer;
    }
  }

  /** The script where this side of the part is that long. `null` as for `pull`. */
  resize(script: string, part: string, fields: readonly Field[], side: Side, length: number, isOnWay: boolean, isPassing: boolean): Promise<Sized | null> {
    return this.#askInHand({ kind: "resize", script, part, fields, side, length, isOnWay }, isPassing);
  }

  /** Whether the step can give an edge this width. The scene stays as it is. */
  width(script: string, part: string, step: number, width: number): Promise<WidthAnswer> {
    return this.#ask({ kind: "width", script, part, step, width }, true);
  }

  /** The other parts that change with the number that is written there. */
  shares(script: string, part: string, from: number, other: string): Promise<string[]> {
    return this.#ask({ kind: "shares", script, part, from, other }, true);
  }

  /** Lets the scripts that come after this use a file. Fails, in words for a person, when the engine does not take it. */
  async give(name: string, bytes: Uint8Array): Promise<void> {
    await this.#ask({ kind: "give", name, bytes }, true);
    this.#files.set(name, bytes);
  }

  /** The files that a project has already, before anything else is asked. The worker gets them when it starts. */
  bring(files: ReadonlyMap<string, Uint8Array>): void {
    this.#files = new Map(files);
  }

  /** What the shape in a file fills. Fails, in words for a person, when the engine cannot read it. */
  measure(name: string, bytes: Uint8Array, unit: string): Promise<Measured> {
    return this.#ask({ kind: "measure", name, bytes, unit }, true);
  }

  /**
   * Where a script has everything at one second, from the scene of the script `shown`, which stays. `null` when another
   * one came before the answer. It fails when only the whole scene can show it.
   */
  instant(script: string, second: number, shown: string): Promise<Instant | null> {
    return this.#askInHand({ kind: "instant", script, second, shown }, true);
  }

  /** The cameras of the scene that the last script made. */
  cameras(): Promise<ScriptCamera[]> {
    return this.#ask({ kind: "cameras" });
  }

  /** The file of the scene, without the parts of the list that are hidden. */
  export(format: Format, hidden: readonly string[] = []): Promise<Uint8Array<ArrayBuffer>> {
    return this.#ask({ kind: "export", format, hidden });
  }

  /** The .3mf of the same parts. `isFlat` lays each one on its best side, beside the others. */
  print(hidden: readonly string[], isFlat: boolean): Promise<ToldFile> {
    return this.#ask({ kind: "print", hidden, isFlat });
  }

  /** The .step of the same parts. */
  step(hidden: readonly string[]): Promise<ToldFile> {
    return this.#ask({ kind: "step", hidden });
  }

  /** Gives up what it is doing. */
  stop(): void {
    if (this.#active) this.#give("stopped");
  }

  /** For good. Who still waits, or asks later, hears nothing, so their work ends there. */
  dispose(): void {
    this.#isOver = true;
    this.#queue = [];
    this.#finish();
    this.#wait(null);
    clearTimeout(this.#nextTry);
    this.#empty();
  }

  /** A hand moves faster than the engine answers, so of the places that it passes only the newest one waits. */
  #askInHand<K extends "pull" | "resize" | "instant">(request: Extract<Request, { kind: K }>, isPassing: boolean): Promise<Replies[K]> {
    const { kind }: Request = request;
    this.#drop((job) => job.isPassing && job.request?.kind === kind);
    return this.#ask(request, true, false, isPassing);
  }

  /** Takes these out of the queue. Who asked hears `null`. */
  #drop(isOld: (job: Job) => boolean): void {
    this.#queue = this.#queue.filter((job) => {
      if (!isOld(job)) return true;
      job.resolve(null as never);
      return false;
    });
  }

  #ask(request: null): Promise<void>;
  #ask<K extends Request["kind"]>(request: Extract<Request, { kind: K }>, isLimited?: boolean, isPiece?: boolean, isPassing?: boolean, isNew?: boolean): Promise<Replies[K]>;
  #ask(request: Request | null, isLimited = false, isPiece = false, isPassing = false, isNew = false): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.#isOver) return;
      this.#queue.push({ request, isLimited, isNew, isPiece, isPassing, resolve: resolve as Job["resolve"], reject });
      this.#next();
    });
  }

  #next(): void {
    while (!this.#active && this.#queue.length) {
      const [job] = this.#queue;
      const known = this.#knows(job);
      if (known !== null) {
        this.#queue.shift();
        job.resolve(known as never);
        continue;
      }
      this.#load();
      if (!this.#isLoaded) return;
      this.#isRestoring = this.#needsScene(job);
      if (this.#isRestoring) this.#active = { request: { kind: "run", script: this.#good! }, isLimited: false, isNew: false, isPiece: false, isPassing: false, resolve: () => {}, reject: () => {} };
      else this.#active = this.#queue.shift()!;
      this.#worker!.postMessage({ id: ++this.#id, request: this.#active.request! });
      if (this.#hasLimit) this.#startLimit();
      this.#wait("calculating");
    }
    if (!this.#active && !this.#readers.length) this.#wait(null);
  }

  /** The answer that needs no worker, or `null`. */
  #knows(job: Job): RunResult | true | null {
    if (!job.request) return true;
    if (!isRun(job) || !job.isLimited || !this.#refused) return null;
    const { script, isPiece, trouble } = this.#refused;
    return hasAll(job.request.script, script, isPiece && job.isPiece) ? noScene(why(trouble, script), trouble) : null;
  }

  /** A new script is quick after the scene that it changes. One without a limit has the time to go alone. */
  #needsScene(job: Job): boolean {
    if (this.#good === null || (this.#hasScene && (isRun(job) || !this.#isAtStart))) return false;
    return isRun(job) ? job.isLimited && !this.#isGoodSkipped && job.request.script !== this.#good : true;
  }

  get #hasLimit(): boolean {
    return this.#active !== null && this.#active.isLimited && !(isRun(this.#active) && this.#active.request.script === this.#good);
  }

  /** The active script is the newest one again. */
  #keep(): void {
    this.#isReplaced = false;
    if (this.#hasLimit) return;
    clearTimeout(this.#limit);
    this.#limit = 0;
  }

  #startLimit(): void {
    if (this.#isFetching) return;
    this.#limit ||= window.setTimeout(() => this.#give("slow"), TIME_LIMIT_MS);
  }

  /** A request starts again after its download, so its limit does too. */
  #fetches(isFetching: boolean): void {
    clearTimeout(this.#limit);
    this.#limit = 0;
    this.#isFetching = isFetching;
    if (this.#hasLimit || this.#isReplaced) this.#startLimit();
  }

  #load(): void {
    if (!this.#isLoaded) this.#wait("loading");
    if (!this.#nextTry) this.#worker ??= this.#start();
  }

  #start(): Worker {
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    void sendModule(worker, engineModule);
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if ("lost" in data) return this.#forget(data);
      if ("isLoaded" in data) return data.isLoaded ? this.#arrived(data.reference) : this.#missing();
      if (data.id !== this.#id || !this.#active) return;
      if ("isFetching" in data) {
        this.#fetches(data.isFetching);
        if (data.needsPerson) void sendModule(worker, personModule);
      } else this.#answered(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (worker !== this.#worker) return;
      if (!this.#isLoaded) return this.#lost(event.message);
      // A scene that breaks the engine is not one to come back to.
      if (this.#isRestoring) this.#good = null;
      const kind = this.#active?.request?.kind;
      // The error of a worker can come without words.
      const [file, script] = event.message?.includes(NO_MEMORY)
        ? ["this file needs more memory than the page has. Try one with fewer triangles.", "This script needs more memory than the page has. Try fewer divisions, or fewer parts."]
        : ["the engine stopped on this file. Try a simpler one.", "The engine stopped on this script. Try a simpler shape."];
      this.#replace(noScene(kind === "give" || kind === "measure" ? file : script));
    };
    for (const [name, bytes] of this.#files) worker.postMessage({ gift: { name, bytes } });
    return worker;
  }

  /** The next worker would break on it too, so nobody gets it again. */
  #forget({ lost, why, isBroken }: Extract<Reply, { lost: string }>): void {
    this.#files.delete(lost);
    this.#loses(lost, why);
    if (!isBroken) return;
    this.#empty();
    const [isAsked, isReplaced] = [!this.#isRestoring, this.#isReplaced];
    const job = this.#finish();
    if (job && isReplaced) job.resolve(null as never);
    else if (job && isAsked) this.#queue.unshift(job);
    this.#next();
  }

  #arrived(reference: string): void {
    this.#isLoaded = true;
    this.#losses.clear();
    this.#reference = reference;
    for (const { resolve } of this.#readers.splice(0)) resolve(reference);
    this.#arrives();
    this.#next();
  }

  /** A worker that did not get its own code stays without it, so each try has a new one. The message says which file it was, in the browsers that tell. */
  #lost(message: string): void {
    this.#empty();
    const losses = this.#losses.get(message) ?? 0;
    this.#losses.set(message, losses + 1);
    const wait = WAITS_MS[losses];
    if (wait) {
      this.#nextTry = window.setTimeout(() => {
        this.#nextTry = 0;
        this.#load();
      }, wait);
    } else this.#missing();
  }

  /** Everyone who waits would only wait for the same download. */
  #missing(): void {
    this.#empty();
    this.#losses.clear();
    const missing = noScene(WHY.missing, "missing");
    for (const { reject } of this.#readers.splice(0)) reject(new EngineError(missing.message));
    for (const job of this.#queue.splice(0)) fail(job, missing);
    this.#next();
  }

  #answered(data: Exclude<Extract<Reply, { id: number }>, { isFetching: boolean }>): void {
    if (isRun(this.#active)) {
      // The worker keeps the lines that it finished, so what was slow may be quick now.
      this.#refused = null;
      const result = "value" in data ? (data.value as RunResult) : null;
      const isGood = result?.ok ?? false;
      this.#hasScene ||= isGood;
      if (isGood) this.#isAtStart = this.#good !== null && this.#active.isPiece && result!.ok && !result!.parts.length;
      if (isGood && !this.#isAtStart) {
        this.#good = this.#active.request.script;
        this.#endless.delete(this.#good);
        this.#isGoodSkipped = false;
      } else if (this.#isRestoring) this.#good = null;
    }
    const job = this.#finish();
    if ("error" in data) job?.reject(new Error(data.error));
    else job?.resolve(data.value as never);
    this.#next();
  }

  #finish(): Job | null {
    // Stopped in the middle of a download. One that hangs must not hold the next script.
    if (this.#isFetching) giveUpPerson();
    clearTimeout(this.#limit);
    this.#limit = 0;
    this.#isRestoring = this.#isReplaced = this.#isFetching = false;
    const job = this.#active;
    this.#active = null;
    return job;
  }

  /** Ends the active job, which takes too long. */
  #give(trouble: "slow" | "stopped"): void {
    const result = noScene(why(trouble, isRun(this.#active) ? this.#active.request.script : ""), trouble);
    if (!this.#isRestoring) {
      if (isRun(this.#active)) this.#refused = { script: this.#active.request.script, isPiece: this.#active.isPiece, trouble };
      return this.#replace(result);
    }
    // Who waited for the scene of before has not started, so nothing is wrong with it.
    this.#isGoodSkipped = true;
    const at = this.#queue.findIndex(({ request }) => request);
    if (at >= 0) fail(this.#queue.splice(at, 1)[0], noScene(NOT_STARTED, trouble));
    this.#replace(result);
  }

  /** Throws the worker away, reports the job that it was on, and goes on with a new one. */
  #replace(result: ScriptError): void {
    this.#empty();
    const request = this.#active?.request;
    if (request?.kind === "run") this.#endless.add(request.script);
    // The last one had its scene, so the wait was for the others.
    else if (request && "before" in request) for (const script of request.before.slice(0, -1)) this.#endless.add(script);
    const isReplaced = this.#isReplaced;
    const job = this.#finish();
    if (isReplaced) job?.resolve(null as never);
    else if (job) fail(job, result);
    this.#next();
  }

  #empty(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#isLoaded = this.#hasScene = this.#isAtStart = false;
  }

  /** The words of before stay until the new ones, so that they do not blink. */
  #wait(work: Work | null): void {
    if (work === "loading" && this.#work === "loading") return;
    this.#work = work;
    clearTimeout(this.#notice);
    if (work) this.#notice = window.setTimeout(() => this.#say(work), NOTICE_MS);
    else this.#say(null);
  }

  #say(work: Work | null): void {
    if (work === this.#said) return;
    this.#said = work;
    this.#waits(work);
  }
}

const noScene = (message: string, trouble?: Trouble): ScriptError => ({ ok: false, line: null, message, trouble });

function fail(job: Job, result: ScriptError): void {
  if (isRun(job)) job.resolve(result as never);
  else job.reject(new EngineError(result.message));
}

/** Whether a script does all that another one did: the same lines, and more after them. While it arrives, it can also grow in its middle. */
function hasAll(script: string, other: string, isPiece: boolean): boolean {
  const [lines, others] = [script, other].map((text) => text.trim().split("\n"));
  if (others.length > lines.length) return false;
  const same = others.findIndex((line, i) => line !== lines[i]);
  if (same < 0) return true;
  const after = others.length - same;
  return isPiece && others.slice(same).every((line, i) => line === lines[lines.length - after + i]);
}
