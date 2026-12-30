/** The lines of the parts with many triangles, which take seconds and are made beside the page. */
import type { Solid } from "./lines.ts";

export interface Question {
  id: string;
  solid: Solid;
}
export interface Lined {
  id: string;
  lines: Float32Array<ArrayBuffer>;
}

/** One part at a time. Nobody waits for it: until its lines are there, a part stays solid. */
export class LineWork {
  readonly #start: () => Worker;
  readonly #came: (lined: Lined) => void;
  #worker: Worker | null = null;
  #queue: Question[] = [];
  /** Also the ones that did not come, so that nobody asks for them again. */
  #asked = new Set<string>();

  constructor(start: () => Worker, came: (lined: Lined) => void) {
    this.#start = start;
    this.#came = came;
  }

  want(id: string, { positions, indices }: Solid): void {
    if (this.#asked.has(id)) return;
    this.#asked.add(id);
    this.#queue.push({ id, solid: { positions, indices } });
    this.#next();
  }

  /** Gives up everything else: the scene has only these shapes now, or nobody looks at lines. */
  keep(ids: ReadonlySet<string>): void {
    const [current] = this.#queue;
    this.#asked = new Set([...this.#asked].filter((id) => ids.has(id)));
    this.#queue = this.#queue.filter(({ id }) => ids.has(id));
    if (current && this.#queue[0] !== current) this.#end();
    this.#next();
  }

  /** The first question of the queue is the one that the worker has. */
  #next(): void {
    const [question] = this.#queue;
    if (!question || this.#worker) return;
    const worker = (this.#worker = this.#start());
    const isOver = (lined: Lined | null) => {
      if (worker !== this.#worker) return;
      this.#queue.shift();
      // It took a lot of memory, and this gives it back.
      this.#end();
      if (lined) this.#came(lined);
      this.#next();
    };
    worker.onmessage = ({ data }: MessageEvent<Lined>) => isOver(data);
    worker.onerror = (event) => {
      event.preventDefault();
      isOver(null);
    };
    worker.postMessage(question);
  }

  #end(): void {
    this.#worker?.terminate();
    this.#worker = null;
  }
}
