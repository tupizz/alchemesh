/** Where the parts of a scene are at each second, for a script with `animate(...)` or with people who move. */
import type { AlchemeshPersonData } from "../../../../lib/index";
import type { AlchemeshMotion } from "../../../../lib/motion";
import { openMotion } from "../../../../lib/motion.mjs";
import type { Placed } from "./joints.ts";
import type { CameraPose, Instant, Moving, Place } from "./types.ts";

export class Movement {
  #motion: AlchemeshMotion;
  #moving: Moving;
  /** What a hand makes of one second. */
  #instant: Instant | null = null;
  /** What a hand moved that stands still in this scene, and where that is. */
  #still = new Map<string, Placed>();

  constructor(moving: Moving) {
    this.#motion = openMotion(moving.data, moving.nodes);
    this.#moving = moving;
  }

  get seconds(): number {
    return this.#motion.seconds;
  }

  /** The people whose skin moves too, by their geometry. */
  person(geometry: string): AlchemeshPersonData | undefined {
    return this.#moving.data.people?.find(({ mesh }) => mesh === geometry);
  }

  /** Shows what a hand makes of one second, until another one comes. `null` goes back to the scene. */
  hold(instant: Instant | null): void {
    this.#instant = instant;
    for (const still of instant?.still ?? []) this.#still.set(`${still.part} ${still.copy}`, still);
  }

  /** The camera as the hand has it at this second. `null` when it is the one of the scene. */
  camera(name: string, second: number): CameraPose | null {
    return (this.#instant?.second === second && this.#instant.cameras.find((camera) => camera.name === name)) || null;
  }

  /** Everything that moves from one place to another, each copy once. The next call writes in the same matrices. */
  at(second: number): Placed[] {
    const instant = this.#instant?.second === second ? this.#instant : null;
    const placed = (places: Place[], matrices: Float32Array) => places.map((place, i) => ({ ...place, matrix: matrices.subarray(16 * i, 16 * (i + 1)) }));
    if (instant && !instant.places) return lastOf([...this.#still.values()], placed(this.#moving.places, instant.matrices));
    this.#motion.at(second);
    // The later one counts, so what the hand does not know keeps the motion of the scene.
    return lastOf(placed(this.#moving.places, this.#motion.matrices), [...this.#still.values()], instant ? placed(instant.places!, instant.matrices) : []);
  }
}

/** One place for each copy, from the last list that has it. */
function lastOf(...lists: Placed[][]): Placed[] {
  const [first, ...more] = lists.filter(({ length }) => length);
  if (!more.length) return first ?? [];
  const parts = new Map<string, Placed[]>();
  for (const placed of [first, ...more].flat()) {
    const copies = parts.get(placed.part) ?? [];
    copies[placed.copy] = placed;
    parts.set(placed.part, copies);
  }
  // A copy that no list has leaves a hole, and `flat` takes no holes along.
  return [...parts.values()].flat();
}
