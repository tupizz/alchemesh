import type { Format, Picture, Replies, Reply, Request, RunResult, Trouble, View } from "./types.ts";

/** A change that needs longer than this is stopped. A scene that was already made has no limit. */
const TIME_LIMIT_MS = 20_000;
/** What takes less than this needs no words. */
const NOTICE_MS = 1000;

const WHY: Record<Trouble, string> = {
  slow: `This script ran for more than ${TIME_LIMIT_MS / 1000} seconds and was stopped.`,
  stopped: "This script takes long. The person stopped it.",
  missing: "The engine could not be downloaded.",
};

/** What the person waits for. */
export type Work = "loading" | "calculating";

interface Job {
  /** `null` only waits for its turn. */
  request: Request | null;
  isLimited: boolean;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

/**
 * The engine, in a worker. Requests run one at a time, in order. A run that has not started is
 * dropped when a newer one arrives, because only the newest script matters.
 *
 * A worker that takes too long, or breaks, is replaced by an empty one. The next request then gets
 * the last good scene back first, without a limit, so the limit is only for what is new.
 */
export class Engine {
  #worker: Worker | null = null;
  /** The worker has the engine. */
  #isLoaded = false;
  /** The worker has a scene. */
  #hasScene = false;
  /** The script of the last scene that worked. */
  #good: string | null = null;
  #isRestoring = false;
  /** The last script that took too long. A model's script runs while it arrives and again when it is whole, and one no is enough. */
  #refused: { script: string; result: RunResult } | null = null;
  #queue: Job[] = [];
  #active: Job | null = null;
  #limit = 0;
  #notice = 0;
  #work: Work | null = null;
  #id = 0;
  readonly #waits: (work: Work | null) => void;

  /** `waits` hears what takes long enough for a person to ask themselves what happens. */
  constructor(waits: (work: Work | null) => void) {
    this.#waits = waits;
  }

  /** `null` means that a newer run took its place. A script that is new to this page has a limit of time. */
  run(script: string, isNew: boolean): Promise<RunResult | null> {
    if (!isNew) this.#refused = null;
    this.#queue = this.#queue.filter((job) => {
      if (job.request?.kind !== "run") return true;
      job.resolve(null as never);
      return false;
    });
    return this.#ask({ kind: "run", script }, isNew);
  }

  /** Resolves when everything that was asked for until now has its answer. */
  turn(): Promise<void> {
    return this.#ask(null);
  }

  reference(): Promise<string> {
    return this.#ask({ kind: "reference" });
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
    if (this.#active) this.#replace(WHY.stopped, "stopped");
  }

  dispose(): void {
    this.#queue = [];
    this.#finish();
    this.#worker?.terminate();
  }

  #ask(request: null): Promise<void>;
  #ask<K extends Request["kind"]>(request: Extract<Request, { kind: K }>, isLimited?: boolean): Promise<Replies[K]>;
  #ask(request: Request | null, isLimited = false): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.#queue.push({ request, isLimited, resolve: resolve as Job["resolve"], reject });
      this.#next();
    });
  }

  #next(): void {
    if (this.#active) return;
    const job = this.#queue.shift();
    if (!job) return this.#say(null);
    const known = this.#knows(job);
    if (known !== null) {
      job.resolve(known as never);
      return this.#next();
    }
    this.#active = job;
    this.#worker ??= this.#start();
    if (this.#isLoaded) this.#send();
    else this.#sayLater("loading");
  }

  /** The answer that needs no worker, or `null`. */
  #knows({ request, isLimited }: Job): RunResult | true | null {
    if (!request) return true;
    if (request.kind !== "run" || !isLimited || request.script.trim() !== this.#refused?.script.trim()) return null;
    return this.#refused.result;
  }

  /** Gives the worker the active request, or first the scene that the request needs. */
  #send(): void {
    const { request, isLimited } = this.#active!;
    const isBehind = !this.#hasScene && this.#good !== null && request!.kind !== "reference";
    this.#isRestoring = isBehind && !(request!.kind === "run" && request!.script === this.#good);
    this.#worker!.postMessage({ id: ++this.#id, request: this.#isRestoring ? { kind: "run", script: this.#good! } : request! });
    if (isLimited && this.#hasScene) this.#limit = window.setTimeout(() => this.#replace(WHY.slow, "slow"), TIME_LIMIT_MS);
    this.#sayLater("calculating");
  }

  #start(): Worker {
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if ("isLoaded" in data) return this.#arrived(data.isLoaded);
      if (data.id !== this.#id || !this.#active) return;
      const { request } = this.#active;
      if (this.#isRestoring || request?.kind === "run") {
        const isGood = "value" in data && (data.value as RunResult).ok;
        this.#hasScene ||= isGood;
        if (this.#isRestoring) {
          if (!isGood) this.#good = null;
          return this.#send();
        }
        if (isGood) this.#good = (request as Extract<Request, { kind: "run" }>).script;
      }
      const job = this.#finish();
      if ("error" in data) job?.reject(new Error(data.error));
      else job?.resolve(data.value as never);
      this.#next();
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (!this.#isLoaded) return this.#arrived(false);
      // A scene that breaks the engine is not one to come back to.
      if (this.#isRestoring) this.#good = null;
      this.#replace("The engine stopped on this script. Try a simpler shape.");
    };
    return worker;
  }

  #arrived(isLoaded: boolean): void {
    this.#isLoaded = isLoaded;
    if (isLoaded) {
      if (this.#active) this.#send();
      return;
    }
    // Everyone who waits would only wait for the same download.
    const waiting = this.#queue;
    this.#queue = [];
    this.#replace(WHY.missing, "missing");
    for (const job of waiting) fail(job, WHY.missing, "missing");
  }

  #finish(): Job | null {
    clearTimeout(this.#limit);
    clearTimeout(this.#notice);
    this.#isRestoring = false;
    const job = this.#active;
    this.#active = null;
    return job;
  }

  /** Throws the worker away, reports the job it was on, and goes on with a new one. */
  #replace(message: string, trouble?: Trouble): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#isLoaded = false;
    this.#hasScene = false;
    const job = this.#finish();
    if (job) {
      if (job.request?.kind === "run" && trouble !== "missing") this.#refused = { script: job.request.script, result: { ok: false, line: null, message, trouble } };
      fail(job, message, trouble);
    }
    this.#next();
  }

  /** The words of before stay until then, so that they do not blink. */
  #sayLater(work: Work): void {
    clearTimeout(this.#notice);
    this.#notice = window.setTimeout(() => this.#say(work), NOTICE_MS);
  }

  #say(work: Work | null): void {
    if (work === this.#work) return;
    this.#work = work;
    this.#waits(work);
  }
}

function fail(job: Job, message: string, trouble?: Trouble): void {
  if (job.request?.kind === "run") job.resolve({ ok: false, line: null, message, trouble } satisfies RunResult as never);
  else job.reject(new Error(message));
}
