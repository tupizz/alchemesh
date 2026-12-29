/** What the two drawings of the keys share: the time from left to right, and the colours. */
import type { Lift } from "../../language/keys.ts";
import type { Chosen } from "../key-hand.ts";
import type { Row } from "./rows.ts";

export const ROW = 20;
export const RULER = 24;
/** Keys that are nearer than this lie on each other. */
export const APART_PX = 1.5;
/** What stays free around all of the keys. */
export const ROOM_PX = 18;

/** Blender's own colours for the same things. */
export const COLOR = {
  back: "#303030",
  ruler: "#262626",
  line: "#1b1b1b",
  words: "#a6a6a6",
  now: "#4772b3",
  outside: "#00000055",
  all: "#4d272766",
  group: "#194e8055",
  even: "#00000030",
  odd: "#0000001c",
  key: "#bfbfbf",
  chosen: "#ffbe33",
  held: "#6f6f6f",
  hold: "#ffffff1f",
  chosenHold: "#ff8c0099",
  box: "#ffffff14",
  boxLine: "#ffffffaa",
  point: "#000000",
  pointLine: "#c8c8c8",
  chosenPoint: "#ff8500",
};

export type Point = [x: number, y: number];

/** What is in sight, in pixels of the canvas. */
export interface Sight {
  readonly rows: readonly Row[];
  readonly size: { width: number; height: number };
  /** The frame at the left edge, and how many pixels each one has. */
  readonly start: number;
  readonly scale: number;
  /** The last frame of the motion. */
  readonly end: number;
  /** How far the rows are up. */
  readonly scroll: number;
  x: (frame: number) => number;
  frameAt: (x: number) => number;
}

/** The keys under a pointer. */
export interface Hit {
  keys: Chosen;
  /** The number of a point whose curve has the key there. */
  only: number | null;
}

/** One way to draw the keys. The board has the time, the pointers and the hand. */
export interface Drawing {
  hit: (at: Point, reach: number) => Hit | null;
  /** The keys in a box, together with what was chosen before. */
  inside: (first: Point, last: Point, before: Chosen) => Chosen;
  /** Where the keys of a row are, from the top. */
  placeOf: (row: number, frame: number) => number;
  paint: (brush: CanvasRenderingContext2D, paintLines: () => void) => void;
  /** `null` when up and down is only for the rows. */
  readonly values: Values | null;
}

/** The values from the bottom to the top. */
export interface Values {
  /** The value in the middle. */
  middle: number;
  fit: () => void;
  zoom: (y: number, by: number) => void;
  /** How much a way in pixels is, without more digits than a hand can aim at. */
  liftOf: (pixels: number, only: number | null) => Lift;
  /** The least that a value goes up. */
  readonly step: number;
  readonly scale: number;
  reveal: (row: number, frame: number) => void;
}

export const clamp = (value: number, least: number, most: number) => Math.min(Math.max(value, least), most);
