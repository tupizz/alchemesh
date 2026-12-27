import type { AlchemeshMotionData, AlchemeshNode } from "./index.js";

/** The motion of one run, at the last second that was asked for. */
export interface AlchemeshMotion {
  /** How long it takes. It starts again after that. */
  readonly seconds: number;
  /** The names of the parts and copies that move, in the order of `matrices`. */
  readonly nodes: string[];
  /**
   * From the mesh of each node to the scene, 16 numbers for each, column by column, in the space of
   * `nodes[].matrix`: Z is up, and lengths are in the unit of the script. `at` changes it in place.
   */
  readonly matrices: Float32Array;
  /** Puts every node where it is at a second. Before the start it is at the start, and after the end at the end. */
  at(seconds: number): void;
}

/** Open the `motion` of a run, with the `nodes` of the same run. */
export function openMotion(motion: AlchemeshMotionData, nodes: readonly AlchemeshNode[]): AlchemeshMotion;
