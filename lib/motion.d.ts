import type { AlchemeshMesh, AlchemeshMotionData, AlchemeshNode, AlchemeshPersonData } from "./index.js";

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

/** The skin of someone who moves, at the last second that was asked for. */
export interface AlchemeshPerson {
  /** They take the place of the ones in the mesh. `at` changes them in place. The normals are not of length 1. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** The body before any pose, for who bends the skin on the graphics card: with `bones`, and `follows` of the mesh. */
  readonly rest: { readonly positions: Float32Array; readonly normals: Float32Array };
  /** From that body to the mesh at the second, 16 numbers for each bone, column by column. `pose` and `at` change them in place. */
  readonly bones: Float32Array;
  /** How much there is of each shape of a file that moves, for the mesh's `shapes`. */
  readonly amounts: Float32Array;
  /** Puts only `bones` where they are at a second. It takes a small part of the time of `at`. */
  pose(seconds: number): void;
  /** Bends the skin as it is at a second. After the end of the moves it stays as it is there. */
  at(seconds: number): void;
}

/** Open one of `motion.people`, with the mesh that it names. */
export function openPerson(person: AlchemeshPersonData, mesh: Pick<AlchemeshMesh, "positions" | "normals" | "follows" | "rest" | "shapes">): AlchemeshPerson;
