/** What one answer did to the script, and which one stays when it does not reach its end. */
import { FIRST_SCRIPT } from "../demo/scenes.ts";
import { statements } from "../language/statements.ts";

/** The last whole script of the answer that ran, the finished lines of a first one, or what was there before. */
export type Stays = "version" | "lines" | "before";

export class Built {
  /** Someone else wrote in the meantime. Going back would take that away too. */
  isShared = false;
  /** The kind of change that arrived last: a whole script, or a piece of one. `null` until there is one. */
  #kind: "script" | "edit" | null = null;
  readonly #before: string;
  #version: string | null = null;
  #lines: string | null = null;
  #failed: string | null = null;

  constructor(before: string) {
    this.#before = before;
  }

  begins(kind: "script" | "edit"): void {
    this.#kind = kind;
  }

  ran(script: string): void {
    this.#version = script;
  }

  /** It has an error. One that takes too long, or waits for a file, does not count. */
  failed(script: string): void {
    this.#failed = script;
  }

  /** The text broke off, and these lines of it are whole. */
  leaves(lines: string): void {
    this.#lines = lines;
  }

  /**
   * The finished lines of a script that broke off are worth more than the start lamp, and less than
   * a scene that someone made. Who stopped it has seen them, and keeps them in any case.
   */
  keepsLines(isStopped: boolean): boolean {
    if (this.#kind !== "script" || this.isShared) return false;
    return isStopped || (this.#version === null && isStart(this.#before));
  }

  /** What goes back in the place of a script that does not run. `null` when `script` stays. */
  insteadOf(script: string): string | null {
    if (this.isShared || script !== this.#failed) return null;
    const best = this.#version ?? this.#before;
    return best === script ? null : best;
  }

  /** What the script on the page is. `null` when the answer changed nothing, or nobody can say. */
  stays(script: string): Stays | null {
    if (this.#kind === null || this.isShared) return null;
    if (script === this.#before) return "before";
    if (script === this.#version) return "version";
    return script === this.#lines ? "lines" : null;
  }
}

const names = (script: string) => statements(script).map(({ name }) => name).join();
/** Also after someone played with its numbers. */
const isStart = (script: string) => ["", names(FIRST_SCRIPT)].includes(names(script));
