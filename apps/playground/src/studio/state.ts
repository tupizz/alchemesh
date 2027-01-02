/** What the page shows. The studio changes it and the panels read it. */
import type { ModelId } from "../agent/models.ts";
import type { ProviderId } from "../agent/providers.ts";
import type { Reference } from "../agent/reference.ts";
import type { ToolName } from "../agent/tools.ts";
import type { Work } from "../engine/engine.ts";
import type { Extent, Material, Part, Rounding, ScriptError, Trouble, Vec3 } from "../engine/types.ts";
import type { Worn } from "../language/person.ts";
import type { Field } from "../language/change.ts";
import type { SceneNumber } from "../language/numbers.ts";
import type { ProjectState } from "../projects/open-project.ts";
import type { NotKept } from "../projects/shelf.ts";
import type { Mode, Shading } from "../viewer/viewer.ts";
import type { VideoSetup } from "../video/setup.ts";
import type { CommandId } from "./commands.ts";
import type { Box } from "./place.ts";
import type { Problem } from "./problems.ts";
import type { RoomState } from "./together.ts";

export const PANELS = ["Chat", "Script", "Parts"] as const;
export type Panel = (typeof PANELS)[number];

export type Entry =
  /** `about` is the part that went along. It `startsAnew` when the model got nothing of what is above it. */
  | { id: string; kind: "person"; text: string; about: string | null; startsAnew?: boolean; pictures?: readonly Attached[]; /** How many an earlier visit sent. */ lost?: number }
  /** Stands before what the model does for the message above it. `seconds` is `null` until that ends. */
  | { id: string; kind: "work"; started: number; seconds: number | null }
  | { id: string; kind: "answer"; text: string }
  /** `started` is when the wait for it began, which can be long before its first word. `seconds` is `null` until the thinking ends. */
  | { id: string; kind: "thinking"; text: string; started: number; seconds: number | null }
  | { id: string; kind: "step"; tool: ToolName; input: unknown; state: "running" | "done" | "failed"; image: string | null; before: Scene; after: Scene | null; /** Which request of the model it came with. */ request: number; /** It was about the scene of before, because the script did not run. */ isEarlier: boolean; /** The agent beside the page that did it. Nobody has it for a step of the chat. */ by?: string; /** It took back a change of its own. */ isUndo?: boolean }
  /** The scene after an answer that changed it. */
  | { id: string; kind: "result"; image: string; /** The picture that it was made after. */ beside?: string }
  /** What the person should know, when nothing went wrong. */
  | { id: string; kind: "notice"; text: string }
  | ({ id: string; kind: "problem" } & Problem);

/** A picture beside a message. */
export interface Attached {
  id: string;
  url: string;
  /** `null` until it is ready for a model. */
  reference: Reference | null;
}

/** What a step can change. */
export interface Scene {
  script: string;
  parts: string[];
}

/** What made a face of the selected part. */
export interface ChosenPiece {
  /** Another one is chosen now, and its numbers are on their way. */
  isOld?: boolean;
  /** The step of the script. `null` when the part starts from something that is not a call. */
  step: string | null;
  /** Whether it is an edge of the part, and not a face. */
  isEdge: boolean;
  /** How many places that step makes alike. */
  alike: number;
  /** The numbers of the step. */
  fields: Field[];
  /** What else changes with a variable, in words. */
  also: ReadonlyMap<string, string>;
  /** Whether a person can take the side out or in. */
  pulls: boolean;
  /** How far the hand has it out. */
  pulled: number;
  /** How to round the edge that is chosen, or that the face rounds. `null` for other faces. */
  rounding: Rounding | null;
}

/** What the colour in the panel is about. */
export type CoatOn = "part" | "side" | "facing";

/** The colour of the parts that are chosen, or of the side that is. */
export interface CoatState {
  color: Vec3;
  /** What the list of materials calls it. `null` for one that is not there. */
  material: string | null;
  on: CoatOn;
  /** What it can be about. Empty when that is no question. */
  choices: { on: CoatOn; name: string }[];
  /** Whether the script has words for that. `null` until the engine knows. */
  can: boolean | null;
  /** The script gives these sides a colour of their own, and a person can take it away. */
  isOwn: boolean;
}

/** What the panel calls the sides of a part, and the words of a refusal too. */
export const SIDES = ["Width", "Depth", "Height"] as const;

/** A number that the shape cannot have. */
export interface Refusal {
  /** The field that the person changed. */
  label: string;
  words: string;
  /** Gives it a number that the engine takes. `null` when it takes none of those near it. */
  instead: { width: number; take: () => void } | null;
}

export interface State {
  /** False until the first scene is on the screen. */
  ready: boolean;
  parts: Part[];
  /** They are from before a change that arrives, or that did not run, and the script on the page is another one. */
  isEarlier: boolean;
  /** What the parts are made of while a colour for them is in the hand, by name. */
  dyed: ReadonlyMap<string, Material[]>;
  unit: string;
  warnings: string[];
  /** What the person has to know about the last file of this scene. */
  aboutFile: string | null;
  error: ScriptError | null;
  /** The images that the script asks for and this page does not have. Grey takes their place. */
  absent: string[];
  /** Why the last file for one of them is not it, for who has no conversation. */
  absentWhy: string | null;
  /** The image on the selected part, and how wide it is when that is a number. */
  image: { file: string; width: number | null } | null;
  /**
   * The page came with a link to a shared scene, which is not here yet. It is `late` when the person may want to leave,
   * and `tomorrow` when the day has no room for more shared scenes and the page waits for the next one.
   */
  opening: "soon" | "late" | "tomorrow" | null;
  /** What takes long enough to say so. */
  work: Work | null;
  /** Why the script has no scene, when nothing in it is wrong. */
  trouble: Trouble | null;
  /** The parts that the actions are about. */
  selection: readonly string[];
  /** The last of them, which the panels are about. */
  selected: string | null;
  /** One of them that no statement makes alone, so none of them can be changed by hand. */
  shared: string | null;
  /** The numbers and the words of the selected part. `null` when no statement makes it, so it cannot be changed. */
  fields: Field[] | null;
  /** The numbers of the whole scene, while no part is selected and this person can change it. */
  numbers: readonly SceneNumber[];
  /** The colours that the selected person wears. `null` for a part with one colour. */
  worn: Worn[] | null;
  /** How wide, deep and high the selected part is. `null` when nobody can change it by hand. */
  extent: (Pick<Extent, "size" | "can" | "also" | "ways"> & { isReady: boolean }) | null;
  /** What else changes with a value of a list or of a function, in words. */
  also: ReadonlyMap<string, string>;
  /** The face of the selected part that the numbers are about. `null` for the whole part. */
  piece: ChosenPiece | null;
  /** The last width, when the edge cannot have it. The script has the one of before. */
  refusal: Refusal | null;
  /** `null` when nobody can paint all that is chosen, and for an edge. */
  coat: CoatState | null;
  /** For a part from a file that does not say which way is up. */
  isYUp: boolean | null;
  /** What the file of the part does, and all that it can do. `null` for a part that does nothing. */
  clip: { now: string; all: readonly string[] } | null;
  hidden: ReadonlySet<string>;
  shading: Shading;
  /** `pose` is only for a person. Everything else moves with it. */
  tool: Mode;
  /** The selection is a person with handles. */
  canPose: boolean;
  /** `null` for a scene that stands still. The second of now changes with each frame, so it is not here. */
  time: { length: number; isPlaying: boolean } | null;
  /** The script writes keys that a person can see. */
  hasKeys: boolean;
  /** The person opened the sheet with them. */
  showsSheet: boolean;
  /** `null` when nobody makes a video. */
  video: VideoState | null;
  /** What the hand is doing in the 3D view, in words. */
  gesture: string | null;
  /** The point that the hand gives to a part of a person, as the script gets it. */
  reached: string | null;
  /** Why the hand cannot move what it drags. It goes away by itself. `who` has it, or nobody. */
  stuck: { who?: { name: string; color: string }; why: string } | null;
  canUndo: boolean;
  canRedo: boolean;
  log: Entry[];
  /** The conversation is the demo, which was written in advance. */
  scripted: boolean;
  /** The chosen demo has not arrived. Stop and the other projects are still within reach. */
  demoMissing: boolean;
  /** Something was said that a model can go on with. */
  spoken: boolean;
  /** The next message goes to another account or company than the ones before it. */
  moves: boolean;
  /** Those go too, to who is connected here. */
  along: boolean;
  /** The same for the account that the person connects next. Once they take that back, it stays so until they connect one. */
  alongNext: boolean;
  /** The pictures that go with the next message. */
  attached: readonly Attached[];
  /** Why one is not there. */
  attachProblem: string | null;
  /** How many pictures the model has that gets the next message. */
  shown: number;
  /** Somebody holds a file over the field of the message. */
  isAimed: boolean;
  /** An answer is arriving. */
  busy: boolean;
  /** When the model began what it does now, as `performance.now()` had it. */
  since: number;
  dollars: number;
  model: ModelId;
  /** Who answers with the person's own account. `null` leaves the free trial. */
  connection: ProviderId | null;
  /** The agent that works in this scene, as it calls itself. */
  linked: string | null;
  /** The step of the dialog that connects an account or an agent. */
  connecting: "ways" | "key" | "agent" | null;
  /** What the person gives to their agent, once the code in it works. */
  agentLine: string | null;
  /** The person took it, and an agent can come with it. */
  isAgentDue: boolean;
  connectProblem: string | null;
  /** Where the person signs in to OpenRouter, when it is ready. */
  openRouter: string | null;
  /** The site has shared scenes. */
  canInvite: boolean;
  /** The scene is shared with other people. */
  room: RoomState | null;
  /** What the search for actions starts with. `null` when it is closed. */
  searching: string | null;
  /** The part that is getting another name. */
  renaming: string | null;
  /** How the last action went that takes a moment. Its button says so for a while. */
  outcome: Outcome | null;
  /** The script is open beside the chat. On a phone each panel has a tab, and this says nothing. */
  showsScript: boolean;
  /** A panel that something asks for. Each time it is another object. */
  turn: { to: Panel } | null;
  /** The person asked for the invitation. */
  inviting: boolean;
  /** What is open here. `null` when this browser keeps no projects. */
  project: ProjectState | null;
  /** Why the last change is only in this page. */
  notKept: NotKept | null;
  /** The list of projects is open. */
  listing: "projects" | "versions" | null;
  /** The operation of the language where the cursor is. */
  operation: string | null;
  /** Where that operation is on the screen, while a person who asked reads what it does. */
  explained: Box | null;
  /** The script has a camera. */
  hasCamera: boolean;
  /** The view goes with that camera. */
  isThroughCamera: boolean;
}

/** The panel that makes a video. */
export interface VideoState {
  setup: VideoSetup;
  /** The names of the cameras of the script. `null` until they are known. */
  cameras: readonly string[] | null;
  /** Whether this browser can write such a file. `null` until it says so. */
  isPossible: boolean | null;
  /** From 0 to 1 while the video is being made. `null` before. */
  done: number | null;
  /** The last try gave no file. */
  hasFailed: boolean;
}

export interface Outcome {
  id: CommandId;
  state: "waiting" | "done" | "failed";
}

export const INITIAL: State = {
  ready: false,
  opening: null,
  parts: [],
  isEarlier: false,
  dyed: new Map(),
  unit: "m",
  warnings: [],
  aboutFile: null,
  error: null,
  absent: [],
  absentWhy: null,
  image: null,
  work: null,
  trouble: null,
  selection: [],
  selected: null,
  shared: null,
  fields: null,
  numbers: [],
  worn: null,
  extent: null,
  also: new Map(),
  piece: null,
  refusal: null,
  coat: null,
  isYUp: null,
  clip: null,
  hidden: new Set(),
  shading: "material",
  tool: "move",
  canPose: false,
  time: null,
  hasKeys: false,
  showsSheet: false,
  video: null,
  gesture: null,
  reached: null,
  stuck: null,
  canUndo: false,
  canRedo: false,
  log: [],
  scripted: false,
  demoMissing: false,
  spoken: false,
  moves: false,
  along: false,
  alongNext: true,
  attached: [],
  attachProblem: null,
  shown: 0,
  isAimed: false,
  busy: false,
  since: 0,
  dollars: 0,
  model: "claude-opus-5-6",
  connection: null,
  linked: null,
  connecting: null,
  agentLine: null,
  isAgentDue: false,
  connectProblem: null,
  openRouter: null,
  canInvite: false,
  room: null,
  searching: null,
  renaming: null,
  outcome: null,
  showsScript: false,
  turn: null,
  inviting: false,
  project: null,
  notKept: null,
  listing: null,
  operation: null,
  explained: null,
  hasCamera: false,
  isThroughCamera: false,
};

/** A message can go to the model now. */
export const canAsk = ({ busy, opening, room }: State): boolean => !busy && !opening && (room?.canEdit ?? true);
