/**
 * alchemesh/person — The people of `person(...)`.
 *
 * The engine knows the words and not the body. This loads a small WebAssembly module and the data of the
 * body, so a page asks for it with its first person.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** How many people a session keeps the bytes of, about 1 MB each. The engine has its own memory of the results. */
const KEPT = 24;

/** The bytes of a file. `what` says whose they are when it does not arrive. */
export async function bytesOf(source, what = "of the people") {
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  if (String(source).startsWith("file:")) {
    // Bundlers for browsers do not follow a name that they cannot read.
    const files = "node:" + "fs/promises";
    const { readFile } = await import(files);
    return readFile(new URL(source));
  }
  const response = source instanceof Response ? source : await fetch(source);
  if (!response.ok) throw new Error(`Failed to fetch a file ${what} (${response.status} ${response.statusText})`);
  return new Uint8Array(await response.arrayBuffer());
}

async function instantiate(source) {
  if (source instanceof WebAssembly.Module) return WebAssembly.instantiate(source);
  const { instance } = await WebAssembly.instantiate(await bytesOf(source));
  return instance;
}

/** Load the module and the body. Without `module` and `body` they are the files of this package. */
export async function loadPeople({ module, body } = {}) {
  const [{ exports }, pack] = await Promise.all([
    Promise.resolve(module).then((given) => instantiate(given ?? new URL("../wasm/alchemesh-person.wasm", import.meta.url))),
    Promise.resolve(body).then((given) => bytesOf(given ?? new URL("../assets/person/person.bin", import.meta.url))),
  ]);
  return new AlchemeshPeople(exports, pack);
}

/** The name of the file that an error of the engine asks for, when it is a person. */
export function personIn(error) {
  return /attach '(person:[^']*)'/.exec(error?.message ?? error)?.[1] ?? null;
}

class AlchemeshPeople {
  #exports;
  /** What each session has, the oldest first. */
  #given = new WeakMap();

  constructor(exports, pack) {
    this.#exports = exports;
    this.#ask(pack);
    if (exports.person_open() === 0) throw new Error(decoder.decode(this.#answer()));
  }

  /** The bytes to attach under a name that {@link personIn} found. */
  make(name) {
    this.#ask(encoder.encode(name.slice("person:".length)));
    this.#exports.person_make();
    return this.#answer();
  }

  /**
   * Does `work`, which runs a script in `session`, and gives the engine every person that it asks for.
   * `work` starts again after each one, and an error leaves no trace in the scene.
   */
  during(session, work) {
    const given = this.#given.get(session) ?? new Set();
    this.#given.set(session, given);
    for (;;) {
      try {
        const result = work();
        for (const name of [...given].slice(0, -KEPT)) {
          session.removeAsset(name);
          given.delete(name);
        }
        return result;
      } catch (error) {
        const name = personIn(error);
        if (!name || given.has(name)) throw error;
        session.insertAsset(name, this.make(name));
        given.add(name);
      }
    }
  }

  #ask(bytes) {
    const start = this.#exports.person_question(bytes.length);
    new Uint8Array(this.#exports.memory.buffer, start, bytes.length).set(bytes);
  }

  #answer() {
    const { memory, person_answer, person_answer_len } = this.#exports;
    return new Uint8Array(memory.buffer, person_answer(), person_answer_len()).slice();
  }
}
