/** The engine in the hands of the reader: it makes a machine again when a number changes, and a file of it. */
import { Engine } from "../engine/engine.ts";
import type { Format } from "../engine/types.ts";
import { type Model, readGlb } from "./glb.ts";

/** What moves in a script of ours starts at 0. */
const MOTION = /^(\w+) = animate\(.*\)$/gm;
/** After the last change of a number, how long until the engine makes the motion too. In milliseconds. */
const REST = 450;

export class Hands {
  #engine = new Engine(() => {});
  #rest = new Map<string, ReturnType<typeof setTimeout>>();
  /** The newest script of each machine. */
  #newest = new Map<string, string>();
  /** The engine has one scene, so a file is made before the next script runs. */
  #turn: Promise<unknown> = Promise.resolve();

  /** Makes a machine with other numbers, and gives it as often as it gets better. Says what is wrong, if anything is. */
  async make(id: string, script: string, isStill: boolean, put: (model: Model) => void): Promise<string | null> {
    clearTimeout(this.#rest.get(id));
    // Every moment of a motion takes the engine a while. Under the hand the machine stands at its start, and it goes on when the number rests.
    const start = script.replace(MOTION, "$1 = 0");
    if (start !== script && !isStill) this.#rest.set(id, setTimeout(() => void this.#make(id, script, put), REST));
    return this.#make(id, start, put);
  }

  async #make(id: string, script: string, put: (model: Model) => void): Promise<string | null> {
    this.#newest.set(id, script);
    try {
      return await this.#alone(async () => {
        if (this.#newest.get(id) === script) put(readGlb((await this.#file(script, "glb")).buffer));
        return null;
      });
    } catch (reason) {
      return String(reason);
    }
  }

  save(script: string, format: Format): Promise<Uint8Array<ArrayBuffer>> {
    return this.#alone(() => this.#file(script, format));
  }

  async #file(script: string, format: Format): Promise<Uint8Array<ArrayBuffer>> {
    const made = await this.#engine.run(script, { isNew: true });
    if (!made?.ok) throw new Error(made?.message ?? "The engine stopped.");
    return this.#engine.export(format);
  }

  #alone<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.#turn.then(work);
    this.#turn = mine.catch(() => {});
    return mine;
  }

  close(): void {
    for (const rest of this.#rest.values()) clearTimeout(rest);
    this.#engine.dispose();
  }
}
