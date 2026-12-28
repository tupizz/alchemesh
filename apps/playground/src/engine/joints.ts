/** Moves the joints of the scene on the screen while a person drags, without a run of the script. */
import type { AlchemeshRig, AlchemeshRigModule } from "../../../../lib/rig";
import { persist } from "../arrival.ts";
import type { Target } from "../viewer/targets.ts";
import type { Place, Rig, Vec3 } from "./types.ts";

/** Where a copy of a part goes, as a column-major matrix. */
export interface Placed extends Place {
  matrix: ArrayLike<number>;
}

let module: AlchemeshRigModule | null = null;

export class Joints {
  /** The points that joints follow, and that a person can move. */
  readonly targets: readonly Target[];
  #rig: AlchemeshRig;
  #places: Place[];

  private constructor(rig: AlchemeshRig, { data, places }: Rig) {
    this.targets = [...data.aims, ...data.limbs].filter(({ locked }) => !locked).map(({ joint, target }) => ({ name: joint, at: target }));
    this.#rig = rig;
    this.#places = places;
  }

  /** The code that moves joints. A page that never has one does not ask for it. */
  static async load(): Promise<void> {
    module ??= await persist(async () => (await import("../../../../lib/rig.mjs")).loadRig());
  }

  /** `null` until `load` is done. */
  static open(rig: Rig): Joints | null {
    return module && new Joints(module.open(rig.data), rig);
  }

  /** Every part that a joint moves, with these targets in the place of the ones in the script. `null` when a joint cannot get there. */
  pose(targets: ReadonlyMap<string, Vec3>): Placed[] | null {
    if (!this.#rig.pose(Object.fromEntries(targets)).ok) return null;
    const { matrices } = this.#rig;
    return this.#places.map((place, i) => ({ ...place, matrix: matrices.subarray(16 * i, 16 * (i + 1)) }));
  }

  free(): void {
    this.#rig.free();
  }
}
