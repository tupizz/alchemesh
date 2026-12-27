/** Where the parts of a scene are at each second, for a script with `animate(...)`. */
import type { AlchemeshMotion } from "../../../../lib/motion";
import { openMotion } from "../../../../lib/motion.mjs";
import type { Placed } from "./joints.ts";
import type { Moving } from "./types.ts";

export class Movement {
  #motion: AlchemeshMotion;
  #moving: Moving;

  constructor(moving: Moving) {
    this.#motion = openMotion(moving.data, moving.nodes);
    this.#moving = moving;
  }

  get seconds(): number {
    return this.#motion.seconds;
  }

  /** Everything that moves. The next call writes in the same matrices. */
  at(second: number): Placed[] {
    this.#motion.at(second);
    const { matrices } = this.#motion;
    return this.#moving.places.map((place, i) => ({ ...place, matrix: matrices.subarray(16 * i, 16 * (i + 1)) }));
  }
}
