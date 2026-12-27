/** What a person chooses for a video. Another shape, size or rate is one entry here. */
import type { LookId } from "../viewer/looks.ts";

export const SHAPES = { "16:9": [16, 9], "9:16": [9, 16], "1:1": [1, 1] } as const;
export const LINES = [720, 1080] as const;
export const RATES = [24, 30] as const;

export type Shape = keyof typeof SHAPES;
export type Lines = (typeof LINES)[number];
export type Rate = (typeof RATES)[number];

export interface VideoSetup {
  shape: Shape;
  /** Points of the shorter side */
  lines: Lines;
  /** Frames in a second */
  rate: Rate;
  look: LookId;
  /** The name of a camera of the script. `null` for what the person sees. */
  camera: string | null;
}

export const aspectOf = (shape: Shape): number => SHAPES[shape][0] / SHAPES[shape][1];

export function sizeOf(shape: Shape, lines: Lines): [width: number, height: number] {
  const [across, up] = SHAPES[shape];
  const short = Math.min(across, up);
  return [(lines * across) / short, (lines * up) / short];
}

/** The scene starts again at its last second, so no frame is of that one. */
export const framesIn = (seconds: number, rate: Rate): number => Math.max(1, Math.round(seconds * rate));

/** Thirty seconds of the larger one take 45 MB at most. */
export const BITS: Record<Lines, number> = { 720: 6e6, 1080: 12e6 };
