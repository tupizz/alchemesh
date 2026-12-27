/**
 * alchemesh/rig — Moves the joints of a scene while a person drags, without a run of the script.
 *
 * It loads a small WebAssembly module of its own, so a page asks for it at the first drag.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function instantiate(given) {
  const source = (await given) ?? new URL("../wasm/alchemesh-rig.wasm", import.meta.url);
  if (source instanceof WebAssembly.Module) return WebAssembly.instantiate(source);
  const { instance } = await WebAssembly.instantiate(await bytesOf(source));
  return instance;
}

async function bytesOf(source) {
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) return source;
  if (String(source).startsWith("file:")) {
    // Bundlers for browsers do not follow a name that they cannot read.
    const files = "node:" + "fs/promises";
    const { readFile } = await import(files);
    return readFile(new URL(source));
  }
  const response = source instanceof Response ? source : await fetch(source);
  if (!response.ok) throw new Error(`Failed to fetch the rig module (${response.status} ${response.statusText})`);
  return response.arrayBuffer();
}

/** Load the module. `source` is a module, bytes, a response or a URL, and `wasm/alchemesh-rig.wasm` without it. */
export async function loadRig(source) {
  const { exports } = await instantiate(source);
  return { open: (rig) => new AlchemeshRig(exports, rig) };
}

/** The rig of one run, in the last pose that its joints could have. */
class AlchemeshRig {
  #exports;
  #id;
  #places;
  #targets;
  #matrices;

  constructor(exports, rig) {
    const question = encoder.encode(JSON.stringify(rig));
    const start = exports.rig_question(question.length);
    new Uint8Array(exports.memory.buffer, start, question.length).set(question);
    this.#exports = exports;
    this.#id = exports.rig_open();
    if (this.#id === 0) throw new Error(this.#answer());
    // The order in which the module counts the targets.
    this.#places = new Map([...rig.aims, ...(rig.limbs ?? [])].map(({ joint }, index) => [joint, index]));
    /** The names of the parts and copies that move, in the order of `matrices`. */
    this.nodes = rig.nodes.map(({ name }) => name);
  }

  /** From the mesh of each node to the scene, column by column. The next pose changes it in place. */
  get matrices() {
    this.#look();
    return this.#matrices;
  }

  /**
   * Turn joints to other points. The ones that `targets` does not name go where the script says.
   * A pose that cannot be moves nothing, and says why.
   */
  pose(targets) {
    this.#look();
    this.#targets.fill(NaN);
    for (const [joint, target] of Object.entries(targets)) {
      const place = this.#places.get(joint);
      if (place === undefined) throw new Error(`the script gives '${joint}' no target`);
      if (target.length !== 3 || !target.every(Number.isFinite)) throw new TypeError(`the target of '${joint}' is three numbers`);
      this.#targets.set(target, 3 * place);
    }
    const ok = this.#exports.rig_pose(this.#id) === 1;
    return { ok, diagnostics: ok ? [] : JSON.parse(this.#answer()) };
  }

  free() {
    this.#exports.rig_close(this.#id);
    this.#id = 0;
  }

  /** The memory gets another buffer when it grows, and the old views are then empty. */
  #look() {
    if (this.#id === 0) throw new Error("the rig has been freed");
    const { buffer } = this.#exports.memory;
    if (this.#matrices?.buffer === buffer) return;
    this.#targets = new Float64Array(buffer, this.#exports.rig_targets(this.#id), 3 * this.#places.size);
    this.#matrices = new Float32Array(buffer, this.#exports.rig_matrices(this.#id), 16 * this.nodes.length);
  }

  #answer() {
    const { memory, rig_answer, rig_answer_len } = this.#exports;
    return decoder.decode(new Uint8Array(memory.buffer, rig_answer(), rig_answer_len()));
  }
}
