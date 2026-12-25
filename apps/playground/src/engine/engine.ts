import type { Format, Picture, Replies, Reply, Request, RunResult, View } from "./types.ts";

/** A script that needs longer than this is stopped. */
const TIME_LIMIT_MS = 20_000;

interface Job {
  /** `null` only waits for its turn. */
  request: Request | null;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

/**
 * The engine, in a worker. Requests run one at a time, in order. A run that has not started is
 * dropped when a newer one arrives, because only the newest script matters.
 */
export class Engine {
  #worker: Worker | null = null;
  #queue: Job[] = [];
  #active: Job | null = null;
  #timer = 0;
  #id = 0;

  /** `null` means that a newer run took its place. */
  run(script: string): Promise<RunResult | null> {
    this.#queue = this.#queue.filter((job) => {
      if (job.request?.kind !== "run") return true;
      job.resolve(null as never);
      return false;
    });
    return this.#ask({ kind: "run", script });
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
    return this.#ask({ kind: "look", view, part, size });
  }

  check(part = ""): Promise<string> {
    return this.#ask({ kind: "check", part });
  }

  export(format: Format): Promise<Uint8Array<ArrayBuffer>> {
    return this.#ask({ kind: "export", format });
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#worker?.terminate();
    this.#queue = [];
    this.#active = null;
  }

  #ask(request: null): Promise<void>;
  #ask<K extends Request["kind"]>(request: Extract<Request, { kind: K }>): Promise<Replies[K]>;
  #ask(request: Request | null): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.#queue.push({ request, resolve: resolve as Job["resolve"], reject });
      this.#next();
    });
  }

  #next(): void {
    if (this.#active || !this.#queue.length) return;
    const job = (this.#active = this.#queue.shift()!);
    if (!job.request) {
      this.#finish()!.resolve(undefined as never);
      return this.#next();
    }
    this.#worker ??= this.#start();
    this.#worker.postMessage({ id: ++this.#id, request: job.request });
    this.#timer = window.setTimeout(
      () => this.#replace(`This script ran for more than ${TIME_LIMIT_MS / 1000} seconds and was stopped.`),
      TIME_LIMIT_MS,
    );
  }

  #start(): Worker {
    const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.id !== this.#id) return;
      const job = this.#finish();
      if ("error" in data) job?.reject(new Error(data.error));
      else job?.resolve(data.value as never);
      this.#next();
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.#replace("The engine stopped on this script. Try a simpler shape.");
    };
    return worker;
  }

  #finish(): Job | null {
    clearTimeout(this.#timer);
    const job = this.#active;
    this.#active = null;
    return job;
  }

  /** Throws the worker away, reports the job it was on, and goes on with a new one. */
  #replace(message: string): void {
    this.#worker?.terminate();
    this.#worker = null;
    const job = this.#finish();
    if (job?.request?.kind === "run") job.resolve({ ok: false, line: null, message } satisfies RunResult as never);
    else job?.reject(new Error(message));
    this.#next();
  }
}
