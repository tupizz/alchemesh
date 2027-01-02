/**
 * The boundary between the interface and the engine.
 *
 * The interface knows these types and the `Engine` class. What computes them can change without
 * touching a panel or the 3D view.
 */
import type { AlchemeshLight, AlchemeshMotionData, AlchemeshNode, AlchemeshPersonPoints, AlchemeshRigData, AlchemeshStanding } from "../../../../lib/index";
import type { Field } from "../language/change.ts";
import type { ScriptCamera } from "./cameras.ts";

export type Vec3 = [number, number, number];

/** Which image a material has, and what is beside it in each direction, as glTF writes it. */
export interface MaterialImage {
  id: string;
  wrap: [number, number];
}

/** The file of an image. */
export interface Image {
  id: string;
  type: "image/png" | "image/jpeg";
  bytes: Uint8Array<ArrayBuffer>;
}

/** Colours are linear RGB, as glTF stores them. */
export interface Material {
  name: string;
  color: Vec3;
  opacity: number;
  /** What is behind it shows, by `opacity` times the alpha of its image and of the vertices. */
  blends: boolean;
  /** It is whole where the same alpha is this or more, and not there below it. */
  cutoff: number | null;
  metallic: number;
  roughness: number;
  emissive: Vec3;
  transmission: number;
  /** How much glass bends the light. */
  ior: number;
  doubleSided: boolean;
  /** It multiplies `color`. */
  image: MaterialImage | null;
  /** The engine assigned coordinates for a built-in drawing. */
  patterned?: boolean;
  /** The colour of a material whose image has it already, such as bricks between grey joints. Its `color` is white. */
  tone?: Vec3;
  /** It multiplies `emissive`. */
  glow: MaterialImage | null;
  /** Linear glTF map. Red scales transmission, green gives roughness and blue scales metalness. */
  finish?: MaterialImage;
}

/** An image for a model to look at. */
export interface Picture {
  type: "image/webp" | "image/jpeg" | "image/png";
  bytes: Uint8Array<ArrayBuffer>;
}

export interface Geometry {
  /** Two geometries with the same content have the same id. */
  id: string;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** Linear RGBA per vertex. */
  colors: Float32Array | null;
  /** Where each vertex is in the images, from their upper left corner. */
  uvs: Float32Array | null;
  /** Ranges of `indices`, each drawn with one entry of `materials`. */
  groups: { start: number; count: number; material: number }[];
  materials: Material[];
  /** For someone who moves, the bones that each vertex follows and how much, as `openPerson` takes them. */
  follows: Uint8Array | Uint16Array | null;
  /** For a file that moves, the vertices before a bone takes them anywhere, and how far each of its shapes moves them. */
  rest?: Float32Array;
  shapes?: Float32Array;
}

/** What something fills, in the unit of the script. */
export interface Box {
  min: Vec3;
  max: Vec3;
}

/** What a file fills. */
export interface Measured extends Box {
  /** A drawing that says how large it is on paper. */
  isSized?: boolean;
  /** An OBJ of a program that usually puts Y up. This is what it fills when it stands. */
  isYUp?: boolean;
  /** A drawing that is more than its outline: its colors come in, each in its place. */
  hasColors?: boolean;
  /** The first clip of a file that moves. This is what the file fills when the clip starts. */
  clip?: string;
}

export interface Measures {
  size: Vec3;
  volume: number;
  area: number;
  watertight: boolean;
}

export interface Part {
  name: string;
  geometry: string;
  /** Column-major matrices to the scene, which is Z-up and in the unit of the script. One per copy. */
  matrices: number[][];
  /** What the scene draws for it, with every copy. */
  triangles: number;
  /** Absent for the copies that `inst()` makes. */
  measures: Measures | null;
  /** The number of each copy, when some of them were taken out of the set. */
  numbers?: number[];
  /** How many copies of the set are parts of their own while somebody has them chosen. */
  apart?: number;
  /** The set of such a copy. */
  copyOf?: string;
}

/** One copy of a part. */
export interface Place {
  part: string;
  copy: number;
}

/** The joints of a scene that a person can move by hand. */
export interface Rig {
  data: AlchemeshRigData;
  /** What each of the nodes in `data` is in the scene. */
  places: Place[];
}

/** The parts of a scene that move with time. */
export interface Moving {
  data: AlchemeshMotionData;
  /** The nodes in `data`, at the start. */
  nodes: AlchemeshNode[];
  /** What each of them is in the scene. */
  places: Place[];
}

/** A camera of the script at one second. It looks along -Z with Y up. */
export interface CameraPose {
  name: string;
  fov: number;
  eye: Vec3;
  turn: [x: number, y: number, z: number, w: number];
}

/** Where a script that changes has everything at one second, while the scene stays the one of before. */
export interface Instant {
  second: number;
  /** What each of the matrices is for. `null` when they are the ones of `Moving`, in the same order. */
  places: Place[] | null;
  /** Sixteen numbers for each of them, column by column */
  matrices: Float32Array<ArrayBuffer>;
  /** Where the scene has those of them that stand still in it. */
  still: (Place & { matrix: number[] })[];
  cameras: CameraPose[];
}

export interface Scene {
  ok: true;
  unit: string;
  parts: Part[];
  /** Only the geometries that the previous scene did not have. */
  geometries: Geometry[];
  /** Only the images that the previous scene did not have. */
  images: Image[];
  /** The images that this page does not have. Grey takes their place. */
  absent: string[];
  rig: Rig | null;
  moving: Moving | null;
  lights: AlchemeshLight[];
  warnings: string[];
  /** The engine's own summary, written for agents. */
  report: string;
  ms: number;
}

/** Why a script has no answer, when that is not the fault of the script. */
export type Trouble = "slow" | "stopped" | "missing";

export interface ScriptError {
  ok: false;
  line: number | null;
  message: string;
  /** The file that the script waits for. */
  file?: string;
  trouble?: Trouble;
  /** A person or a font can be tried again when the connection comes back. */
  download?: boolean;
}

/** A place on the surface of a part, and the way that the surface looks there. */
export interface Spot {
  at: Vec3;
  normal: Vec3;
}

/** The step that made a face. */
export interface Origin {
  /** Its place in `shape | step | step` */
  step: number;
  /** How many places the step makes alike, as a `cut` with a list of points does. */
  alike: number;
}

/** The sides that a colour is for. */
export interface Coated {
  /** What the script calls them, as it is written there. */
  faces: string;
  /** The step that paints them. */
  step?: number;
  /** Where a new step goes, before this one. At the end without it. */
  at?: number;
}

/** An edge of a part, in the scene. */
export interface EdgePlace {
  /** A place on each of the two sides that it is between. */
  sides: [Spot, Spot];
  /** A place on the round, when the edge is round already. */
  round: Spot | null;
  lines: [Vec3, Vec3][];
}

/** Whether an edge can have a width. */
export interface WidthAnswer {
  /** Why the edge cannot have it, in words for a person, and the widths to try in its place. */
  refusal: { words: string; others: number[] } | null;
  isTaken: boolean;
}

/** How the script can round one edge and leave the others. */
export interface Rounding {
  /** The step to round it after. */
  step: number;
  /** What the script calls the edge. `null` when no name takes this edge alone. */
  name: string | null;
  /** Why there is no name, for a person. */
  why: string | null;
  /** How far the round that is there goes into each side. */
  width: number;
}

export type RunResult = Scene | ScriptError;

/** What a model gets when it looks. */
export interface Sight {
  picture: Picture;
  /** What the picture does not say about itself. */
  words: string;
}

export type View = "quad" | "front" | "back" | "left" | "right" | "top" | "iso";

export const FORMATS = ["glb", "3mf", "stl", "step"] as const;
export type Format = (typeof FORMATS)[number];

/** A file for a 3D printer or a CAD program, and what the person has to know about it. */
export interface ToldFile {
  bytes: Uint8Array<ArrayBuffer>;
  warning: string | null;
}

export type Request =
  | { kind: "run"; script: string }
  | { kind: "tint"; script: string }
  | { kind: "look"; view: View; part: string; size: number }
  | { kind: "check"; part: string | undefined; expected: readonly string[]; before: readonly string[] }
  | { kind: "effects"; before: readonly string[] }
  | { kind: "origin"; script: string; part: string; spot: Spot }
  | { kind: "coat"; script: string; part: string; spot: Spot }
  | { kind: "rounding"; script: string; part: string; edge: EdgePlace }
  | { kind: "width"; script: string; part: string; step: number; width: number }
  | { kind: "shares"; script: string; part: string; from: number; other: string }
  | { kind: "points"; script: string; part: string }
  | { kind: "put"; script: string; part: string; limb: Limb; at: Vec3 }
  | { kind: "ready"; script: string; part: string }
  | { kind: "bend"; script: string; part: string; limb: Limb; at: Vec3 }
  | { kind: "extent"; script: string; part: string; fields: readonly Field[] }
  | { kind: "canPull"; script: string; part: string; fields: readonly Field[]; spot: Spot }
  | { kind: "pull"; script: string; part: string; fields: readonly Field[]; spot: Spot; by: number; isOnWay: boolean }
  | { kind: "resize"; script: string; part: string; fields: readonly Field[]; side: Side; length: number; isOnWay: boolean }
  | { kind: "aim"; script: string; joint: string; target: Vec3 }
  | { kind: "measure"; name: string; bytes: Uint8Array; unit: string }
  | { kind: "give"; name: string; bytes: Uint8Array }
  | { kind: "instant"; script: string; second: number; shown: string }
  | { kind: "cameras" }
  | { kind: "export"; format: Format; hidden: readonly string[] }
  | { kind: "print"; hidden: readonly string[]; isFlat: boolean }
  | { kind: "step"; hidden: readonly string[] };

/** Someone who stands still in a scene */
export type Standing = AlchemeshStanding;
/** Where the parts of a person are that a hand can take, in the scene. */
export type Points = AlchemeshPersonPoints;
export type Limb = keyof Points;

export type Side = 0 | 1 | 2;

/** The part as nobody turned it: how wide, deep and high it is. */
export interface Extent extends Box {
  size: Vec3;
  /** Whether a person can change each of them. `null` for one that means nothing, such as the width of a person. */
  can: [boolean | null, boolean | null, boolean | null];
  /** The other parts that change with each of them. */
  also: [string[], string[], string[]];
  /** Where its width, its depth and its height go in the scene. `null` for a part that nobody turned, and for one where that is not known. */
  ways: [Vec3, Vec3, Vec3] | null;
}

/** The body of a person with a part at another point, for the mesh that the scene has. */
export interface Bent {
  /** The mesh that these are for */
  geometry: string;
  positions: Float32Array;
  normals: Float32Array;
  points: Points;
  /** Where the part is for the person, as the script gets it. */
  own: Vec3;
  far: boolean;
}

/** The script with a side further out, and how far that is. */
export interface Pulled {
  script: string;
  by: number;
}

/** The script where one side of a part has another length, and that length. */
export interface Sized {
  script: string;
  length: number;
  /** How wide, deep and high the part is then. A round one is as deep as it is wide. */
  size: Vec3;
}

/** The script with another target. */
export interface Aimed {
  script: string;
  /** Every part that changes with it */
  also: string[];
  /** Someone cannot reach so far, and the script has the place where they stop. */
  far?: true;
}

/** The parts that a colour changes, with the meshes that they have in a trial of it. */
export interface Tint {
  parts: { name: string; geometry: string }[];
  geometries: Geometry[];
}

/** What the changes did to the scene, what nothing holds now, and which pieces of another part stayed beside it. Each is empty when there is nothing to say. */
export type Effects = [changes: string, inTheAir: string, leftovers: string];

export interface Replies {
  run: RunResult;
  /** "scene" when only a new scene can show the colour. */
  tint: Tint | "scene";
  look: Picture;
  check: string;
  effects: Effects;
  aim: Aimed;
  points: Standing | null;
  put: Aimed;
  ready: boolean;
  bend: Bent | null;
  origin: Origin | null;
  /** "later" means that there is more to do, and that somebody else can go first. */
  coat: Coated | "later" | null;
  rounding: Rounding | null;
  extent: Extent | "later" | null;
  /** "later" is the same here. */
  canPull: boolean | "later";
  pull: Pulled | null;
  resize: Sized | null;
  width: WidthAnswer;
  /** The other parts that change with a number. */
  shares: string[];
  measure: Measured;
  give: true;
  instant: Instant;
  cameras: ScriptCamera[];
  export: Uint8Array<ArrayBuffer>;
  print: ToldFile;
  step: ToldFile;
}

/** Lets the scripts that come after it use a file. It has no answer. */
export interface Gift {
  name: string;
  bytes: Uint8Array;
}

/**
 * The first one says whether the engine is there, and what its language is. A file is `lost` when a new
 * worker cannot take it again, and one that is broken by it cannot go on. While a request is
 * `isFetching`, it waits for the network and not for the engine.
 */
export type Reply = { isLoaded: true; reference: string } | { isLoaded: false } | { lost: string; why: string; isBroken: boolean } | { id: number; value: Replies[keyof Replies] } | { id: number; error: string } | { id: number; isFetching: boolean; needsPerson?: boolean };

/** What a worker says when it broke because the engine could get no more memory. */
export const NO_MEMORY = "The engine has no memory left";
