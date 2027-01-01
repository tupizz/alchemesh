export type WasmSource =
  | WebAssembly.Module
  | WebAssembly.Instance
  | AlchemeshEngine
  | ArrayBuffer
  | ArrayBufferView
  | Response
  | URL
  | string
  | Promise<
      | WebAssembly.Module
      | WebAssembly.Instance
      | AlchemeshEngine
      | ArrayBuffer
      | ArrayBufferView
      | Response
      | URL
      | string
    >;

export type AlchemeshDialect = "pipe" | "alchemesh-pipe" | "a" | "default" | "compact" | "dsl" | "alchemesh-dsl" | "b";
export type AlchemeshUnit = "m" | "cm" | "mm" | "um" | "in" | "ft";
/** Written by `node scripts/format_types.mjs` from the format table of the engine. */
export type AlchemeshExportFormat = "glb" | "gltf" | "obj" | "stl" | "3mf" | "ply" | "off" | "usda" | "usdz" | "dae" | "amf" | "x3d" | "wrl" | "vrml" | "vox" | "dxf" | "pdf" | "step" | "stp" | "svg" | "png";
export type AlchemeshView = "quad" | "front" | "back" | "right" | "left" | "top" | "iso";
export type AlchemeshRenderView = AlchemeshView;

/** One file format of the engine. A format it neither reads nor writes alone needs Blender. */
export interface AlchemeshFormat {
  /** The extensions that lists show, the canonical one first. */
  extensions: string[];
  /** Other spellings that are accepted. */
  aliases: string[];
  mime: string;
  read: boolean;
  write: boolean;
}

export interface AlchemeshSyncStatus {
  rev: number;
  stale_render: boolean;
  stale_export: boolean;
  parts: number;
  last_part: string | null;
  text: string;
  consumed_helpers?: string[];
}

export interface AlchemeshLintFinding {
  severity: "warn" | "info";
  code: string;
  part: string;
  message: string;
}

export interface AlchemeshPartContact {
  a: string;
  b: string;
  kind: "Intersecting" | "FlushContact" | "NearGap" | "Disjoint";
  min_distance: number;
}

export interface AlchemeshLintReport {
  clean: boolean;
  findings: AlchemeshLintFinding[];
  contacts: AlchemeshPartContact[];
  text: string;
  critique: string | null;
}

export interface AlchemeshInvariants {
  verts: number;
  edges: number;
  faces: number;
  tris: number;
  watertight: boolean;
  non_manifold_edges: number;
  boundary_edges: number;
  euler: number;
  genus: number;
  consistent_winding: boolean;
  degenerate_faces: number;
  nan_verts: number;
  components: number;
  signed_volume: number;
  volume: number;
  surface_area: number;
  bbox_min: [number, number, number];
  bbox_max: [number, number, number];
  size: [number, number, number];
  tags: Record<string, number>;
}

export interface AlchemeshPlanarRegion {
  orientation: string;
  normal: [number, number, number];
  offset: number;
  area: number;
  centroid: [number, number, number];
  bbox_min: [number, number, number];
  bbox_max: [number, number, number];
  span: [number, number, number];
  face_count: number;
}

export interface AlchemeshCylindricalFeature {
  kind: "bore" | "boss" | string;
  axis_label: string;
  axis: [number, number, number];
  center: [number, number, number];
  radius: number;
  diameter: number;
  height: number;
  arc_deg: number;
  face_count: number;
}

export interface AlchemeshWallThickness {
  min: number;
  median: number;
  samples: number;
}

export interface AlchemeshMeshFeatures {
  bbox_min: [number, number, number];
  bbox_max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
  surface_area: number;
  symmetry: [boolean, boolean, boolean];
  wall_thickness: AlchemeshWallThickness | null;
  /** The 16 largest flat sides. `plane_count` is the total. */
  planes: AlchemeshPlanarRegion[];
  plane_count: number;
  cylinders: AlchemeshCylindricalFeature[];
}

export interface AlchemeshFeaturesResult {
  part: string;
  unit: AlchemeshUnit | string;
  text: string;
  features: AlchemeshMeshFeatures;
}

export interface AlchemeshObservation {
  /** Whether the scene is accepted. Always true with `strict: false`, and `warnings` says what is no solid. */
  ok: boolean;
  /** A shifted Boolean was accepted in the current scene history. Undo and rollback restore this flag. */
  boolean_approximate: boolean;
  elapsed_ms: number;
  parts: Record<string, AlchemeshInvariants>;
  diff: string;
  warnings: string[];
  text: string;
}

/** A part, or a copy that `inst(...)` made. */
export interface AlchemeshNode {
  name: string;
  group: string | null;
  /** The set of copies that it is in: the `name=` of its `inst()`, or the name of the part without the `_` in front. `null` for a part. */
  copy_of: string | null;
  /** The name of its mesh. Two meshes with the same content have the same name. */
  mesh: string;
  /** From the mesh to the scene, column by column. */
  matrix: number[];
}

/** What {@link AlchemeshSession.run} answers. */
export interface AlchemeshRun extends AlchemeshObservation {
  unit: AlchemeshUnit;
  nodes: AlchemeshNode[];
  /** Only for a script with a `joint(...)`. `loadRig` of `alchemesh/rig` moves it without another run. */
  rig?: AlchemeshRigData;
  /** Only for a script with an `animate(...)` that moves something, or with a person who does. `openMotion` of `alchemesh/motion` plays it. */
  motion?: AlchemeshMotionData;
  /** Only for a script with a `light(...)` or a `sun(...)`. */
  lights?: AlchemeshLight[];
}

/** What {@link AlchemeshSession.at} answers. */
export interface AlchemeshInstant {
  /** The names of the parts and copies that are not where the last `run` has them. */
  nodes: string[];
  /** Sixteen numbers for each of `nodes`, column by column: from its place in the last `run` to the one of this second. */
  matrices: Float64Array;
  /** Every `camera(...)`, as it is in this second. */
  cameras: { name: string; eye: [number, number, number]; target: [number, number, number]; up: [number, number, number]; fov: number }[];
}

/** A light of a script, in its unit and with Z up. */
export interface AlchemeshLight {
  /** `sun(...)` gives a `directional` one. */
  kind: "directional" | "point" | "spot";
  /** From 0 to 1, as the script has it. */
  color: [number, number, number];
  /** In candela, or in lux for a `directional` one. */
  intensity: number;
  at: [number, number, number];
  target: [number, number, number];
  /** Half of the angle of a `spot` in degrees: where its light begins to fade, and where it ends. */
  cone?: [number, number];
}

/** How the parts of a scene move. The matrices of `nodes` in the run are the ones of its start. */
export interface AlchemeshMotionData {
  seconds: number;
  /** The names of the parts and copies that move. */
  nodes: string[];
  /**
   * For each node: the point of its mesh that goes straight between two moments, and then ten numbers 30 times in each
   * second and once at the end. They are a shift, a quaternion and a size, which move the node in the scene from its
   * place in the run.
   */
  places: Float32Array;
  /**
   * The second of each cut, and for each node the ten numbers right before a cut and the ones on it, cut after cut.
   * Only for a script with a cut, or with a move that is so quick that it looks like one. The list is then empty.
   */
  cuts?: { seconds: number[]; places: Float32Array };
  /** The people whose skin moves. The matrices of their nodes say where the whole of them is. */
  people?: AlchemeshPersonData[];
}

/** Someone who moves. `openPerson` of `alchemesh/motion` bends the skin. */
export interface AlchemeshPersonData {
  /** The name of the mesh, which is as they are at the start. */
  mesh: string;
  bones: number;
  /**
   * Twelve numbers that take the body to the mesh, row by row. Then for each bone the one that carries it, or -1, and
   * its place before any pose. Then, 30 times in each second, the place of the first bone and a quaternion for each
   * bone, which turns it from the one that carries it.
   */
  numbers: Float32Array;
  /**
   * Only for a file that moves, from `load("file.glb", clip="Walk")`. Its numbers are the seconds of its moments, and then for
   * each moment the matrix of every bone, row by row, and how much there is of each shape. Between two moments it goes straight.
   */
  recorded?: {
    /** How long the clip takes. It then starts again. */
    seconds: number;
    moments: number;
    shapes: number;
    /** The second at which the vertices are where the mesh has them. It is 0, except for what has no size there. */
    start: number;
    /** The clip that plays, and all of the file. */
    clip: string;
    clips: string[];
  };
}

/** The joints of a scene. Points are in the space and in the unit of the script, and angles in degrees. */
export interface AlchemeshRigData {
  joints: { name: string; at: [number, number, number]; limit: number }[];
  /** What the joints look at. The matrices of `nodes` in the run already do. */
  aims: { joint: string; target: [number, number, number]; along: [number, number, number]; locked: boolean }[];
  /**
   * Two joints that bend so that `tip` comes to `target`. `joint` is the elbow and `from` is the shoulder. `tip` is a
   * point, or the name of the joint that holds the hand, and `turn` is how the hand is turned from its rest.
   */
  limbs: {
    joint: string;
    from: string;
    target: [number, number, number];
    tip: [number, number, number] | string;
    bend?: [number, number, number];
    turn?: [number, number, number];
    locked: boolean;
  }[];
  /** The parts and copies that a joint moves, with its place in `joints` and their matrix at rest. */
  nodes: { name: string; joint: number; rest: number[] }[];
  /** What the script asks for and the joints cannot give. The scene has the nearest pose. */
  diagnostics: AlchemeshRigDiagnostic[];
}

/** Why a joint cannot be where it was asked to be. */
export interface AlchemeshRigDiagnostic {
  code: "joint_limit" | "target_too_close" | "locked" | "out_of_reach" | "no_pose";
  joint: string;
  /** The angle that was asked for, for `joint_limit`. */
  needed?: number;
  limit?: number;
  /** How far from its target the tip stops, for `out_of_reach`. In the unit of the script. */
  missing?: number;
  /** What stops the bones, for `no_pose`. */
  why?: string;
}

/** What {@link AlchemeshSession.edit} changes in a part. Lengths are in the unit of the script. */
export type AlchemeshChange =
  | { move: [number, number, number] }
  /** Degrees around X, then Y, then Z. `around` is the middle of the solid unless it is given. */
  | { rotate: [number, number, number]; around?: [number, number, number] }
  | { scale: [number, number, number]; around?: [number, number, number] }
  /** sRGB from 0 to 1, as scripts write it. */
  | { color: [number, number, number] }
  /** The place of the number in {@link AlchemeshSession.numbers}. */
  | { number: number; value: number }
  /** The point that a joint looks at or that it reaches. `part` is the name of the joint. A target out of its reach is an error. When the script has the three numbers in a variable, they change there, and `also` names what went with them. */
  | { target: [number, number, number] }
  /** Whether the target of a joint stays when a person drags it. `part` is the name of the joint. */
  | { lock: boolean }
  /** Where a person has a hand, a foot, the hips or the head, in the scene. `part` is the name of the person. The script gets the point in centimetres from the person. */
  | { point: keyof AlchemeshPersonPoints; at: [number, number, number] };

/** Where the parts of a person are in the scene, by the names that `person(...)` has for them. */
export type AlchemeshPersonPoints = Record<"left_hand" | "right_hand" | "left_foot" | "right_foot" | "hips" | "head", [number, number, number]>;

/** Someone who stands still in a scene. */
export interface AlchemeshStanding {
  points: AlchemeshPersonPoints;
  /** The name that `make()` of `alchemesh/person` takes for their body. */
  body: string;
  /** From that body, in metres, to the scene. Column-major. */
  matrix: number[];
}

/** What {@link AlchemeshSession.edit} answers. */
export interface AlchemeshEdit {
  /** The new script. */
  script: string;
  /** The other `nodes` that change too, because the script makes them from this part or variable. */
  also: string[];
  /** The person cannot reach that `point`. The script has the place where the part stops. */
  far?: true;
}

/** A number that shapes a part. */
export interface AlchemeshNumber {
  /** The operation that takes it, such as `cyl`. */
  operation: string;
  /** Its argument, such as `h` or `at x`. Empty when the place alone does not say it. */
  argument: string;
  value: number;
  /** The variable that has the number, when the operation takes it from one. */
  variable: string | null;
  /** Whether the operation refuses a fraction. */
  whole: boolean;
  /** The limits of the operation, or `null` when only a run can tell. A size has to be above its `min` of 0. */
  min: number | null;
  max: number | null;
  /** Where it is written: `script.slice(from, to)`. */
  from: number;
  to: number;
}

/** An image of a material. `session.image(id)` gives its file. */
export interface AlchemeshMeshImage {
  /** Made from its content. */
  id: string;
  /** What is beside it in each direction, as glTF writes it: 33071 for its edge, 33648 for a mirror, and the same image again for any other number. */
  wrap: [number, number];
}

/** Colours are linear RGB, as glTF stores them. */
export interface AlchemeshMeshMaterial {
  name: string;
  color: [number, number, number];
  opacity: number;
  /** What is behind it shows, by `opacity` times the alpha of its image and of the vertices. */
  blends: boolean;
  /** It is whole where the same alpha is this or more, and not there below it. `null` in all but the masks of a glTF file. */
  cutoff: number | null;
  metallic: number;
  roughness: number;
  emissive: [number, number, number];
  transmission: number;
  /** How much it bends the light, from 1 to 3. */
  ior: number;
  doubleSided: boolean;
  /** It multiplies `color`. */
  image: AlchemeshMeshImage | null;
  /** The colour of a material whose image has it already, such as `brick`. Its `color` is white. */
  tone?: [number, number, number];
  /** It multiplies `emissive`. */
  glow: AlchemeshMeshImage | null;
  /** Linear glTF map. Red scales transmission, green gives roughness and blue scales metalness. */
  finish?: AlchemeshMeshImage;
}

export interface AlchemeshMesh {
  /** Three numbers for each vertex. */
  positions: Float32Array;
  normals: Float32Array;
  /** Linear RGBA for each vertex, or `null` when no vertex has a colour of its own. */
  colors: Float32Array | null;
  /** Two numbers for each vertex, or `null` when no material has an image. As in glTF, `0, 0` is the upper left corner of the image. */
  uvs: Float32Array | null;
  indices: Uint32Array;
  /** For someone who moves: the four bones that each vertex follows, and then how much, in parts of 255. For a file that moves, in parts of 65535. */
  follows: Uint8Array | Uint16Array | null;
  /** For a file that moves: the vertices before a bone takes them anywhere. */
  rest?: Float32Array;
  /** For a file that moves: three numbers for each vertex, which say how far a shape moves it, shape after shape. */
  shapes?: Float32Array;
  /** Ranges of `indices`, each drawn with one entry of `materials`. */
  groups: { start: number; count: number; material: number }[];
  materials: AlchemeshMeshMaterial[];
}

export interface LoadAlchemeshOptions {
  /** Create a fresh WebAssembly.Instance instead of reusing the cached engine. */
  fresh?: boolean;
}

export interface SessionEvalOptions {
  /** Modeling notation: `"pipe"` (default) or `"compact"`. */
  dialect?: AlchemeshDialect;
  /** Roll back on strict manifold/invariant checks or known Boolean perturbation (default `true`). */
  strict?: boolean;
  /** Model unit (`m|cm|mm|um|in|ft`; defaults to current scene unit / `"m"`). */
  unit?: AlchemeshUnit | string;
}

export interface EvalOptions extends SessionEvalOptions {
  /** Optional WASM module/bytes/Response/URL for edge & browser runtimes. */
  wasm?: WasmSource;
}

export interface ExportOptions extends EvalOptions {
  /** Named part to export (defaults to the last assigned part). Cannot be combined with scene: true. */
  part?: string;
  /** Export all named scene parts. Omit `part` when this is true. */
  scene?: boolean;
  /** Render resolution in pixels for PNG exports (default `512`). */
  size?: number;
  /** Camera view for PNG renders (`quad|front|back|right|left|top|iso`, default `"quad"`). */
  view?: AlchemeshRenderView | string;
  /** Diagnostic render mode for PNG renders (`shaded|section|wire|scale`, default `"shaded"`). */
  mode?: "shaded" | "section" | "wire" | "scale" | string;
}

export interface EngineSpecOptions {
  dialect?: AlchemeshDialect;
  gbnf?: boolean;
}

export interface SpecOptions extends EngineSpecOptions {
  /** Optional WASM module/bytes/Response/URL for edge & browser runtimes. */
  wasm?: WasmSource;
}

export interface TopicOptions {
  /** Optional WASM module/bytes/Response/URL for edge & browser runtimes. */
  wasm?: WasmSource;
}

/** Stateful transactional modeling session backed by the WASM engine. */
export class AlchemeshSession {
  /** Set the session model unit (`m`, `cm`, `mm`, `um`, `in`, `ft`). */
  setUnit(unit: AlchemeshUnit | string): string;
  /** Attach an in-memory binary asset (`.glb`, `.obj`, `.stl`) for `load("name")` calls in WASM. */
  insertAsset(name: string, bytes: Uint8Array): string;
  /** Forget an attached file. The scene keeps what came from it. */
  removeAsset(name: string): string;
  /** Evaluate a modeling script transactionally and return invariants + diff. */
  eval(code: string, opts?: SessionEvalOptions): AlchemeshObservation;
  /**
   * Make the scene the one that a Pipe script describes, as an editor does at each change. It gives
   * what a new session gives, and calculates only what changed since the last run.
   */
  run(code: string, opts?: { strict?: boolean }): AlchemeshRun;
  /**
   * Where a changed script has everything at one second, without its whole motion. The scene of the last `run`
   * stays, and the answer counts from it. People who move are not in it. It throws when the script is wrong, or
   * when it makes a shape that the last `run` does not have.
   */
  at(code: string, second: number): AlchemeshInstant;
  /** The triangles of a mesh of the last run. Z is up, and lengths are in the unit of the script. */
  mesh(name: string): AlchemeshMesh;
  /** The PNG or the JPEG of an image that a mesh of the last `run` has. */
  image(id: string): { type: "image/png" | "image/jpeg"; bytes: Uint8Array<ArrayBuffer> };
  /**
   * The script with one part changed, and every other character as it was. The same gesture again
   * changes the same step. The new script runs first, so an answer is a script that works, and
   * `run` with it costs nothing more. The current scene stays. An error says why it cannot change.
   * `part` is the name of a part, or the `copy_of` of a copy, and then all its copies change. When
   * the copied part is itself in the scene, `copy_of` is the name of that part: the part changes, and
   * the copies follow in their own axes.
   */
  edit(code: string, part: string, change: AlchemeshChange): AlchemeshEdit;
  /** The numbers that shape a part, in the order of the text. */
  numbers(code: string, part: string): AlchemeshNumber[];
  /** Where a person has the hands, the feet, the hips and the head, for `{ point, at }`. An error says why a part has none, as for someone who moves. */
  points(code: string, part: string): AlchemeshStanding;
  /** Inspect current scene invariants without mutating state. */
  inspect(): AlchemeshObservation;
  /** Inspect a single named part's invariants, tags, and sync status. */
  inspectPart(part: string): string;
  /** Return revision & render/export staleness status. */
  syncStatus(): AlchemeshSyncStatus;
  /** Run deterministic Layer A geometric craftsmanship lint & assembly contact graph. */
  lint(opts?: { includeRawBox?: boolean; profile?: "general" | "mechanical" | "print" }): AlchemeshLintReport;
  /**
   * A line for a model about the parts that nothing holds: they are not on the ground, and they touch nothing that
   * is. `null` when there is no news: each group comes once, and again when something moves it. The reader also
   * knows the scene of the session `before`. `all` says everything again.
   */
  adrift(opts?: { before?: AlchemeshSession; all?: boolean }): string | null;
  /** Copy-on-write snapshot control: `checkpoint`, `rollback`, `undo`, or `reset`. A reset also forgets the attached files. */
  tx(action: "checkpoint" | "rollback" | "undo" | "reset", tag?: string): string;
  /** Export a part as bytes. */
  exportBytes(format: AlchemeshExportFormat, opts?: { part?: string; size?: number; view?: AlchemeshRenderView | string }): Uint8Array;
  /**
   * Export all named scene parts as bytes (`.glb` default). `without` leaves out parts and copies by the names that
   * `run` gives them, and what was made from them stays: a hole that one cut, or its copies. An unknown name throws.
   */
  exportSceneBytes(format?: AlchemeshExportFormat, opts?: { without?: readonly string[] }): Uint8Array;
  /**
   * The scene for a 3D printer, in a session of its own: every part on its best side, beside the others, on z = 0.
   * `without` is as in `exportSceneBytes`. Free it after use.
   */
  laidFlat(opts?: { without?: readonly string[] }): AlchemeshSession;
  /** A sentence with the names of the parts that are larger, as they stand, than a common bed of a 3D printer, or `null`. */
  largerThanBed(opts?: { without?: readonly string[] }): string | null;
  /**
   * A sentence with the names of the parts whose round faces are flat facets in a STEP file, or `null`.
   * It is about the file of `exportBytes("step", { part })`, and with `scene` about the one of `exportSceneBytes`.
   */
  facetedInStep(opts?: { part?: string; scene?: boolean; without?: readonly string[] }): string | null;
  /** What these files lose from the selected materials, or null. For a scene, `without` skips the named parts and copies. */
  materialNote(paths: readonly string[], opts?: { part?: string; scene?: boolean; without?: readonly string[] }): string | null;
  /** Render a studio PNG preview (`quad|front|back|right|left|top|iso`) of all named scene parts combined. */
  exportScenePngBytes(size?: number, view?: AlchemeshView | string): Uint8Array;
  /** Render a named view (`quad|front|back|right|left|top|iso`) PNG for a part or the full scene. */
  exportViewPngBytes(opts?: {
    part?: string;
    size?: number;
    view?: AlchemeshView | string;
    scene?: boolean;
    markRendered?: boolean;
    /** Write RGBA pixels on a transparent background. Defaults to false. */
    transparent?: boolean;
    /** Draw view names and quad dividers. Defaults to true. */
    labels?: boolean;
    /** Diagnostic render mode (`shaded|section|wire|scale`). Defaults to `"shaded"`. */
    mode?: "shaded" | "section" | "wire" | "scale" | string;
  }): Uint8Array;
  /** Record that the current scene revision has been visually rendered (e.g. after writing a PNG). */
  markRendered(): void;
  /** Render a 1200x900 dimensioned SVG blueprint of all named scene parts combined. */
  exportSceneSvg(): string;
  /** Compute topological & spatial invariants for the current or named part. */
  invariants(part?: string): AlchemeshInvariants;
  /** Compile (lazily cached) geometric features (planes, bores/bosses, symmetry, wall thickness). */
  features(part?: string): AlchemeshFeaturesResult;
  /** Release this session's memory from the WASM heap. */
  free(): void;
}

/** Loaded Alchemesh WebAssembly engine instance. */
export class AlchemeshEngine {
  constructor(instance: WebAssembly.Instance);
  /** Return the compact language reference or formal GBNF grammar. */
  spec(opts?: EngineSpecOptions): string;
  /** Return an on-demand domain spec (`deform|curves|uv|remesh|scene`). */
  specTopic(topic: string): string;
  /** Return the file formats this engine knows, in the order that lists show. */
  formats(): AlchemeshFormat[];
  /** Return the tools of the MCP server, as its answer to `tools/list` has them. */
  mcpTools(): { name: string; description: string; inputSchema: object }[];
  /** Limit the bytes and the faces that `load()` accepts, in the sessions created from now on. */
  setImportLimits(limits: { maxBytes?: number; maxFaces?: number }): void;
  /**
   * The limits for a program that works for strangers, in the sessions created from now on: 200,000 faces
   * in a part, and 32 MB in a file.
   */
  useServerLimits(): void;
  /** How many bytes a file can have now. */
  readonly maxFileBytes: number;
  /** Create a new stateful modeling session. */
  createSession(): AlchemeshSession;
}

/** Load and instantiate the Alchemesh WASM engine (cached by default). */
export function loadAlchemesh(wasmSource?: WasmSource, opts?: LoadAlchemeshOptions): Promise<AlchemeshEngine>;
/** One-shot helper: evaluate a script and return the parsed Observation. */
export function evalPipe(code: string, opts?: EvalOptions): Promise<AlchemeshObservation>;
/** Exports bytes only if no known Boolean shift occurred. Use a session to review approximations. */
export function exportMesh(
  code: string,
  format?: AlchemeshExportFormat,
  opts?: ExportOptions
): Promise<Uint8Array>;
/** One-shot helper: evaluate a script and render a 4-view studio PNG. */
export function renderPng(code: string, size?: number, opts?: ExportOptions): Promise<Uint8Array>;
/** One-shot helper: evaluate a script and render a 1200x900 dimensioned SVG blueprint string. */
export function drawSvg(code: string, opts?: ExportOptions): Promise<string>;
/** Return the compact language reference or formal GBNF grammar. */
export function getSpec(opts?: SpecOptions): Promise<string>;
/** Return an on-demand domain spec (`deform|curves|uv|remesh|scene`). */
export function getSpecTopic(topic: string, opts?: TopicOptions): Promise<string>;
