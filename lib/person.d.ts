import type { AlchemeshSession } from "./index.js";

type Source = ArrayBuffer | ArrayBufferView | Response | URL | string;

export interface AlchemeshPeople {
  /**
   * Does `work`, which runs a script in `session`, and gives the engine every person that it asks for:
   * `people.during(session, () => session.run(script))`. `work` starts again after each one.
   */
  during<T>(session: AlchemeshSession, work: () => T): T;
  /** The bytes to attach under a name that `personIn` found. */
  make(name: string): Uint8Array<ArrayBuffer>;
}

/** Load the module and the body. Without `module` and `body` they are the files of this package. */
export function loadPeople(options?: {
  module?: WebAssembly.Module | Source | Promise<WebAssembly.Module | Source>;
  body?: Source | Promise<Source>;
}): Promise<AlchemeshPeople>;

/** The name of the file that an error of the engine asks for, when it is a person. */
export function personIn(error: unknown): string | null;
