import { WAITS_MS } from "../arrival.ts";
import type { Format, Picture, Replies, Reply, Request, RunResult, ScriptError, Trouble, View } from "./types.ts";

/** A change that needs longer than this is stopped. A scene that was already made has no limit. */
const TIME_LIMIT_MS = 20_000;
/** What takes less than this needs no words. */
const NOTICE_MS = 1000;

const WHY: Record<Trouble, string> = {
  slow: `This script ran for more than ${TIME_LIMIT_MS / 1000} seconds and was stopped.`,
  stopped: "This script takes long. The person stopped it.",
  missing: "The engine could not be downloaded.",
};
const NOT_STARTED = "This did not start: the scene of before was on its way back, and the person stopped that. Try again.";

/** What the person waits for. */
export type Work = "loading" | "calculating";

/** The engine gave no answer, for a reason that is not in the script. The message is for the person. */
export class EngineError extends Error {}

interface Job {
  /** `null` only waits for its turn. */
  request: Request | null;
  isLimited: boolean;
  /** The script still arrives, and more lines come. */
  isPiece: boolean;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

type RunJob = Job & { request: Extract<Request, { kind: "run" }> };
const isRun = (job: Job | null): job is RunJob => job?.request?.kind === "run";

/**
 * The engine, in a worker. Requests run one at a time, in order. Only the newest script matters: a
 * run that has not started is dropped when a newer one arrives, and one that has gets the limit.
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
  /** The script of the last scene that worked. */
  #good: string | null = null;
  /** The person did not want to wait for that scene, so a new script goes first. */
  #isGoodSkipped = false;
  /** The last script that took too long. A model's script runs while it arrives and again when it is whole, and one no is enough. */
  #refused: { script: string; isPiece: boolean; trouble: "slow" | "stopped" } | null = null;
  #reference: string | null = null;
  #readers: { resolve: (reference: string) => void; reject: (error: Error) => void }[] = [];
  #queue: Job[] = [];
  #active: Job | null = null;
  /** The last good scene is on its way back, and nobody asked for it. */
  #isRestoring = false;
  /** A newer script waits for the end of the active one. */
  #isReplaced = false;
  #limit = 0;
  #notice = 0;
  /** What the person waits for, and what they read. The words come later. */
  #work: Work | null = null;
  #said: Work | null = null;
  #id = 0;
  readonly #waits: (work: Work | null) => void;
  readonly #arrives: () => void;

  /** `waits` hears what takes long enough for a person to ask themselves what happens, and `arrives` when there is an engine. */
  constructor(waits: (work: Work | null) => void, arrives = () => {}) {
    this.#waits = waits;
    this.#arrives = arrives;
  }

  /**
   * `null` means that a newer run took its place. A script that is new to this page has a limit of
   * time, and `isPiece` says that more of it comes.
   */
  run(script: string, { isNew, isPiece = false }: { isNew: boolean; isPiece?: boolean }): Promise<RunResult | null> {
    if (!isNew) this.#refused = null;
    this.#queue = this.#queue.filter((job) => {
      if (!isRun(job)) return true;
      job.resolve(null as never);
      return false;
    });
    if (isRun(this.#active) && !this.#isRestoring) {
      const { script: before } = this.#active.request;
      // It goes on when the new script starts from it: from the last good scene, or, without a limit, from a part of itself.
      const isStart = isNew ? before === this.#good : hasAll(script, before, false);
      if (script === before) this.#keep();
      else if (!isStart) {
        this.#isReplaced = true;
        this.#startLimit();
      }
    }
    return this.#ask({ kind: "run", script }, isNew, isPiece);
  }

  /** Whether a script still has a line that is in its limit of time now, or that was refused. */
  isOnTrial(script: string): boolean {
    const tried = [this.#active, ...this.#queue].flatMap((job) => (isRun(job) && job.isLimited ? job.request.script : []));
    if (this.#refused) tried.push(this.#refused.script);
    const [lines, known] = [script, this.#good ?? ""].map((text) => new Set(text.split("\n")));
    return tried.some((text) => text.split("\n").some((line) => line.trim() && lines.has(line) && !known.has(line)));
  }

  /** Resolves when everything that was asked for until now has its answer. */
  turn(): Promise<void> {
    return this.#ask(null);
  }

  /** It comes with the engine, so it waits for no scene. */
  reference(): Promise<string> {
    if (this.#reference !== null) return Promise.resolve(this.#reference);
    return new Promise((resolve, reject) => {
      this.#readers.push({ resolve, reject });
      this.#load();
    });
  }

  /** An empty name stands for the whole scene. */
  look(view: View, part = "", size = 640): Promise<Picture> {
    return this.#ask({ kind: "look", view, part, size }, true);
  }

  check(part = ""): Promise<string> {
    return this.#ask({ kind: "check", part }, true);
  }

  export(format: Format): Promise<Uint8Array<ArrayBuffer>> {
    return this.#ask({ kind: "export", format });
  }

  /** Gives up what it is doing. */
  stop(): void {
    if (this.#active) this.#give("stopped");
  }

  dispose(): void {
    this.#queue = [];
    this.#finish();
    this.#wait(null);
    clearTimeout(this.#nextTry);
    this.#worker?.terminate();
  }

  #ask(request: null): Promise<void>;
  #ask<K extends Request["kind"]>(request: Extract<Request, { kind: K }>, isLimited?: boolean, isPiece?: boolean): Promise<Replies[K]>;
  #ask(request: Request | null, isLimited = false, isPiece = false): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.#queue.push({ request, isLimited, isPiece, resolve: resolve as Job["resolve"], reject });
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
      if (this.#isRestoring) this.#active = { request: { kind: "run", script: this.#good! }, isLimited: false, isPiece: false, resolve: () => {}, reject: () => {} };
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
    // The whole script is the last one that can be the same answer.
    if (!job.isPiece) this.#refused.isPiece = false;
    return hasAll(job.request.script, script, isPiece) ? noScene(WHY[trouble], trouble) : null;
  }

  /** A new script is quick after the scene that it changes. One without a limit has the time to go alone. */
  #needsScene(job: Job): boolean {
    if (this.#hasScene || this.#good === null) return false;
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
    this.#limit ||= window.setTimeout(() => this.#give("slow"), TIME_LIMIT_MS);
  }

  #load(): void {
    if (!this.#isLoaded) this.#wait("loading");
    if (!this.#nextTry) this.#worker ??= this.#start();
  }

  #start(): Worker {
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if ("isLoaded" in data) return data.isLoaded ? this.#arrived(data.reference) : this.#missing();
      if (data.id === this.#id && this.#active) this.#answered(data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (worker !== this.#worker) return;
      if (!this.#isLoaded) return this.#lost(event.message);
      // A scene that breaks the engine is not one to come back to.
      if (this.#isRestoring) this.#good = null;
      this.#replace(noScene("The engine stopped on this script. Try a simpler shape."));
    };
    return worker;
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

  #answered(data: Exclude<Reply, { isLoaded: boolean }>): void {
    if (isRun(this.#active)) {
      const isGood = "value" in data && (data.value as RunResult).ok;
      this.#hasScene ||= isGood;
      if (isGood) {
        this.#good = this.#active.request.script;
        this.#isGoodSkipped = false;
        if (this.#refused && hasAll(this.#good, this.#refused.script, this.#refused.isPiece)) this.#refused = null;
      } else if (this.#isRestoring) this.#good = null;
    }
    const job = this.#finish();
    if ("error" in data) job?.reject(new Error(data.error));
    else job?.resolve(data.value as never);
    this.#next();
  }

  #finish(): Job | null {
    clearTimeout(this.#limit);
    this.#limit = 0;
    this.#isRestoring = this.#isReplaced = false;
    const job = this.#active;
    this.#active = null;
    return job;
  }

  /** Ends the active job, which takes too long. */
  #give(trouble: "slow" | "stopped"): void {
    const result = noScene(WHY[trouble], trouble);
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
    const isReplaced = this.#isReplaced;
    const job = this.#finish();
    if (isReplaced) job?.resolve(null as never);
    else if (job) fail(job, result);
    this.#next();
  }

  #empty(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#isLoaded = this.#hasScene = false;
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

/** Whether a script does all that another one did: the same lines, and more after them. A piece can also grow in its middle. */
function hasAll(script: string, other: string, isPiece: boolean): boolean {
  const [lines, others] = [script, other].map((text) => text.trim().split("\n"));
  if (others.length > lines.length) return false;
  const same = others.findIndex((line, i) => line !== lines[i]);
  if (same < 0) return true;
  const after = others.length - same;
  return isPiece && others.slice(same).every((line, i) => line === lines[lines.length - after + i]);
}
