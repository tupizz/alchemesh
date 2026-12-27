/** What stands on the table of the first screen. Each object is a script in `objects`, and this says where it stands. Lengths are in metres, with Y up. */
export interface Standing {
  /** The name of its script. */
  id: string;
  name: string;
  at: [x: number, z: number];
  /** Around Y, in radians. */
  turn: number;
  scale: number;
  /** Where it stands on a narrow screen. Without it, it stays away there. */
  narrow?: [x: number, z: number];
}

/** A screen with the words above the table. The same as in the styles. */
export const NARROW = "(max-width: 760px), (max-aspect-ratio: 1)";

export const LAMP = { id: "lamp", at: [0.36, -0.1], narrow: [0.055, -0.14] } as const;

export const TABLE: readonly Standing[] = [
  { id: "spring", name: "Spring", at: [-0.12, 0.1], turn: 0, scale: 1 },
  { id: "mug", name: "Mug", at: [-0.02, -0.1], turn: 0.5, scale: 1, narrow: [-0.17, 0] },
  { id: "die", name: "Die", at: [0.01, 0.25], turn: 0.5, scale: 1.1, narrow: [-0.14, 0.2] },
  { id: "duck", name: "Duck", at: [0.09, 0.09], turn: -0.5, scale: 1.3, narrow: [-0.03, 0.11] },
  { id: "rook", name: "Rook", at: [0.245, -0.2], turn: 0.3, scale: 1.7, narrow: [-0.09, -0.06] },
  { id: "gear", name: "Gear", at: [0.27, 0.25], turn: 0.2, scale: 1.35 },
  { id: "flange", name: "Flange", at: [0.478, 0.13], turn: 0.2, scale: 1.1 },
  { id: "vase", name: "Vase", at: [0.565, -0.2], turn: 0, scale: 1.7 },
];
