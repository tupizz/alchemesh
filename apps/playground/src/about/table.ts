/** What stands on the table of the first screen. Each object is a script in `objects`, and this says where it stands. Lengths are in metres, with Y up. */
export interface Standing {
  /** The name of its script. */
  id: string;
  name: string;
  at: [x: number, z: number];
  /** Around Y, in radians. */
  turn: number;
  scale: number;
  /** Where it stands on a narrow screen. */
  narrow: [x: number, z: number];
  /** The first picture of a narrow screen has no room for it. It stands beside that picture. */
  isAside?: true;
  /** The second of its motion that a picture shows, and somebody who asked for less motion. */
  still?: number;
}

/** A screen with the words above the table. The same as in the styles. */
export const NARROW = "(max-width: 760px), (max-aspect-ratio: 1)";

export const LAMP = { id: "lamp", at: [0.82, -0.06], narrow: [0.27, -0.12] } as const;

export const TABLE: readonly Standing[] = [
  { id: "clock", name: "Clock", at: [0.135, -0.1], turn: 0.62, scale: 0.74, narrow: [-0.18, -0.24] },
  { id: "engine", name: "Engine", at: [0.33, -0.28], turn: 0.38, scale: 1.02, narrow: [0.08, -0.26] },
  { id: "arm", name: "Robot arm", at: [0.77, -0.4], turn: Math.PI + 0.42, scale: 0.78, narrow: [0.64, -0.42], isAside: true, still: 3 },
  { id: "van", name: "Camper van", at: [0.46, 0.15], turn: -0.62, scale: 0.86, narrow: [0.13, 0.09] },
  { id: "walker", name: "Person", at: [0.09, 0.22], turn: 0, scale: 0.08, narrow: [-0.07, 0.31], still: 3.4 },
];
