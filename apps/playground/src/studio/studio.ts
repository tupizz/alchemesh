/** Joins the script, the engine, the 3D view and the conversation. The panels read its state. */
import { wornBy } from "../language/person.ts";
import { toLinear, toWritten } from "./color.ts";
import { isKeptOpen, keepOpen } from "./aside.ts";
import { describeProject, linkProject, keepLast, LONGEST, type Made, callerOf, type Request as EditorRequest, returning, SEEN, stepsOf, type Told } from "./local-mcp.ts";
import { Agent, AgentError, type AgentEvent, type Workspace } from "../agent/agent.ts";
import { base64, fromBase64 } from "../agent/base64.ts";
import { isEdit, VIEWS } from "../agent/tools.ts";
import type { Before, Scene as Ran } from "../agent/conversation.ts";
import { type Asked, Recorder, toFile } from "../agent/record.ts";
import { type ModelId, modelOf } from "../agent/models.ts";
import { recent } from "../agent/prompt.ts";
import { ALL_REFERENCES, TRIAL_REFERENCES } from "../agent/reference.ts";
import { demoLine, type Line, loadClient, PROVIDERS, trialLine } from "../agent/providers.ts";
import { replay } from "../agent/replay.ts";
import type { Demo } from "../demo/demo.ts";
import type { Listed } from "../demo/demos.ts";
import { persist, tryLater, unlessStopped, untilDelivered } from "../arrival.ts";
import { nextDay } from "../next-day.ts";
import { apart, copyAt, gather, instantApart, placesApart, wholeOf } from "../engine/chosen.ts";
import { Engine } from "../engine/engine.ts";
import { Joints } from "../engine/joints.ts";
import { hasCamera, type ScriptCamera } from "../engine/cameras.ts";
import { Movement } from "../engine/movement.ts";
import { ACCEPTED, kindOf, LARGEST_FILE, missingFrom, nameFor, type ShapeKind, TOO_LARGE } from "../files/files.ts";
import { KeptFiles } from "../files/kept.ts";
import { showsPaint, sidesOf } from "../files/image.ts";
import { isPicture, PICTURES, toReference } from "../files/reference.ts";
import { around, type Dropped, IN_A_METRE, write as lineFor, writePlate } from "../files/lines.ts";
import { readTable, type Rows, writeTable } from "../files/table.ts";
import { whole } from "../files/gltf.ts";
import { hasSides } from "../engine/sides.ts";
import type { Picture, Aimed, Box, Coated, Extent, Format, Limb, Material, Points, Rig, RunResult, ScriptError, Side, Sight, Sized, Spot, ToldFile, Vec3, View } from "../engine/types.ts";
import { another, type Change, clipIn, type Field, fields, fieldsOfCopy, find, isYUp, makerOf, patternOf, readsOf, setOf, splice, steps, stepsOf as stagesOf, write } from "../language/change.ts";
import { merge, place } from "../language/merge.ts";
import { type Ended, isOffered, LIMITS as PAIRING } from "../pairing/limits.ts";
import { askFor, whyEnded } from "../pairing/words.ts";
import { findNumber, numbersOf, type SceneNumber } from "../language/numbers.ts";
import { coatOf, materialOf, nameOfColor } from "../language/coat.ts";
import { differences } from "../language/diff.ts";
import { copiedFrom, imageOn, paintImage } from "../language/image.ts";
import { hasKeys } from "../language/keys.ts";
import { materialNamed } from "../language/material.ts";
import { describe, type Operations, type Row } from "../language/operations.ts";
import { heightOf, isPerson, straight } from "../language/shape.ts";
import { baseOf, COPIES, copyIn, isSet, numberAt } from "../language/copies.ts";
import { placeIn } from "../language/one-copy.ts";
import { add, carry, copy as copyParts, isJointed, remove, rename, type Shape, spotFor } from "../language/parts.ts";
import { replaceOnce } from "../language/replace.ts";
import { runnablePrefix, type Statement, statements } from "../language/statements.ts";
import type { OpenProject } from "../projects/open-project.ts";
import { addressOf, LAMP, type Start, type Wanted } from "../projects/start.ts";
import type { NotKept, Played, Remembered, Shelf } from "../projects/shelf.ts";
import type { Version } from "../projects/versions.ts";
import { TRIAL_MODEL } from "../trial/model.ts";
import { type Key, toHash } from "../room/key.ts";
import { Closed, LIMITS } from "../room/protocol.ts";
import { type Mode, nameOf, type Piece, type Shading, Viewer } from "../viewer/viewer.ts";
import { count, startCounting } from "../visits/count.ts";
import { Built, type Stays } from "./built.ts";
import { copy } from "./clipboard.ts";
import { closed, type CommandId, COMMANDS, untouchable } from "./commands.ts";
import { type Connection, keep, keptConnection } from "./connection.ts";
import { ScriptDocument } from "./document.ts";
import { Calculation, forgive, hasFallen } from "./fallen.ts";
import { type Desk, KeyHand } from "./key-hand.ts";
import { develop, EARLIER, look } from "./look.ts";
import { toShow } from "./materials.ts";
import { type SignIn, signIn } from "./openrouter.ts";
import { explain, explainLostFile } from "./problems.ts";
import { aspectOf, framesIn, sizeOf, type VideoSetup } from "../video/setup.ts";
import { canWrite } from "../video/support.ts";
import { isLink, type Seen, toLink } from "./share.ts";
import { type Attached, canAsk, type CoatOn, type Entry, INITIAL, type Outcome, type Scene, SIDES, type State, type VideoState } from "./state.ts";
import type { RoomHost, Together } from "./together.ts";

/** Where the stylesheet gives each panel a tab. */
const TABS = "(max-width: 820px), (max-width: 960px) and (max-height: 480px)";
const TYPING_MS = 90;
/** An agent waits this long for a hand to let go. Its own side gives up after 30 seconds. */
const MCP_READY_MS = 25_000;

/** A part that gets another length, and what the panel says about it in the meantime. */
interface Sizing {
  /** The measures of before. */
  measured: State["extent"];
  /** Those in the panel. */
  shown: State["extent"];
  side?: Side;
  /** A hand that has the number: the last length that the part got, and the one where it stopped, with what the hand asked for there. */
  drag?: { before: string; last: Sized | null; end: (Sized & { asked: number }) | null } | null;
}

const FALLEN = "The page closed while it calculated this script, so it did not start by itself. Change the script, or choose Calculate again.";

const withSide = (extent: NonNullable<State["extent"]>, side: Side, length: number): NonNullable<State["extent"]> => ({ ...extent, size: extent.size.map((was, k) => (k === side ? length : was)) as Vec3 });
/** While many files arrive, the scene is calculated this often. */
const SHOW_MS = 1000;
/** Long enough to read why a part does not move, after the hand let go. */
const STUCK_MS = 4000;
/** An error that disappears while the person is still typing is noise. */
const ERROR_MS = 450;
/** How long the server may take to delete a shared scene. */
const DELETE_MS = 5000;
/** How long whoever makes a shared scene waits to be in it, and how long a friend waits before the page offers a way out. */
const JOIN_MS = 10_000;
/** Safari takes at most 100 new addresses in half a minute. */
const SETTLE_MS = 400;
/** A scene that stays this long gets its picture in the list. */
const PICTURE_MS = 1500;
/** How long a button says how its action went. */
const OUTCOME_MS = 1800;
/** The browser draws at least one frame in it. */
const BREATH_MS = 50;
/** The lines that a broken answer left show by then whether they run. A slow one goes on without the person. */
const ENDING_MS = 1000;
/** What goes with a hand is worth showing when it comes ten times in a second. */
const LEAD_MS = 100;
/** A person needs more time than a joint, and nothing moves without it. */
const SLOW_BEND_MS = 400;
/** The account of the free messages. */
const TRIAL = "trial";
const listed = (parts: readonly string[]): string => (parts.length > 3 ? `${parts.slice(0, 2).join(", ")} and ${parts.length - 2} more` : parts.join(", "));
const nameParts = (parts: readonly string[]): string | null => parts.join(", ") || null;
const DEMO_PACE = { characters: 7, every: 22, pause: 420, rest: 1600 };

function save(file: Blob, ending: string, name = "alchemesh"): void {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: `${name}.${ending}` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

type Paint = Change & { kind: "color" | "wear"; color: Vec3 };
/** Colours that few scenes have, and that the engine gives back as they are. */
const TRIALS: Vec3[] = [[1, 0, 1], [0, 1, 1], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 0], [1, 1, 1]];

/** A colour that a hand drags. */
interface Brush {
  /** What gets it. */
  about: string;
  /** As the script has it. */
  color: Vec3;
  /** The script with another colour there. */
  write: (color: Vec3) => string | null;
  /** The question to the engine that is still open. */
  asked: object | null;
  /** The materials of the parts that change with it, or "scene" when each tone needs a new scene. `null` until the engine said it. */
  dyed: Map<string, Material[]> | "scene" | null;
  /** What the engine painted them with. */
  trial?: Vec3;
}

/** What a person sends. */
interface Message {
  text: string;
  pictures: readonly Attached[];
}

const toUrl = ({ type, bytes }: Picture) => URL.createObjectURL(new Blob([bytes], { type }));

/** The target of a joint, while it is in the hand. */
interface Lead {
  joint: string;
  /** The last place that the joint reached */
  at: Vec3 | null;
  words: string;
  isFar: boolean;
  /** What goes with it, apart from what the joints move */
  others: string[];
  isAsking: boolean;
  /** How many scenes in a row took too long */
  slow: number;
}

/** A hand, a foot, the hips or the head of a person, while it is in the hand. */
interface Bending {
  part: string;
  limb: Limb;
  /** The newest place of the hand */
  at: Vec3;
  isAsking: boolean;
  slow: number;
  /** Only a new scene can show how they bend. */
  needsScene: boolean;
  /** What is on the screen: the body for this place, in this script. */
  seen: { at: Vec3; script: string } | null;
}

/** The point of a head is between the ears. Its handle is over it, so that the face stays in sight. In metres. */
const OVER_HEAD = 0.15;

/** The face that the person chose. */
interface Chosen {
  piece: Piece;
  /** The step that made it, and what that step looks like without its numbers. `null` until the engine finds it. */
  made: { step: number; pattern: string } | null;
}

/** Whether it is a variable, and not an item of a list. */
const isName = (written: string) => /^\w+$/.test(written);

/** A file that is in the script now, with the part that it became. A table fills nothing. */
interface Taken {
  name: string;
  part: string;
  fills: Box | null;
  isYUp?: boolean;
  /** It is an image, and the part was there before. */
  isOn?: boolean;
}

/** Where an image goes: on a part or on the chosen face of it, or `null` for a place of its own. `"beside"` is one too, for what no image may cover. */
type ImageSpot = { part: string; piece: Piece | null } | "beside" | null;
/** How the words start that say so. */
export const ON = "Put on ";

/** The width that a change gives to an edge. */
const widthIn = (change: Change): number | null =>
  change.kind === "round" ? change.width : change.kind === "number" && change.field.step === "bevel" && change.field.label === "width" ? change.value : null;
const withWidth = (change: Change, width: number): Change => (change.kind === "round" ? { ...change, width } : ({ ...change, value: width } as Change));
const saidOf = (result: RunResult | null): readonly string[] => (!result ? [] : result.ok ? result.warnings : [result.message]);

/** What became of a change by hand. After `refused` the hand can try again, and after `over` the rest of its gesture is about nothing. */
export type Answer = "written" | "refused" | "over";

export class Studio {
  readonly document: ScriptDocument;
  /** The hand of the sheet with the keys. */
  readonly keys: KeyHand;
  /** The materials of each geometry on the screen, by its id. */
  materials = new Map<string, Material[]>();
  #state: State = INITIAL;
  #listeners = new Set<() => void>();
  #engine = new Engine(
    (work) => this.#set({ work }),
    // Something else asked for it, and the scene had given up.
    () => this.#state.trouble === "missing" && !this.#arriving && this.calculate(),
    (file, why) => {
      this.#files.delete(file);
      this.#refuse(`${file}: ${why.replace(/\.$/, "")}. The page had to let go of it.`);
    },
  );
  #viewer: Viewer | null = null;
  #agent: Agent;
  /** All that happened in the conversation, for its file. */
  #recorder = this.#newRecorder();
  /** Every key that this page had, so that none of them gets into that file. */
  #keys = new Set<string>();
  /** What an earlier visit said, whose steps nobody has. */
  #earlier: Remembered["said"] = [];
  /** The last scene that ran whole. */
  #ran: Ran | null = null;
  #abort: AbortController | null = null;
  /** The message that waits for a connection. */
  #pendingMessage: Message | null = null;
  #connection: Connection | null;
  /** Who has the conversation of the agent. */
  #spokenTo: string | null = null;
  #signIn: Promise<SignIn> | null = null;
  /** Until the site says that it has none. */
  #hasTrial = true;
  #demo: Listed | null = null;
  #turn = 0;
  #rows: Row[];
  #operations: Operations;
  /** The kind of tool call that is arriving now. The document keeps what was there before it. */
  #arriving: "script" | "edit" | null = null;
  #together: Together | null = null;
  /** The room to go into before there is anything to show. */
  #invited: Key | null;
  #isInviting = false;
  /** The room of an invitation that failed. Nobody has its link, so the next one can take it. */
  #unused: Key | null = null;
  #settling = 0;
  /** The copies that are in the hand. Taking the gesture back takes them back as well. */
  #copying: { from: readonly string[]; names: string[] } | null = null;
  /** The scene that the hand moves its parts in, since somebody else changed it, and the names of those parts there. */
  #underHand: { script: string; names: readonly string[] } | null = null;
  /** The keys that came while the copies were on their way to the hand. */
  #early: string[] | null = null;
  /** The person put another scene in the place of the last one, and it is not on the screen yet. */
  #isAnother = false;
  /** The script names a file that is not here, so its scene comes later. */
  #isWaiting = false;
  #project: OpenProject | null = null;
  readonly shelf: Shelf | null;
  /** This page opened before the browser gave it the projects. */
  readonly #wasLate: boolean;
  #go: (wanted: Wanted) => void;
  /** What the script can load. */
  #files = new Map<string, Uint8Array>();
  /** What the files of the scene that move can do, by their geometry. */
  #clips = new Map<string, readonly string[]>();
  #read = new WeakMap<Uint8Array, Rows>();
  /** What each project of this page can load. */
  readonly kept: KeptFiles;
  /** Resolves when the files that somebody dropped before are in the scene. */
  #taking = Promise.resolve();
  /** What the measures in the panel are about. */
  #measured: { part: string; script: string | null } | null = null;
  /** The side in the hand. `last` is the script of the furthest place that it could go to, and `by` the newest place. A number that somebody types has `isDragged` false. */
  #pulling: { before: string; part: string; spot: Promise<Spot | null>; by: number; last: string | null; isDragged: boolean } | null = null;
  /** The last length that a person asked for, until the engine has the script for it. */
  #sizing: Sizing | null = null;
  /** The joints of the scene on the screen. */
  #rig: Rig | null = null;
  #lead: Lead | null = null;
  #bending: Bending | null = null;
  /** The part whose points the handles have. */
  #posed: string | null = null;
  #chosen: Chosen | null = null;
  /** The scene as the script makes it, and the chosen copies, which `#state.parts` has as parts of their own. */
  #whole: Extract<RunResult, { ok: true }> | null = null;
  #apart: readonly string[] = [];
  /** The colour of the chosen face and the way that it looks, in the scene where it was found. The next scene has other faces. */
  #face: { color: Vec3 | null; name: string | null; way: string | null } = { color: null, name: null, way: null };
  /** What a script calls the chosen side alone. It is about that script and no other. */
  #side: { script: string; coated: Coated | null } | null = null;
  /** A colour that came before the engine knew where it goes. */
  #waiting: { color: Vec3 | null; moment: "preview" | "keep"; name?: string | null } | null = null;
  /** What was chosen in each script since the last click, for undo and redo. */
  #choices = new Map<string, Chosen>();
  /** The script that rounds the chosen edge, and its new step. The round is a face. */
  #rounded: { script: string; made: NonNullable<Chosen["made"]> } | null = null;
  /** The script with the target that is in the hand, which is not in the text yet. */
  #ahead: string | null = null;
  /** Resolves when the targets that the hand let go of are in the script. */
  #aiming = Promise.resolve();
  /** Those that are not there yet. One that was taken back leaves this list, and is never written. */
  #aims: object[] = [];
  /** A side or a length that a person let go of waits for the engine, and is not a step to undo yet. */
  #isUnwritten = false;
  #typing = 0;
  #unstuck = 0;
  #lateError = 0;
  #latePicture = 0;
  /** The page knows what the operations do. */
  #isTaught = false;
  /** How whoever made the link saw the scene, until the first one is there. */
  #seen: Seen | null = null;
  /** The first scene came with a link. */
  #isLinked: boolean;
  #videoSetup: VideoSetup = { shape: "16:9", lines: 720, rate: 24, look: "shown", camera: null };
  /** The cameras of the scene, while somebody looks through one or makes a video. */
  #cameras: ScriptCamera[] = [];
  /** Ends the video that is being made. */
  #filming: AbortController | null = null;
  #entry = 0;
  #disposed = false;

  /** `go` opens another project, in another studio, which goes on with the account and the model of `before`. */
  constructor({ script, problem, seen, invited, project, shelf, isLate, notKept, demo, isLinked = false }: Start, rows: Row[], go: (wanted: Wanted) => void, before: Studio | null) {
    this.#invited = invited;
    this.#seen = seen;
    this.#isLinked = isLinked;
    this.shelf = shelf;
    this.#wasLate = isLate;
    this.kept = before?.kept ?? new KeptFiles();
    this.#go = go;
    this.#rows = rows;
    this.#connection = before ? before.#connection : keptConnection();
    if (this.#connection) this.#keys.add(this.#connection.key);
    this.#hasTrial = before ? before.#hasTrial : true;
    this.#operations = describe(rows, "");
    this.keys = new KeyHand(this.#desk());
    this.document = new ScriptDocument(invited ? "" : script, {
      typed: (isAll) => this.#editedByHand(isAll, true),
      restored: (isAll) => {
        this.#editedByHand(isAll, false);
        // The hand can take a number again before the scene is there.
        this.#set({ numbers: this.#numbersWith(this.#state.selected) });
        this.keys.hear(this.document.text);
      },
      cursor: (at) => this.#selectAt(at),
      undoes: () => this.takeBackUnwritten(),
      changed: (changes) => {
        this.#together?.wrote(changes);
        if (!this.#isInviting) return;
        clearTimeout(this.#settling);
        this.#settling = window.setTimeout(() => void this.#keepInAddress(), SETTLE_MS);
      },
      held: (isHeld) => this.#together?.hold(isHeld),
      focused: (range) => {
        this.#together?.focused(range);
        if (range) this.#noteOperation();
      },
    });
    this.#agent = this.#newAgent();
    this.#set({ connection: this.#connection?.provider ?? null, opening: invited && "soon", model: before?.state.model ?? this.#state.model, notKept, showsScript: isKeptOpen("script") });
    if (project) {
      this.#use(project);
      this.#engine.bring(this.#files);
      const resume = !isLate && (!before || before.#wasLate) && !invited && returning(project.state.id);
      if (resume) {
        if (resume.selected) this.#choose([resume.selected], false);
        this.#link(resume.ticket, project);
      }
    }
    if (problem) this.#log({ kind: "problem", text: problem, fix: null });
    this.#demo = demo ?? null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Wait for a choice or a conversation to end. A newer request cancels the wait. */
  #when(ready: () => boolean, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        unsubscribe();
        signal.removeEventListener("abort", done);
        resolve();
      };
      const unsubscribe = this.subscribe(() => ready() && done());
      if (signal.aborted || ready()) done();
      else signal.addEventListener("abort", done, { once: true });
    });
  }

  get state(): State {
    return this.#state;
  }

  get viewer(): Viewer | null {
    return this.#viewer;
  }

  get operations(): Operations {
    return this.#operations;
  }

  open(container: HTMLElement, turned: (rotation: number[]) => void, ticked: (second: number) => void): void {
    this.#viewer = new Viewer(container, {
      picked: (part, adds, piece, copy) => {
        if (!piece) return this.select(this.#copyUnder(part, adds, copy) ?? part, true, adds);
        void this.#chooseFace(piece);
      },
      turned: (rotation) => {
        turned(rotation);
        this.#together?.show({ pose: this.#viewer?.pose ?? null });
      },
      pointed: (pointer) => this.#together?.show({ pointer }),
      ticked: (second) => {
        ticked(second);
        this.keys.ticked?.(second);
      },
      steered: () => {
        if (this.#together?.following) this.#together.follow(null);
        // Whoever moves the camera wants to see what it sees.
        if (this.#state.video?.setup.camera) this.setVideo({ camera: null });
        this.lookThroughCamera(false);
      },
      grabbed: (motion, words) => {
        this.#set({ gesture: words });
        if (motion?.kind === "turn" || motion?.kind === "scale") this.#noteSize(motion.kind === "turn" ? [motion.factor, motion.factor, motion.factor] : motion.by);
        if (motion?.kind === "pull") void this.pull(motion.by, "preview");
        else if (motion) this.change(motion, "preview");
        this.#noteHistory();
      },
      dropped: (motion) => {
        // The next gesture can have other parts, and a scene for this one can still come.
        this.#underHand = null;
        this.#set({ gesture: null, reached: null });
        const lead = this.#lead ?? this.#bending;
        if (this.#bending) this.#straighten();
        this.#lead = this.#bending = null;
        if (lead && this.#ahead !== null) {
          this.#ahead = null;
          return void this.#run(this.document.text);
        }
        if (!motion) return this.cancelChange();
        count("moved");
        // The panel has the new size already, and the script gets it now.
        this.#sizing = null;
        if (motion.kind === "pull") void this.pull(motion.by, "keep");
        else this.change(motion, "keep");
      },
      refuses: () => {
        const held = this.#heldByJoint(this.#state.selection);
        const why = untouchable(this.#state) ?? (held ? `A joint holds ${held}` : null);
        clearTimeout(this.#unstuck);
        this.#set({ stuck: why === null ? null : { why } });
        return why !== null;
      },
      // On a slow computer, or with a slow hand, a drag alone can take longer than the words are there.
      released: () => {
        if (this.#state.stuck) this.#sayStuck(this.#state.stuck);
      },
      aiming: (joint, at, words) => {
        const lead = (this.#lead ??= { joint, at, words, isFar: false, others: [], isAsking: false, slow: 0 });
        lead.at = at ?? lead.at;
        lead.words = words;
        lead.isFar = at === null;
        this.#sayLead(lead);
        if (at) void this.#takeAlong(lead);
      },
      aimed: (joint, at) => {
        this.#underHand = this.#lead = null;
        this.#set({ gesture: null });
        count("moved");
        this.#writePoint((script) => this.#engine.aim(script, joint, at));
      },
      posing: (limb, at) => {
        const part = this.#state.selected;
        if (!part) return;
        const taken = (this.#bending ??= { part, limb: limb as Limb, at, isAsking: false, slow: 0, needsScene: false, seen: null });
        taken.at = this.#underHandle(limb, at);
        if (this.#state.gesture === null) this.#set({ gesture: nameOf(limb) });
        void this.#bend(taken);
      },
      posed: (limb, over) => {
        const { selected: part } = this.#state;
        const at = this.#underHandle(limb, over);
        this.#underHand = this.#bending = null;
        this.#set({ gesture: null, reached: null });
        if (!part) return;
        count("moved");
        this.#writePoint((script) => this.#engine.put(script, part, limb as Limb, at));
      },
    });
    if (this.#invited) void this.#open(this.#invited);
    else this.#runFirst();
    if (this.#demo) void this.#play(this.#demo);
  }

  dispose(): void {
    this.disconnectMcp();
    this.#disposed = true;
    this.#filming?.abort();
    this.#roomCheck.abort();
    this.#abort?.abort();
    void this.#signIn?.then(({ leave }) => leave());
    this.#together?.leave();
    clearTimeout(this.#typing);
    clearTimeout(this.#unstuck);
    clearTimeout(this.#lateError);
    clearTimeout(this.#latePicture);
    this.#forgetUnkept();
    void this.#project?.leave();
    this.#onReturn?.abort();
    this.#engine.dispose();
    this.#calculation.dispose();
    this.#viewer?.dispose();
    this.document.view.destroy();
  }

  // Actions

  /** Brings the script into sight, at one of its lines or where the selected parts are. */
  showScript(line: number | null = null): void {
    keepOpen("script", true);
    this.#set({ showsScript: true, turn: { to: "Script" } });
    // The panel gets its size with the next frame.
    requestAnimationFrame(() => {
      if (this.#disposed) return;
      if (line) this.document.goTo(line);
      else this.document.revealParts();
    });
  }

  toggleScript(): void {
    // With tabs, the one of the script only opens.
    if (!this.#state.showsScript || matchMedia(TABS).matches) return this.showScript();
    keepOpen("script", false);
    this.document.view.contentDOM.blur();
    this.#set({ showsScript: false });
  }

  /** Does what a button or the search asks for, and keeps how it went. */
  perform(id: CommandId): void {
    const { blocked, run } = COMMANDS[id];
    if (blocked?.(this.#state)) return;
    const work = run(this);
    if (work) void this.#tell(id, work);
  }

  async #tell(id: CommandId, work: Promise<boolean>): Promise<void> {
    const waiting: Outcome = { id, state: "waiting" };
    this.#set({ outcome: waiting });
    const isDone = await work.catch(() => false);
    if (this.#state.outcome !== waiting) return;
    const outcome: Outcome = { id, state: isDone ? "done" : "failed" };
    this.#set({ outcome });
    setTimeout(() => this.#state.outcome === outcome && this.#set({ outcome: null }), OUTCOME_MS);
  }

  /** Opens the search with these words in it. `null` closes it. */
  search(words: string | null): void {
    this.#set({ searching: words });
  }

  showInvitation(isOpen: boolean): void {
    this.#set({ inviting: isOpen });
  }

  /** Shows what the operation at the cursor does. */
  explain(isOpen: boolean): void {
    if (isOpen || this.#state.explained) this.#set({ explained: isOpen ? (this.document.boxOfCall()) : null });
  }

  // Projects

  /** Shows the projects, or the versions of this one. */
  list(listing: State["listing"]): void {
    this.#set({ listing });
    // The one that was open here is deleted.
    if (!listing && this.#project?.isDropped) this.go(null);
  }

  /** Opens another project in this tab. `null` is the last one that changed. */
  go(wanted: Wanted): void {
    if (this.#state.demoMissing) this.stop();
    this.disconnectMcp();
    void this.paint().then(() => this.#go(wanted));
  }

  /** Whoever is here looks at the first scene, and did nothing with it. */
  get isUntouched(): boolean {
    const { log, busy, gesture, connecting } = this.#state;
    return !this.#project?.isKept && !log.length && !busy && !gesture && !connecting && !this.#demo && !location.hash;
  }

  /** The browser gave the projects after the page had started, or refused to. This page goes on with what it has. */
  hearShelf(refused: NotKept | null): void {
    if (refused === "newer") this.#set({ notKept: refused });
    if (refused) return;
    this.#project?.said();
    // There was no place for it when the scene came.
    this.#paintLater();
  }

  /** Says something that the person should know. */
  tell(text: string): void {
    this.#log({ kind: "notice", text });
  }

  /** What the list may change of the project that is open. */
  get project(): OpenProject | null {
    return this.#project;
  }

  #use(project: OpenProject): void {
    this.#forgetUnkept();
    this.#project = project;
    this.#bringFiles(project);
    // Without the others there is nothing to list.
    project.said = () => this.#set({ project: this.shelf?.projects.isHere ? project.state : null, notKept: project.notKept });
    project.filled = async (files) => {
      const isOpen = () => !this.#disposed && this.#project === project;
      // Another studio can have the project by now. It shares these files, and would take them for its own.
      if (!isOpen()) return;
      this.#bringFiles(project);
      for (const [name, bytes] of files) await this.#engine.give(name, bytes).catch(() => {});
      if (!isOpen()) return;
      if (!this.#state.busy && !this.#state.gesture) this.#runFirst();
    };
    project.leaving = () => this.#project === project && this.#together?.sayRest();
    project.parted = (name) => {
      this.disconnectMcp();
      this.#bringFiles(project);
      this.#log({ kind: "notice", text: `Another tab changed this project. What you have here is now “${name}”.` });
    };
    project.unfiled = (name, why) => {
      const text = why === "late" ? `${name} is not saved yet. If you reload now, the page asks for it again.` : `This browser ${why === "full" ? "has no space for" : "did not keep"} ${name}. After a reload the page asks for it again.`;
      this.#log({ kind: "problem", text, fix: null });
    };
    project.said();
    if (!project.conversation) return;
    const { said, about, recipient } = project.conversation;
    [this.#agent, this.#spokenTo] = [this.#newAgent({ said, about }), recipient];
    this.#earlier = said;
    for (const { who, text, about = [], pictures: lost } of said) this.#log(who === "person" ? { kind: "person", text, about: nameParts(about), lost } : { kind: who === "model" ? "answer" : "notice", text });
    this.#noteSpoken();
  }

  /** The disk knows best, because another tab can have had the project since. */
  #bringFiles(project: OpenProject): void {
    const files = this.kept.open(project.state.id, this.#files);
    for (const [name, bytes] of project.files) files.set(name, bytes);
    project.files = this.#files = files;
  }

  /** Nobody can open a project again that is not in the list. */
  #forgetUnkept(): void {
    if (this.#project && !this.#project.isKept) this.kept.forget(this.#project.state.id);
  }

  /** The browser kept this page for its back button. Another one may have gone on with the project. */
  async comeBack(): Promise<void> {
    const project = this.#project;
    if (project && !(await project.isCurrent())) this.#go({ id: project.state.id });
  }

  /** Somebody at this page changed the scene, so it is theirs to keep. */
  #keep(demo: Played | null = this.#played): void {
    if (!this.#project) return;
    this.#project.keep({ script: this.document.settled, ...(!this.#together && { room: null }), ...(demo && { demo }) });
    // The link in the address has the scene from before the change.
    if (isLink(location.hash)) history.replaceState(null, "", addressOf(null));
  }

  /** What the demo that plays now has written. */
  get #played(): Played | null {
    return this.#demo && this.#state.scripted && this.#state.busy ? { id: this.#demo.id, script: this.document.settled } : null;
  }

  /** Gives the list a picture of this project as it is now. The photo is taken at once, before anything else can change the scene. */
  async paint(script = this.document.settled): Promise<void> {
    clearTimeout(this.#latePicture);
    if (!this.#project?.needsPicture || this.#drawn !== script) return;
    const photo = this.#viewer?.photograph("iso", null, false);
    if (!photo) return;
    const isWhole = !this.#state.absent.length;
    const picture = await develop(this.#viewer!, photo.canvas);
    if (picture) await this.#project.paint(new Blob([picture.bytes], { type: picture.type }), script, isWhole);
  }

  /** Once the scene stays as it is. */
  #paintLater(): void {
    clearTimeout(this.#latePicture);
    this.#latePicture = window.setTimeout(() => !this.#state.busy && whenIdle(() => void this.#rest()), PICTURE_MS);
  }

  async #rest(): Promise<void> {
    await this.paint();
    const { busy, gesture } = this.#state;
    if (this.#isWhole && !busy && !gesture && this.#project?.needsVersion) void this.#keepVersion();
  }

  /** The scene on the screen is all that the script makes. */
  get #isWhole(): boolean {
    return !this.#disposed && this.#isCurrent && this.document.text === this.document.settled && !this.#state.absent.length;
  }

  /** The last script that the engine did not take. */
  #broken: string | null = null;

  /** Keeps a scene that something else may take the place of. */
  #keepVersion(script = this.document.settled): Promise<void> {
    return this.#project?.keepVersion(script, script === this.#broken, this.paint(script)) ?? Promise.resolve();
  }

  /** The versions of this project, with the scene of now among them when it works. Fails when this browser does not give them. */
  async versions(): Promise<Version[]> {
    if (!this.#project?.isKept || !this.shelf) return [];
    if (this.#isWhole) await this.#keepVersion();
    return this.shelf.versions(this.#project.state.id);
  }

  /** Puts an earlier scene in the place of the one of now, as one step to undo. The one of now becomes a version. */
  async goBack({ script }: Version): Promise<void> {
    if (missingFrom(script, this.#files).length) await this.#bringAll();
    if (this.#disposed || closed(this.#state)) return;
    this.cancelChange();
    if (script === this.document.settled) return;
    // Nothing waits between the two, so what a friend writes is in the version or comes on top of the new scene.
    void this.#keepVersion();
    this.#keepInView();
    await this.#write(script, this.#state.selection, false);
  }

  /** The next scene may be much larger or smaller. Whoever looks through the eyes of a friend stays with them. */
  #keepInView(): void {
    this.#viewer?.follow((this.#together?.following ?? null) === null ? "most" : "nothing");
  }

  /** Brings the files of the project that its script does not name now. */
  async #bringAll(): Promise<void> {
    const files = await this.#project?.allFiles();
    for (const [name, bytes] of files ?? []) {
      if (this.#files.has(name)) continue;
      this.#files.set(name, bytes);
      await this.#engine.give(name, bytes).catch(() => {});
    }
  }

  #unlink: (() => void) | null = null;

  disconnectMcp(): void {
    this.#unlink?.();
    this.#unlink = null;
    if (this.#state.linked || this.#state.agentLine) this.#set({ linked: null, agentLine: null, isAgentDue: false });
  }

  get canConnectMcp(): boolean {
    return !!this.#project?.isKept && this.#isMine;
  }

  /** Whether the person can let an agent of theirs into this scene. */
  get canPair(): boolean {
    return isOffered(location.host) && this.#isMine;
  }

  get #isMine(): boolean {
    return !!this.#project && !!this.shelf?.projects.isHere && !this.#project.room && !this.#pendingMessage && !this.#state.notKept && !this.#invited && !this.#together;
  }

  async connectMcp(file: File): Promise<void> {
    const project = this.#project;
    if (!project || this.#disposed) return;
    try {
      if (!file.name.endsWith(".alchemesh-link") || file.size > 128) throw Error("Choose the .alchemesh-link file from the MCP session.");
      const text = await file.text();
      if (this.#disposed || this.#project !== project || !this.#state.connecting) return;
      if (!text.startsWith("alchemesh:") || !this.canConnectMcp)
        throw Error("Choose a saved local project and its MCP link.");
      this.#link(text.slice("alchemesh:".length), project);
    } catch (error) {
      this.#set({ connectProblem: (error as Error).message });
    }
  }

  #link(ticket: string, project: OpenProject): void {
    this.#forgetAgent();
    const id = project.state.id;
    const live = () => this.#unlink === unlink && this.#isStill(project, id);
    const unlink: () => void = linkProject(ticket, id, () => this.#state.selected,
      request => this.#fromMcp(request, project, live), connected => {
        if (connected && live()) return this.#set({ linked: "MCP", connecting: null, connectProblem: null });
        this.disconnectMcp();
        const message = "MCP disconnected. Restart the local MCP session and choose its new link.";
        if (this.#state.connecting) this.#set({ connectProblem: message });
        else this.#refuse(message);
      });
    this.#unlink = unlink;
  }

  #forgetAgent(): void {
    this.disconnectMcp();
    this.#told.clear();
    this.#agentMade.clear();
  }

  #isStill(project: OpenProject, id: string): boolean {
    return this.#project === project && project.state.id === id && !this.#disposed && !project.room && !this.#together && !this.#isInviting && !project.isDropped;
  }

  /** Makes a code that lets one agent into this scene. The page waits for that agent when the person takes the code, and asks nothing of the server before. */
  async offerAgent(): Promise<void> {
    const project = this.#project;
    if (!project || !this.canPair) return;
    this.#forgetAgent();
    const { id } = project.state;
    let stop = () => {};
    const unlink = () => {
      removeEventListener("pagehide", leave);
      stop();
    };
    const leave = () => this.disconnectMcp();
    const live = () => this.#unlink === unlink && this.#isStill(project, id);
    let isNamed = false;
    this.#unlink = unlink;
    this.#set({ connecting: "agent", connectProblem: null });
    const ended = (why: Ended) => {
      if (this.#unlink !== unlink) return;
      const agent = this.#state.linked;
      this.disconnectMcp();
      if (agent) this.#log({ kind: "notice", text: `${agent} is disconnected: ${whyEnded(why)}` });
      else this.#set({ connectProblem: whyEnded(why) });
    };
    // Most visits never need it.
    const parts = await Promise.all([import("../pairing/page.ts"), import("../../../../lib/pairing.mjs")]).catch(() => null);
    if (!live()) return;
    if (!parts) return ended("lost");
    const [{ openDoor }, { newCode }] = parts;
    const code = newCode();
    addEventListener("pagehide", leave);
    this.#awaitAgent = () => ({ stop } = openDoor({
      address: `${location.origin.replace(/^http/, "ws")}/api/agent`,
      code,
      limits: PAIRING,
      ready: () => live() && this.#set({ isAgentDue: true }),
      met: () => {
        if (!live()) return;
        // The agent goes on from what is kept. Whoever only looked at the code left nothing.
        project.keepFiles(true);
        this.#set({ linked: callerOf(null), agentLine: null, isAgentDue: false, connecting: null, connectProblem: null });
      },
      respond: (request) => {
        // It says its name with the first request.
        if (live() && !isNamed) this.#set({ linked: callerOf(request.by) });
        isNamed = true;
        return this.#fromMcp(request, project, live);
      },
      ended,
    }));
    this.#set({ agentLine: askFor(location.origin, code) });
  }

  #awaitAgent: (() => void) | null = null;

  /** The person has the code, or is about to. */
  takeAgentLine(): void {
    const start = this.#awaitAgent;
    this.#awaitAgent = null;
    if (this.#state.agentLine) start?.();
  }

  /** What the agent of this connection read and changed. */
  #told: Told = new Map();
  #agentMade: Made = new Map();

  async #fromMcp({ name, args, by }: EditorRequest, project: OpenProject, live: () => boolean): Promise<object> {
    if (Object.values(args).some((value) => typeof value !== "string" || value.length > LONGEST)) throw Error(`Each argument is a text of at most ${LONGEST} characters.`);
    const until = performance.now() + MCP_READY_MS;
    /** Waits while a hand or the engine has the scene. Nothing that a person holds is taken from them. */
    const read = async () => {
      for (;;) {
        if (!live()) throw Error("The person disconnected this session.");
        const version = await project.savedVersion();
        const state = this.#state;
        const { text, settled } = this.document;
        const isReady = version && (this.#isCurrent || state.error) && !this.#running && !this.#typing && !state.busy && !state.gesture && !state.listing && !this.#copying &&
          !this.#hasUnwritten && text === settled && project.script === text && !state.trouble;
        if (isReady && live()) {
          return { scene: describeProject(state, project.state.id, version, text), text };
        }
        if (performance.now() > until) throw Error(state.busy ? "The chat of the page is changing the scene. Try again when it ends." : "The person is changing the scene, or it still runs. Try again.");
        await new Promise((later) => setTimeout(later, 50));
      }
    };
    const { scene, text } = await read();
    if (name === "inspect" && args.view) {
      const { picture, words } = await this.#seenFrom(args.view, args.part ?? "");
      return { picture: base64(picture.bytes), words };
    }
    // A revision counts from the answer that has it. One that the agent only guessed could write over what it never read.
    if (name === "inspect") keepLast(this.#told, scene.revision, text);
    if (name === "inspect") return args.part ? { ...scene, parts: scene.parts.filter(({ name }) => name === args.part || name === args.part + COPIES), script: stepsOf(text, args.part) } : scene;
    if (name === "export") {
      const bytes = await this.#engine.export("glb");
      if (bytes.length > 5 * 1024 * 1024) throw Error("Use Download for scenes over 5 MiB.");
      if ((await read()).scene.revision !== scene.revision) throw Error("The scene changed during export.");
      return { glb: base64(bytes) };
    }
    const undone = name === "tx" && args.action === "undo" ? (args.revision ?? [...this.#agentMade.keys()].at(-1) ?? "") : null;
    const wanted = undone === null ? this.#editFor(args) : this.#agentMade.get(undone);
    if (!wanted) throw Error(this.#agentMade.size ? "That revision is no change of yours." : "There is no change of yours to undo.");
    // Its own change goes the other way round, and the rest stays.
    const { before, after } = undone === null ? wanted : { before: wanted.after, after: wanted.before };
    const next = (now: string) => {
      const made = merge(before, after, now);
      if ("error" in made) throw Error(`${made.error}\nInspect the project before you try again.`);
      if (made.script === now) throw Error("This changes nothing.");
      return made.script;
    };
    // The engine tries it away from the scene of the page, so an error reaches nobody but the agent.
    let now = text;
    let script = next(now);
    let names: string[] = [];
    const trial = new Engine(() => {});
    trial.bring(this.#files);
    try {
      for (;;) {
        const result = await trial.run(script, { isNew: true });
        if (!result?.ok) throw Error(result ? `${result.line ? `line ${result.line}: ` : ""}${result.message}` : "The engine stopped.");
        names = result.parts.map(({ name }) => name);
        const { text } = await read();
        if (text === now) break;
        // The person was faster. Theirs stays, and the engine tries both together.
        [now, script] = [text, next(text)];
      }
    } finally { trial.dispose(); }
    this.#viewer?.follow("nothing");
    const was = { script: now, parts: this.#scene.parts };
    const sizes = new Map(this.#state.parts.map(({ name, measures }) => [name, `${measures?.size}`]));
    await this.#write(script, this.#state.selection.filter((name) => names.includes(name)), false);
    this.#log({ kind: "step", tool: "edit_script", input: {}, state: "done", image: null, before: was, after: { script, parts: names }, request: 0, isEarlier: false, by: callerOf(by), isUndo: undone !== null });
    if (undone !== null) this.#agentMade.delete(undone);
    const done = await read().catch(() => {
      if (undone === null) keepLast(this.#agentMade, crypto.randomUUID(), { before: now, after: script });
      throw Error("The change is in the scene, and the person goes on with it. Inspect the project again.");
    });
    keepLast(this.#told, done.scene.revision, done.text);
    if (undone === null) keepLast(this.#agentMade, done.scene.revision, { before: now, after: script });
    const saved = { ...done.scene, parts: done.scene.parts.filter(({ name, size }) => sizes.get(name) !== `${size}`) };
    // An agent that knows the script by now does not get it again.
    if (undone === null && done.text === after && "script" in saved) delete (saved as { script?: string }).script;
    return saved;
  }

  /** `screen` is what the person has in the view now, without the handles. */
  async #seenFrom(view: string, part: string): Promise<Sight> {
    const named = VIEWS.find((one) => one === view);
    if (named) return this.#look(named, part);
    if (view !== "screen") throw Error(`The views are screen, ${VIEWS.join(", ")}.`);
    const canvas = this.#viewer?.picture(true, SEEN);
    const picture = canvas && (await develop(this.#viewer!, canvas));
    if (!picture) throw Error("The page cannot draw now. Ask for another view.");
    return { picture, words: this.#isCurrent ? "" : EARLIER };
  }

  /** What the agent wants, from the script that it read. */
  #editFor({ code, replace, revision }: EditorRequest["args"]): { before: string; after: string } {
    const before = this.#told.get(revision ?? "");
    if (before === undefined) throw Error("This page does not know that revision. Inspect the project again.");
    const made = place(before, code ?? "", replace);
    if ("error" in made) throw Error(made.error);
    return { before, after: made.script };
  }

  // The scene

  /** The first click is for the whole set, and the ones after it are for the copy under the pointer. */
  #copyUnder(part: string | null, adds: boolean, copy: number): string | null {
    const { parts, selection } = this.#state;
    const set = parts.find(({ name }) => name === part);
    if (!set || !isSet(set.name) || !this.#canEdit) return null;
    const isInside = selection.some((name) => parts.some((one) => one.name === name && one.copyOf === part)) || (!adds && selection.includes(set.name));
    return isInside ? this.#copyNamed(set.name, numberAt(set, copy)) : null;
  }

  /** `null` for a set of one, which is a copy already. */
  #copyNamed(set: string, number: number): string | null {
    const name = `${baseOf(set)}_${number}`;
    return this.#whole && copyAt(this.#whole.parts, name) ? name : null;
  }

  /** The set that the last chosen part is, or is a copy of. */
  get #ownSet(): string | null {
    const { selected, parts } = this.#state;
    return selected && (isSet(selected) ? selected : (parts.find(({ name }) => name === selected)?.copyOf ?? null));
  }

  /** The next copy of the set by its number. From the whole set that is the first one. */
  nextCopy(by: 1 | -1): void {
    const { selected } = this.#state;
    const set = this.#whole?.parts.find(({ name }) => name === this.#ownSet);
    if (!set) return;
    const now = copyAt(this.#whole!.parts, selected!)?.index ?? (by > 0 ? -1 : 0);
    const count = set.matrices.length;
    const next = this.#copyNamed(set.name, numberAt(set, (now + by + count) % count));
    if (next) this.select(next, true);
  }

  /** Where each copy is. One that a hand has just moved can be somewhere else in the script than in the view. */
  #placesIn(script: string): (part: string) => Vec3 | undefined {
    const parts = this.#whole?.parts ?? [];
    return (part) => {
      const copy = this.#drawn === script ? null : copyIn(part);
      const written = copy && placeIn(script, stagesOf(script, makerOf(script, part)) ?? [], copy.number);
      if (written) return written;
      const at = copyAt(parts, part);
      return at ? (at.set.matrices[at.index].slice(12, 15) as Vec3) : undefined;
    };
  }

  /** The chosen copies are parts of their own in the view and in the panels, for as long as they are chosen. */
  #takeApart(names: readonly string[]): void {
    const { parts } = this.#whole ?? {};
    const out = parts ? names.filter((name) => copyAt(parts, name)) : [];
    if (!parts || (out.length === this.#apart.length && out.every((name) => this.#apart.includes(name)))) return;
    this.#apart = out;
    const { rig, moving, unit, lights } = this.#whole!;
    const scene = apart(this.#whole!, out);
    this.#hold(rig && scene.rig);
    this.#viewer?.show(scene.parts, [], [], unit, null, moving && new Movement(scene.moving!), lights);
    this.#set({ parts: scene.parts });
  }

  /** `adds` leaves the other parts selected, and lets go of the one that the panels are about. */
  select(part: string | null, reveal: boolean, adds = false): void {
    const { selection, selected } = this.#state;
    this.#leavePiece();
    if (!adds) return this.#choose(part ? [part] : [], reveal);
    const rest = selection.filter((name) => name !== part);
    if (part) this.#choose(part === selected ? rest : [...rest, part], reveal);
  }

  /** Selects what the list has from the last selected part to this one. */
  selectTo(part: string): void {
    const { parts, selection, selected } = this.#state;
    this.#leavePiece();
    const names = parts.map(({ name }) => name);
    const [from, to] = [names.indexOf(selected ?? part), names.indexOf(part)];
    const between = names.slice(Math.min(from, to), Math.max(from, to) + 1);
    this.#choose([...new Set([...selection, ...between])].filter((name) => name !== part).concat(part), true);
  }

  selectAll(): void {
    const { parts, hidden, selected } = this.#state;
    const names = wholeOf(parts).map(({ name }) => name).filter((name) => !hidden.has(name));
    // The panels stay with the part that they are about.
    this.#choose(names.toSorted((a, b) => Number(a === selected) - Number(b === selected)), false);
  }

  /** What the panel shows of the whole scene, without a selected part and for a person who can change it. */
  #numbersWith(selected: string | null): SceneNumber[] {
    return selected === null && this.#canEdit ? numbersOf(this.document.text) : [];
  }

  #choose(names: readonly string[], reveal: boolean): void {
    const parts = this.#whole?.parts ?? [];
    // The whole set has its copies in it, and all of its copies are the whole set.
    const selection = gather(parts, names.filter((name) => !names.includes(copyAt(parts, name)?.set.name ?? "")));
    this.#takeApart(selection);
    const selected = selection.at(-1) ?? null;
    const made = selection.map((part) => this.#statementOf(part));
    const shared = selection.find((_, i) => !made[i]) ?? null;
    const canChange = selected !== null && this.#canEdit;
    const isOwn = canChange && made.at(-1);
    this.#set({ selection, selected, shared, numbers: this.#numbersWith(selected), fields: isOwn ? this.#fieldsOf(selected) : null, worn: isOwn ? wornBy(this.document.text, selected) : null, ...(selected !== this.#state.selected && { also: new Map(), refusal: null }), isYUp: isOwn ? isYUp(this.document.text, selected) : null, clip: isOwn ? this.#clipOf(selected) : null, image: isOwn ? imageOn(this.document.text, selected) : null });
    this.#viewer?.select(selection, canChange && !shared && !this.#state.busy, canChange && !shared && !this.#state.busy && !this.#heldByJoint(selection));
    this.#viewer?.letAim(this.#canEdit && !this.#state.busy);
    if (this.#chosen && (selection.length !== 1 || selected !== this.#chosen.piece.part || !isOwn)) this.#leavePiece();
    const step = this.#stepOfPiece();
    // The text of the step moves with every change, and the numbers in it too.
    if (step && this.#state.piece) this.#set({ piece: { ...this.#state.piece, fields: this.#fieldsOfPiece() } });
    this.document.markParts(step ? [step] : made.filter((statement) => statement !== null), reveal);
    this.#noteCoat();
    this.#together?.show({ selected });
    if (isOwn && !this.#apart.includes(selected)) {
      void this.#noteShared(selected);
      void this.#noteExtent(selected);
    } else {
      // The same part can come back, with the same script, and then it needs its measures again.
      this.#measured = null;
      if (this.#state.extent) this.#set({ extent: null });
    }
    void this.#findLimbs();
  }

  #clipOf(part: string): State["clip"] {
    const now = clipIn(this.document.text, part);
    const all = this.#clips.get(this.#state.parts.find(({ name }) => name === part)?.geometry ?? "") ?? [];
    return now !== null && all.length ? { now, all } : null;
  }

  /** Only a GLB has a place for a movement. */
  #noteStill(): void {
    const { parts, hidden } = this.#state;
    const still = parts.filter(({ name, geometry }) => this.#clips.has(geometry) && !hidden.has(name)).map(({ name }) => name);
    if (still.length) this.#log({ kind: "notice", text: `${still.join(", ")} ${still.length > 1 ? "stand" : "stands"} still in this file, as when the clip starts. The .glb keeps the skeleton and the clips.` });
  }

  #fieldsOf(part: string, within?: number): Field[] {
    if (this.#apart.includes(part)) return fieldsOfCopy(this.document.text, part, this.#placesIn(this.document.text)(part), this.#operations);
    return fields(this.document.text, part, this.#operations, within, this.#tables);
  }

  /** The rows of the tables that this page has. A file never changes, so each is read once. */
  get #tables(): Map<string, Rows> {
    const tables = new Map<string, Rows>();
    for (const [name, bytes] of this.#files) {
      if (kindOf(name) !== "table") continue;
      if (!this.#read.has(bytes)) this.#read.set(bytes, readTable(bytes).rows);
      tables.set(name, this.#read.get(bytes)!);
    }
    return tables;
  }

  /** Asks the engine how large the part is without its turns, and which numbers of the script make it so. */
  async #noteExtent(part: string): Promise<void> {
    const script = this.document.text;
    if (!this.#isCurrent) return;
    if (script !== this.document.settled) return this.#noteExtentInHand(part, script);
    // A hand on a number is back where it started, or the number has its new value now.
    const inHand = this.#sizing && this.#sizing.side === undefined ? this.#sizing : null;
    if (inHand) this.#sizing = null;
    if (this.#measured?.part === part && this.#measured.script === script) {
      if (inHand?.measured && this.#state.extent === inHand.shown) this.#set({ extent: inHand.measured });
      return;
    }
    const isSame = this.#measured?.part === part;
    const measured = (this.#measured = { part, script });
    const shown = this.#state.parts.find(({ name }) => name === part);
    const size = shown?.measures?.size;
    if (shown && !hasSides(shown)) {
      // The engine would make the part many times to know which numbers change its size.
      const extent = size && { size, can: [false, false, false] as Extent["can"], also: [[], [], []] as Extent["also"], ways: null, isReady: true };
      return this.#set({ extent: extent ?? null });
    }
    if (!isSame && size) {
      const height = heightOf(script, part, IN_A_METRE[this.#state.unit]);
      const [width, depth, tall] = size;
      this.#set({ extent: { size: [width, depth, height ?? tall], can: height === null ? [true, true, true] : [null, null, true], also: [[], [], []], ways: null, isReady: false } });
    }
    const extent = await this.#engine.extent(script, part, this.#fieldsOf(part)).catch(() => null);
    if (this.#disposed || this.#measured !== measured) return;
    // The script changed. What the panel shows stays until its scene is there and asks again.
    if (extent === "later") this.#measured = { part, script: null };
    else {
      const known = extent && { ...extent, isReady: true };
      // A hand took a number in the meantime, and the panel has the measures of what is on the screen.
      if (this.#sizing?.shown && this.#sizing.shown === this.#state.extent) this.#sizing.measured = known;
      else this.#set({ extent: known });
    }
  }

  /** While a hand has a number, the scene on the screen says how large the part is. The engine measures it at the end. */
  #noteExtentInHand(part: string, script: string): void {
    const { extent, parts, unit } = this.#state;
    const size = parts.find(({ name }) => name === part)?.measures?.size;
    const sizing = this.#sizing?.shown === extent ? this.#sizing : null;
    if (!extent || !size || this.#drawn !== script || this.#measured?.part !== part || sizing?.side !== undefined) return;
    const height = heightOf(script, part, IN_A_METRE[unit]);
    const { isTurned, turns } = straight(script, part);
    let now: Vec3 | null = height === null ? size : [size[0], size[1], height];
    if (height === null && isTurned) now = extent.ways && turns === straight(this.document.settled, part).turns ? (this.#viewer?.spansOf(part, extent.ways) ?? null) : null;
    if (!now) return;
    const shown = { ...extent, size: now };
    this.#sizing = { measured: sizing ? sizing.measured : extent, shown };
    this.#set({ extent: shown });
  }

  /** The part in the hand is that many times as large, and the engine only hears of it at the end. */
  #noteSize(by: Vec3): void {
    const { extent, selection, selected } = this.#state;
    const measured = this.#sizing?.shown === extent ? this.#sizing.measured : extent;
    // The height of a person is in metres of the script, whatever comes after it. A turned part is measured along its own sides.
    if (!measured || measured.can[0] === null || selection.length !== 1) return;
    if (by.some((one) => one !== by[0]) && straight(this.document.settled, selected!).isTurned) return;
    const shown = { ...measured, size: measured.size.map((was, k) => was * by[k]) as Vec3 };
    this.#sizing = { measured, shown };
    this.#set({ extent: shown });
  }

  /**
   * Gives one side of the selected part another length. A drag asks faster than the engine answers: the
   * part goes after the hand, up to the last length that it can have, and only that one is kept. The whole
   * gesture is one step to undo. Somebody who types a length that the part cannot have reads which one it can.
   */
  async resize(side: Side, length: number, moment: "preview" | "keep"): Promise<void> {
    const part = this.#state.selected;
    if (!part || this.#state.busy || !this.#canEdit) return;
    const { extent } = this.#state;
    const sizing = this.#sizing?.shown === extent ? this.#sizing : null;
    const before = this.document.settled;
    const known = sizing?.side === side && sizing.drag?.before === before ? sizing.drag : null;
    const drag = known ?? (moment === "preview" ? { before, last: null, end: null } : null);
    // The engine can take long to answer. The panel has the length that somebody typed, and after a drag the one of the part.
    const shown = !drag && extent ? withSide(extent, side, length) : extent;
    const asked: Sizing = (this.#sizing = { measured: sizing ? sizing.measured : extent, shown, side, drag });
    this.#set({ refusal: null, ...(shown !== extent && { extent: shown }) });
    this.#noteUnwritten(moment === "keep");
    this.#viewer?.follow("nothing");
    // Past the end there is nothing to ask.
    const end = drag?.end && (length - drag.end.length) * (drag.end.asked - drag.end.length) > 0 ? drag.end : null;
    const ask = (length: number, isOnWay: boolean) => this.#engine.resize(before, part, fields(before, part, this.#operations, undefined, this.#tables), side, length, isOnWay, moment === "preview");
    const answer = end ?? (await ask(length, drag !== null).catch(() => "broken" as const));
    const isNewest = this.#sizing === asked;
    if (this.#disposed || !(isNewest || (moment === "preview" && this.#sizing?.side === side))) return;
    // Somebody else wrote, or chose another part, and this length was about what was there before.
    if (this.document.settled !== before || this.#state.selected !== part || this.#state.busy) return isNewest ? this.cancelChange() : undefined;
    if (answer && answer !== "broken" && this.#isTaken(answer.script)) return;
    if (moment === "preview") {
      if (!answer || answer === "broken") return;
      if (answer.length !== length) drag!.end = { ...answer, asked: length };
      const isThere = this.document.text === answer.script;
      drag!.last = answer;
      if (isThere) return;
      this.document.preview(answer.script);
      const scene = await this.#run(answer.script);
      // The fields say how large the part is on the screen, and that is this one only now.
      if (!scene?.ok || this.#disposed || this.document.text !== answer.script || this.#state.selected !== part || !this.#state.extent) return;
      const now = { ...this.#state.extent, size: answer.size };
      if (this.#sizing) this.#sizing.shown = now;
      return this.#set({ extent: now });
    }
    if (answer && answer !== "broken" && answer.script !== before) {
      this.#sizing = null;
      return void this.#write(answer.script, this.#state.selection, false);
    }
    if (answer) {
      this.cancelChange();
      // A hand that went nowhere has seen it.
      if (answer === "broken") this.#set({ refusal: { label: SIDES[side], words: `The ${SIDES[side].toLowerCase()} could not change.`, instead: null } });
      return;
    }
    const last = await ask(length, true).catch(() => "broken" as const);
    // At its limit, or where it has none, only a change the other way tells whose the number is.
    const isStuck = !last || (last !== "broken" && last.script === before);
    const other = isStuck && this.#together?.isHeld && extent ? await ask(extent.size[side] * (last && last.length < length ? 0.9 : 1.1), true).catch(() => null) : null;
    if (this.#disposed || this.#sizing !== asked) return;
    if (this.document.settled !== before || this.#state.selected !== part || this.#state.busy) return this.cancelChange();
    // Whoever has it in the hand decides, so nobody else reads what it can be.
    for (const one of [last, other]) if (one && one !== "broken" && this.#isTaken(one.script)) return;
    this.cancelChange();
    // A line does not end between a number and its unit.
    const said = (long: number) => `${long}\u00a0${this.#state.unit}`;
    const refusal = { label: SIDES[side], words: `The ${SIDES[side].toLowerCase()} cannot be ${said(length)}.`, instead: null };
    if (last === "broken" || (!last && length > 0)) return this.#set({ refusal });
    if (!last) return this.#set({ refusal: { ...refusal, words: `${refusal.words} It has to be more than 0.` } });
    const isShort = last.length > length;
    if (last.script === before) return this.#set({ refusal: { ...refusal, words: `${refusal.words} The ${isShort ? "least" : "most"} is ${said(last.length)}.` } });
    // The button has the limit, so the words leave it out.
    const take = () => void this.resize(side, last.length, "keep");
    this.#set({ refusal: { ...refusal, words: `${said(length)} is too ${isShort ? "small" : "large"}`, instead: { width: last.length, take } } });
  }

  /**
   * Takes the chosen side out, or in for a number below zero. The side goes after the hand, and one that
   * cannot go there stays at the last place that it could.
   */
  async pull(by: number, moment: "preview" | "keep"): Promise<void> {
    const part = this.#state.selected;
    if (!part || this.#state.busy || !this.#canEdit) return;
    const before = this.document.settled;
    if (this.#pulling?.before !== before || this.#pulling.part !== part) {
      if (!this.#chosen || !this.#state.piece?.pulls) return;
      this.#pulling = { before, part, spot: this.#sideIn(before), by: 0, last: null, isDragged: false };
    } else if (moment === "preview" && this.#pulling.by === by) return;
    const pulling = this.#pulling;
    pulling.by = by;
    if (moment === "keep") this.#noteUnwritten(true);
    this.#set({ refusal: null });
    this.#viewer?.follow("nothing");
    // A hand can go on past the last place. Somebody who types a number means that one.
    pulling.isDragged ||= moment === "preview";
    const spot = await pulling.spot;
    // The hand let go of it, or is at another place by now.
    if (this.#disposed || this.#pulling !== pulling || (moment === "preview" && pulling.by !== by)) return;
    if (!spot) return this.cancelChange();
    const answer = by === 0 ? { script: before, by } : await this.#engine.pull(before, part, fields(before, part, this.#operations, undefined, this.#tables), spot, by, pulling.isDragged, moment === "preview").catch(() => null);
    if (this.#disposed || this.#pulling !== pulling) return;
    if (this.document.settled !== before || this.#state.selected !== part || this.#state.busy || !this.#chosen?.made || !this.#state.piece) return this.cancelChange();
    const script = answer?.script ?? null;
    if (script !== null && this.#isTaken(script)) return;
    if (script !== null) pulling.last = script;
    if (moment === "preview") {
      if (!answer) return;
      this.document.preview(answer.script);
      this.#rememberPulled(answer.script, part);
      this.#set({ piece: { ...this.#state.piece!, fields: this.#fieldsOfPiece(), pulled: answer.by } });
      // Once the hand went on, its next place has its own answer about how far it can go.
      if (pulling.by === by && answer.by !== by) {
        pulling.by = answer.by;
        this.#viewer?.limitPull(answer.by);
      }
      return void this.#run(answer.script);
    }
    const kept = script ?? pulling.last;
    if (kept === null || kept === before) {
      this.cancelChange();
      if (kept !== null) return;
      const words = "The side cannot go there.";
      const refusal = { label: "Pull", words, instead: null };
      this.#set({ refusal });
      const last = await this.#engine.pull(before, part, fields(before, part, this.#operations, undefined, this.#tables), spot, by, true, false).catch(() => null);
      if (last && !this.#disposed && this.#state.refusal === refusal) this.#set({ refusal: { ...refusal, words: `${words} It can go ${by < 0 ? "in" : "out"} by up to ${Math.abs(last.by)} ${this.#state.unit}.` } });
      return;
    }
    this.#pulling = null;
    this.#rememberPulled(kept, part);
    void this.#write(kept, this.#state.selection, false);
  }

  /**
   * Where the chosen side is in this script. After an undo, or another pull, the view still has it where it
   * was until the new scene is there. `null` when that one does not come, or has no such side.
   */
  async #sideIn(script: string): Promise<Spot | null> {
    // The scene can be on its way already.
    if (this.#drawn !== script && !this.#typing) await this.#engine.turn().catch(() => {});
    if (this.#drawn !== script && this.document.text === script) await this.#run(script).catch(() => null);
    return this.#drawn === script ? (this.#chosen?.piece.spot ?? null) : null;
  }

  /** The step that makes the side can get a place, and is still the one of that side. */
  #rememberPulled(script: string, part: string): void {
    const { step } = this.#chosen!.made!;
    const made = { step, pattern: patternOf(script, part, step)! };
    this.#chosen!.made = made;
    this.#rounded = { script, made };
  }

  /** What goes with the values that stand in a list, a function or another shape, where nobody would look for them. */
  async #noteShared(part: string): Promise<void> {
    const script = this.document.text;
    // While a value is in the hand, the words stay as they are.
    if (script !== this.document.settled || !this.#isCurrent) return;
    // To know it, the engine makes the part once for each of them.
    if (this.#state.parts.some((one) => one.name === part && !hasSides(one))) return;
    const far = this.#state.fields!.filter(({ variable, value, file }) => variable && !file && (typeof value === "string" || !isName(variable)));
    const also = await this.#goesWith(part, far, () => !this.#disposed && this.#state.selected === part && this.document.text === script);
    if (also && (also.size || this.#state.also.size)) this.#set({ also });
  }

  /** In words, for each variable, and `null` when that is no longer the question. */
  async #goesWith(part: string, among: readonly Field[], isStill: () => boolean): Promise<Map<string, string> | null> {
    const script = this.document.text;
    const also = new Map<string, string>();
    for (const field of among) {
      const { variable, from } = field;
      if (!variable || also.has(variable)) continue;
      const others = await this.#engine.shares(script, part, from, another(script, field)).catch(() => []);
      if (!isStill()) return null;
      const places = isName(variable) ? readsOf(script, part, variable) : 1;
      const words = [places > 1 ? `in ${places} places` : "", others.length ? `with ${listed(others)}` : ""].filter(Boolean).join(", ");
      if (words) also.set(variable, words);
    }
    return also;
  }

  // A face of the selected part

  /** Lets go of the face, and then of the part. */
  leave(): void {
    // From a copy back to its set, as from a face back to its part.
    if (!this.#chosen) return this.select(this.#apart.includes(this.#state.selected ?? "") ? this.#ownSet : null, false);
    this.#leavePiece();
    this.#choose(this.#state.selection, false);
  }

  nextFace(by: 1 | -1): void {
    const piece = this.#viewer?.pieceAfter(this.#state.selected!, this.#chosen?.piece.face ?? null, by);
    if (piece) void this.#chooseFace(piece);
  }

  nextEdge(by: 1 | -1): void {
    const piece = this.#viewer?.edgeAfter(this.#state.selected!, this.#chosen?.piece ?? null, by);
    if (piece) void this.#chooseFace(piece);
  }

  #leavePiece(): void {
    if (!this.#chosen) return;
    this.#chosen = null;
    this.#choices.clear();
    this.#side = this.#waiting = null;
    this.#viewer?.choosePiece(null);
    this.#set({ piece: null, refusal: null });
    this.#noteHistory();
    this.#noteCoat();
  }

  // The colour of what is chosen

  /** The part of the script that a colour for this one goes to. `null` when there is none. */
  #sourceOf(part: string): string | null {
    if (isSet(part)) return copiedFrom(this.document.text, baseOf(part));
    // All the copies have the materials of the part that they are of.
    if (this.#apart.includes(part)) return null;
    return this.#statementOf(part) ? part : null;
  }

  /** The materials of the part that the panels are about. */
  get #ownMaterials(): Material[] {
    const { parts, selected, dyed } = this.#state;
    return dyed.get(selected ?? "") ?? this.materials.get(parts.find(({ name }) => name === selected)?.geometry ?? "") ?? [];
  }

  /** What the colour in the panel is about. `on` is what the person wants it to be about. */
  #noteCoat(on = this.#state.coat?.on): void {
    const { selection, selected } = this.#state;
    const { text } = this.document;
    const piece = this.#chosen?.piece;
    const materials = this.#ownMaterials;
    const sources = selection.map((part) => this.#sourceOf(part));
    if (!selected || !this.#canEdit || piece?.edge || !materials.length || sources.includes(null)) return this.#set({ coat: null });
    const faces = piece ? this.#face.way : selection.length > 1 || isSet(selected) ? (selection.every((part) => this.#viewer?.isUpright(part)) ? "top" : null) : null;
    const steps = faces ? sources.map((source) => coatOf(text, source!, faces)) : [];
    const own = sources.at(-1)!;
    if (!piece) {
      const isFacing = on === "facing" && faces !== null;
      const step = steps.at(-1) ?? null;
      const painted = isFacing && step !== null ? materials.find(({ name }) => name === materialOf(text, own, step)) : null;
      const choices = faces ? ([{ on: "part", name: selection.length > 1 ? "Whole parts" : "Whole part" }, { on: "facing", name: "Facing up" }] as const) : [];
      const { color, name } = painted ?? materials[0];
      return this.#set({ coat: { color, material: materialNamed(name), on: isFacing ? "facing" : "part", choices: [...choices], can: true, isOwn: isFacing && steps.some((one) => one !== null) } });
    }
    // After a change it is still the answer about the script of before, until the next one comes.
    const side = this.#side?.coated;
    const isFacing = faces !== null && on === "facing";
    const words = { top: "up", bottom: "down" }[faces ?? ""] ?? faces;
    this.#set({
      coat: {
        color: this.#face.color ?? materials[0].color,
        material: materialNamed(this.#face.name ?? materials[0].name),
        on: isFacing ? "facing" : "side",
        choices: faces ? [{ on: "side", name: "This side" }, { on: "facing", name: `All facing ${words}` }] : [],
        can: isFacing ? true : side === undefined ? null : side !== null,
        isOwn: isFacing ? steps[0] !== null : side?.step !== undefined,
      },
    });
  }

  /** Asks the engine what the script calls the chosen side. `isNew` is for one that was not chosen before. */
  async #noteSide(piece: Piece, isNew: boolean, isStill: () => boolean): Promise<void> {
    const script = this.document.text;
    const coated = await this.#engine.coat(script, piece.part, piece.spot).catch(() => null);
    if (!isStill()) return;
    this.#side = { script, coated };
    const faces = this.#face.way;
    // It starts with what gives the side its colour now.
    const isFacing = isNew && this.#state.coat?.on === "side" && faces && coated?.step === undefined && coatOf(script, piece.part, faces) !== null;
    this.#noteCoat(isFacing ? "facing" : undefined);
    const waiting = this.#waiting;
    this.#waiting = null;
    if (!waiting) return;
    this.#noteHistory();
    this.color(waiting.color, waiting.moment, waiting.name);
  }

  /** What the next colour is for. */
  colorOn(on: CoatOn): void {
    this.#noteCoat(on);
  }

  /** Gives what is chosen the material of this name, or with `null` only the colour that it shows. */
  material(name: string | null): Answer {
    const { coat } = this.#state;
    return coat ? this.color(toWritten(coat.color), "keep", name) : "refused";
  }

  /** Gives what is chosen a colour. `null` gives a side that of the part again. `name` is of a material that takes the place of the one there. */
  color(color: Vec3 | null, moment: "preview" | "keep", name?: string | null): Answer {
    const { coat, selected } = this.#state;
    if (!coat) return "refused";
    let on: Coated | undefined;
    if (coat.on === "side") {
      if (this.#side?.script !== this.document.settled) {
        this.#waiting = { color, moment, name };
        this.#noteHistory();
        return "written";
      }
      if (!this.#side.coated) return "refused";
      on = this.#side.coated;
    } else if (coat.on === "facing") on = { faces: this.#chosen ? this.#face.way! : "top" };
    if (!selected || (!color && !on)) return "refused";
    return this.change({ kind: "color", color, ...(on && { on }), ...(name !== undefined && { name }) } as Change, moment);
  }

  /** Where the script makes the face. `null` while nobody knows, or when that step is gone. */
  #stepOfPiece(): { from: number; to: number; name: string | null } | null {
    const { piece, made } = this.#chosen ?? {};
    if (!piece || !made || patternOf(this.document.text, piece.part, made.step) !== made.pattern) return null;
    return steps(this.document.text, piece.part)![made.step];
  }

  #fieldsOfPiece(): Field[] {
    const { piece, made } = this.#chosen!;
    return this.#fieldsOf(piece.part, made!.step);
  }

  /**
   * Chooses a face. The line around it is there at once, and its numbers come when the engine knows the
   * step that made it. `made` is the step of the same face in the scene before, and with another one the
   * whole part is chosen.
   */
  async #chooseFace(piece: Piece, made: Chosen["made"] = null): Promise<void> {
    const script = this.document.text;
    // The scene of the last change is still on its way.
    if (!this.#isCurrent) return;
    if (!made) {
      this.#choices.clear();
      this.#set({ refusal: null });
      // Nobody can change the numbers of the last one as if they were of this one.
      if (this.#state.piece) this.#set({ piece: { ...this.#state.piece, isOld: true } });
    }
    const chosen: Chosen = (this.#chosen = { piece, made });
    this.#viewer?.choosePiece(piece);
    const isStill = () => this.#chosen === chosen && !this.#disposed && this.document.text === script;
    if (!made) {
      this.#side = this.#waiting = null;
      this.#noteHistory();
    }
    const material = this.#viewer?.materialOf(piece);
    this.#face = { color: material?.tone ?? material?.color ?? null, name: material?.name ?? null, way: this.#viewer?.wayOf(piece) ?? null };
    this.#noteCoat(made ? undefined : "side");
    const { part, spot, edge, rounds } = piece;
    const isEdge = edge !== null;
    // An edge is of the last step that made one of its sides.
    let rounding = isEdge ? await this.#engine.rounding(script, part, rounds!).catch(() => null) : null;
    const origin = isEdge ? rounding && { step: rounding.step, alike: 1 } : await this.#engine.origin(script, part, spot).catch(() => null);
    if (!isStill()) return;
    const pattern = origin && patternOf(script, part, origin.step);
    if (!origin || pattern === null || (made && pattern !== made.pattern)) return this.leave();
    chosen.made = { step: origin.step, pattern };
    this.#choices.set(script, { ...chosen });
    const own = this.#fieldsOfPiece();
    // What goes with a number is there before anybody can change it.
    const also = await this.#goesWith(part, own.filter(({ file }) => !file), isStill);
    if (!also) return;
    const step = this.#stepOfPiece();
    if (rounds && !isEdge) {
      rounding = await this.#engine.rounding(script, part, rounds).catch(() => null);
      if (!isStill()) return;
      // A step that rounds this edge alone has its numbers already.
      const words = step ? script.slice(step.from, step.to) : "";
      const isOwn = rounding?.name ? words.startsWith(`bevel(${rounding.name},`) : /^bevel\((between|seam)\(/.test(words);
      if (isOwn || !rounding?.width) rounding = null;
    }
    // The same side again, a little further. The field stays until the new answer.
    const pulls = made !== null && !isEdge && this.#state.piece?.pulls === true;
    this.#set({ piece: { step: step?.name ?? null, isEdge, alike: origin.alike, fields: own, also, pulls, pulled: 0, rounding } });
    if (step) this.document.markParts([step], !made);
    // The numbers do not wait for it.
    if (isEdge) return;
    await this.#noteSide(piece, !made, isStill);
    if (!isStill()) return;
    const can = await this.#engine.canPull(script, part, this.#fieldsOf(part), spot).catch(() => false);
    if (!isStill() || !this.#state.piece) return;
    this.#set({ piece: { ...this.#state.piece, pulls: can } });
    this.#viewer?.letPullSide(can);
  }

  /** The scene has another shape. The face is where it looks most like the one of before. */
  #followPiece(script: string): void {
    const known = this.#choices.get(script);
    const rounded = this.#rounded?.script === script ? this.#rounded : null;
    const { piece, made } = known ?? this.#chosen!;
    const now = known ? piece : this.#viewer?.pieceLike(piece, piece.edge !== null && !rounded);
    if (!now) return this.#leavePiece();
    // While a number is in the hand, only the line has to follow.
    if (script === this.document.text && script === this.document.settled) return void this.#chooseFace(now, rounded?.made ?? made);
    this.#chosen!.piece = now;
    this.#viewer?.choosePiece(now);
  }

  use(tool: Mode): void {
    this.#set({ tool });
    this.#viewer?.use(tool);
    this.#prepare();
  }

  /** Puts a shape on the selection, or beside the scene. */
  add(shape: Shape): void {
    const scene = this.#viewer?.bounds() ?? null;
    const { selection, hidden } = this.#state;
    const seen = selection.filter((part) => !hidden.has(part));
    const under = seen.length ? (this.#viewer?.bounds(seen) ?? null) : null;
    const { script, name } = add(this.document.settled, shape, spotFor(scene, under), IN_A_METRE[this.#state.unit]);
    this.#viewer?.follow(scene ? "changes" : "scene");
    this.#reveal([name]);
    void this.#write(script, [name]);
  }

  /** Puts another of each selected part beside them. */
  duplicate(): void {
    const { selection } = this.#state;
    const { script, names } = copyParts(this.document.settled, selection);
    const box = this.#viewer?.bounds(selection);
    const moved = box && carry(script, names, { kind: "move", by: [Number(((box.max[0] - box.min[0]) * 1.2).toPrecision(2)), 0, 0] });
    this.#viewer?.follow("changes");
    this.#reveal(names);
    void this.#write(moved ?? script, names);
  }

  /** Takes another of each selected part in the hand. It is there once the hand lets go of it. */
  async duplicateInHand(): Promise<void> {
    this.cancelChange();
    const { selection: from } = this.#state;
    const { script, names } = copyParts(this.document.settled, from);
    const copying = (this.#copying = { from, names });
    this.#early = [];
    this.document.preview(script);
    this.#viewer?.follow("nothing");
    this.#reveal(names);
    await this.#run(script);
    if (this.#copying !== copying) return;
    const early = this.#early ?? [];
    this.#early = null;
    this.#choose(names, false);
    if (!this.#viewer?.grab("move")) return this.cancelChange();
    for (const key of early) this.#viewer.key(key, false);
  }

  /** A key for what is in the hand, or will be there in a moment. Returns false when it is for nothing there. */
  key(key: string, isWithControl: boolean): boolean {
    // That is undo, and not the axis.
    if (isWithControl && key.toLowerCase() === "z") return false;
    // On a Mac the key that deletes is Backspace, which also takes back a digit.
    if (this.#copying && (key === "Delete" || (key === "Backspace" && !(this.#early?.length || this.#viewer?.isNumbered)))) {
      if (this.#early) this.cancelChange();
      else this.#viewer?.key("Escape", false);
      return true;
    }
    if (!this.#early || isWithControl) return this.#viewer?.key(key, isWithControl) ?? false;
    if (key === "Escape") this.cancelChange();
    else this.#early.push(key);
    return true;
  }

  /** The first of the parts that a joint holds. A turn or a size of it alone would take it out. */
  #heldByJoint(parts: readonly string[]): string | undefined {
    return parts.find((part) => isJointed(this.document.text, part) || this.#rig?.places.some((place) => place.part === part));
  }

  /** Opens the field with the name of the part, or closes it. */
  askName(isOpen: boolean): void {
    this.#set({ renaming: isOpen ? this.#state.selected : null });
  }

  renamePart(part: string, written: string): void {
    this.askName(false);
    const before = this.document.settled;
    const script = rename(before, part, written);
    if (script === before || this.#state.busy || !this.#canEdit) return;
    const made = statements(script)[statements(before).indexOf(makerOf(before, part)!)];
    const name = isSet(part) ? setOf(script, made) + COPIES : made.name!;
    const { hidden, selection } = this.#state;
    const named = (one: string) => (one === part ? name : one);
    if (hidden.has(part)) this.#hide(new Set([...hidden].map(named)));
    else this.#reveal([name]);
    void this.#write(script, selection.map(named));
  }

  /** Takes the selected parts out of the scene. */
  remove(): void {
    this.#viewer?.follow("nothing");
    const { settled } = this.document;
    void this.#write(remove(settled, this.#state.selection, this.#placesIn(settled)), []);
  }

  /** Writes what a hand did, as one step to undo. */
  async #write(script: string, selection: readonly string[], reveal = true): Promise<RunResult | null> {
    if (this.#isTaken(script)) return null;
    this.#copying = this.#early = this.#brush = null;
    this.#isUnwritten = false;
    this.document.write(script, ++this.#turn);
    this.#keep();
    this.#noteHistory();
    this.#choose(selection, reveal);
    return this.#run(script);
  }

  /**
   * Writes a change of the selected parts into the script. A preview can come many times, and the
   * whole gesture is one step to undo. A number belongs to one part, the last one.
   */
  change(change: Change, moment: "preview" | "keep"): Answer {
    const { selection, selected, hidden, busy } = this.#state;
    if (!selected || busy || !this.#canEdit) return "refused";
    this.#viewer?.follow("nothing");
    this.#set({ refusal: null });
    const isValue = change.kind === "number" || change.kind === "text";
    const isShape = isValue || ["round", "color", "image", "wear", "release"].includes(change.kind);
    const { settled } = this.document;
    // Someone else can write while the copies are in the hand: take a name of theirs, or the part that one is a copy of.
    const copies = this.#copying && copyParts(settled, this.#copying.from);
    if (copies && copies.names.length < this.#copying!.names.length) return this.#giveUp();
    // The panel is about the part that has the name now, and that is not the copy.
    if (copies && isShape && copies.names.at(-1) !== selected) return this.#giveUp();
    const before = copies?.script ?? settled;
    const field = isValue && find(before, selected, change.field, this.#operations, this.#tables);
    if (field === null) return this.#giveUp();
    const moving = copies?.names ?? selection.filter((part) => !hidden.has(part));
    const parts = change.kind === "color" ? this.#painted(moving) : isShape ? [selected] : moving;
    // Without its material each part keeps a colour of its own.
    const plain = change.kind === "color" && change.name === null ? change : null;
    const script = carry(before, parts, field ? { ...change, field } as Change : plain && parts.length > 1 ? (part) => ({ ...plain, color: this.#shownBy(part, plain.on?.faces) ?? plain.color }) : change, this.#placesIn(before));
    if (script === null) return this.#giveUp();
    // Letting go of copies leaves the part that they came from chosen, and this was not about that one.
    if (script === before && (change.kind === "round" || (change.kind === "color" && !change.color))) {
      this.cancelChange();
      return copies ? "over" : "written";
    }
    if (this.#isTaken(script)) return copies ? "over" : "refused";
    if (change.kind === "round") this.#rounded = { script, made: { step: change.step + 1, pattern: patternOf(script, selected, change.step + 1)! } };
    if (moment === "keep") {
      if (copies) this.#reveal(copies.names);
      const width = widthIn(change);
      const ran = this.#write(script, copies?.names ?? selection, false);
      const step = change.kind === "round" ? change.step + 1 : field ? (steps(script, selected)?.findIndex(({ from, to }) => from <= field.from && field.from < to) ?? -1) : -1;
      if (width !== null && step >= 0 && !copies) void this.#checkWidth(change, { part: selected, step, width }, before, script, ran);
      return "written";
    }
    this.document.preview(script);
    // The view already shows where a part goes. The engine is only asked for a new shape.
    if ((change.kind === "color" && change.color) || change.kind === "wear") this.#brushWith(change as Paint, parts, copies ? before : null);
    else if (isShape) void this.#run(script);
    return "written";
  }

  /** Writes a number of the whole scene, as {@link change} does with one of a part. */
  changeNumber(number: SceneNumber, value: number, moment: "preview" | "keep"): Answer {
    if (this.#state.busy || !this.#canEdit) return "refused";
    this.#viewer?.follow("nothing");
    const { settled } = this.document;
    // Somebody else can write while it is in the hand.
    const at = findNumber(settled, number);
    if (!at) return this.#giveUp();
    const script = splice(settled, at, write(value));
    if (this.#isTaken(script)) return "refused";
    if (moment === "keep") {
      void this.#write(script, [], false);
      return "written";
    }
    this.document.preview(script);
    void this.#run(script);
    return "written";
  }

  #giveUp(): "over" {
    this.cancelChange();
    return "over";
  }

  /** The colour that a hand drags. The view paints it, and the engine runs when the hand lets go. */
  #brush: Brush | null = null;
  /** How many scenes are on their way. */
  #running = 0;

  /** Shows a tone. `base` is what it goes into when that is not the settled script. */
  #brushWith(change: Paint, parts: readonly string[], base: string | null): void {
    const about = JSON.stringify([parts, { ...change, color: null }]);
    if (this.#brush && this.#brush.about !== about) this.#dropBrush();
    const write = (color: Vec3) => carry(base ?? this.document.settled, parts, { ...change, color });
    const { color } = change;
    this.#brush = { asked: null, dyed: null, ...this.#brush, about, color, write };
    if (this.#brush.dyed === "scene") void this.#run(this.document.text);
    else if (this.#brush.dyed) this.#paint();
    else void this.#mix();
  }

  /** The hand has nothing in it, and the parts have the colours of the scene. */
  #dropBrush(): void {
    if (!this.#brush) return;
    this.#brush = null;
    this.#viewer?.undye();
    this.#set({ dyed: new Map() });
  }

  /** Asks the engine once what the colour changes in the scene that is there, with a colour that nothing in it has. */
  async #mix(): Promise<void> {
    const brush = this.#brush;
    if (!brush || brush.dyed || brush.asked) return;
    // Something else took the script, and what was in the hand is gone.
    if (this.document.text === this.document.settled) return void (this.#brush = null);
    if (this.#typing) return void this.#run(this.document.text);
    // The answer is about the last scene, so it waits for one that is on its way.
    if (this.#running) return;
    const used = new Set([...this.materials.values()].flat().map(({ color }) => color.join()));
    const trial = TRIALS.find((color) => !used.has(color.join()));
    const script = trial && brush.write(trial);
    const asked = (brush.asked = {});
    const tint = script ? await this.#engine.tint(script).catch(() => "scene" as const) : "scene";
    if (this.#disposed || this.#brush?.asked !== asked) return;
    this.#brush.asked = null;
    if (!tint) return;
    this.#brush.dyed = (tint !== "scene" && this.#viewer?.dye(tint, trial!)) || "scene";
    if (this.#brush.dyed === "scene") return void this.#run(this.document.text);
    this.#brush.trial = trial;
    this.#paint();
  }

  /** The view, the list and the panel get the tone. */
  #paint(): void {
    const { dyed, trial, color } = this.#brush!;
    const tone = toLinear(color);
    this.#viewer?.tone(tone);
    const isPainted = (material: Material) => material.color.every((value, i) => value === trial![i]);
    const named = (name: string) => (name.startsWith("rgb_") ? nameOfColor(color) : name);
    this.#set({ dyed: new Map([...(dyed as Map<string, Material[]>)].map(([part, materials]) => [part, toShow(materials.map((one) => (isPainted(one) ? { ...one, name: named(one.name), color: tone } : one)))])) });
    if (this.#chosen) this.#face = { ...this.#face, color: tone };
    this.#noteCoat();
  }

  /** The parts of the script that get a colour, each of them once. */
  #painted(parts: readonly string[]): string[] {
    const { selection, selected } = this.#state;
    // Nobody sees a hidden part, but a person who chose it alone means it.
    const chosen = selection.length > 1 && parts.length ? parts : [selected!];
    return [...new Set(chosen.flatMap((part) => this.#sourceOf(part) ?? []))];
  }

  /** The colour that a part of the scene shows, or its sides that look one way. */
  #shownBy(part: string, faces: string | undefined): Vec3 | null {
    const { text } = this.document;
    const materials = this.materials.get(this.#state.parts.find(({ name }) => name === part)?.geometry ?? "") ?? [];
    const step = faces ? coatOf(text, part, faces) : null;
    const shown = (step !== null && materials.find(({ name }) => name === materialOf(text, part, step))) || materials[0];
    return shown ? toWritten(shown.color) : null;
  }

  /** Writes a point that the hand let go of, as one step to undo. The engine changes the text, so it can be anything that the script allows. */
  #writePoint(ask: (script: string) => Promise<Aimed>): void {
    const mine = {};
    this.#aims.push(mine);
    this.#noteHistory();
    this.#aiming = this.#aiming.then(() => this.#writeAsked(ask, mine));
  }

  async #writeAsked(ask: (script: string) => Promise<Aimed>, mine: object): Promise<void> {
    const isStill = () => !this.#disposed && this.#aims.includes(mine);
    try {
      while (isStill() && !this.#state.busy && this.#canEdit) {
        const before = this.document.settled;
        const { script } = await ask(before);
        if (!isStill()) return;
        // Someone wrote in the meantime, and their words stay.
        if (this.document.settled !== before) continue;
        // The hand came back to where it was.
        if (script === before) break;
        this.#viewer?.follow("nothing");
        this.#ahead = null;
        this.#aims = this.#aims.filter((one) => one !== mine);
        return void this.#write(script, this.#state.selection, false);
      }
    } catch (error) {
      if (!isStill()) return;
      this.#refuse((error as Error).message);
    }
    if (isStill()) this.#dropAim(mine);
  }

  #dropAim(aim: object): void {
    this.#aims = this.#aims.filter((one) => one !== aim);
    this.#noteHistory();
    this.#viewer?.forgetTargets();
    this.#straighten();
    if (this.#ahead !== null) void this.#run(this.document.text);
    this.#ahead = null;
  }

  #sayLead({ words, isFar, others }: Lead): void {
    const more = listed(others);
    this.#set({ gesture: isFar ? `${words}, out of reach` : more ? `${words}, with ${more}` : words });
  }

  /**
   * Shows what shares the point of a target while the hand moves it, one scene at a time and always for
   * the newest place. The arm does not wait for that. What takes the engine too long comes at the end.
   */
  async #takeAlong(lead: Lead): Promise<void> {
    if (lead.isAsking) return;
    lead.isAsking = true;
    await this.#aiming;
    let asked: Vec3 | null = null;
    while (this.#lead === lead && lead.at !== asked && lead.slow < 2 && !this.#state.busy && this.#canEdit) {
      asked = lead.at!;
      const start = performance.now();
      try {
        const { script, also } = await this.#engine.aim(this.document.settled, lead.joint, asked);
        if (this.#lead !== lead) return;
        lead.others = also.filter((name) => !this.#rig?.data.nodes.some((node) => node.name === name));
        this.#sayLead(lead);
        // Only the joints change with this target, so there is nothing to ask for until the hand lets go.
        if (also.length && !lead.others.length) return;
        this.#viewer?.follow("nothing");
        this.#ahead = script;
        await this.#run(script);
      } catch {
        // Something in the script cannot have this place. The page says what when the hand lets go here.
      }
      lead.slow = performance.now() - start > LEAD_MS ? lead.slow + 1 : 0;
    }
    lead.isAsking = false;
  }

  /** The person stands as the scene has them. */
  #straighten(): void {
    this.#viewer?.unbend();
    void this.#findLimbs();
  }

  /** Bends the person after the hand, one body at a time and always for the newest place. The text waits until the hand lets go. */
  async #bend(taken: Bending): Promise<void> {
    if (taken.isAsking) return;
    taken.isAsking = true;
    await this.#aiming;
    const say = (far: boolean | undefined, reached: string | null) => {
      const name = nameOf(taken.limb);
      this.#set({ gesture: far ? `${name}, as far as it goes` : name, reached: far ? null : reached });
    };
    while (this.#bending === taken && (taken.at !== taken.seen?.at || this.document.settled !== taken.seen.script) && taken.slow < 2 && !this.#state.busy && this.#canEdit) {
      // Someone else changed the script, and `#show` goes on from here with the scene of that.
      if (!taken.needsScene && this.#drawn !== this.document.settled) break;
      const { at: asked } = (taken.seen = { at: taken.at, script: this.document.settled });
      const start = performance.now();
      try {
        const bent = taken.needsScene ? null : await this.#engine.bend(taken.seen.script, taken.part, taken.limb, asked);
        if (this.#bending !== taken) return;
        if (bent && this.#viewer?.bend(bent)) {
          this.#viewer.follow("nothing");
          this.#putLimbs(bent.points);
          say(bent.far, bent.own.join(", "));
          continue;
        }
        taken.needsScene = true;
        const { script, far } = await this.#engine.put(taken.seen.script, taken.part, taken.limb, asked);
        if (this.#bending !== taken) return;
        say(far, new RegExp(`\\b${taken.limb}=\\(([^)]*)\\)`).exec(script)?.[1] ?? null);
        this.#viewer?.follow("nothing");
        this.#ahead = script;
        await this.#run(script);
      } catch {
        // Something in the script cannot have this place. The page says what when the hand lets go here.
      }
      taken.slow = performance.now() - start > SLOW_BEND_MS ? taken.slow + 1 : 0;
    }
    taken.isAsking = false;
  }

  #underHandle(limb: string, [x, y, z]: Vec3): Vec3 {
    return [x, y, limb === "head" ? z - OVER_HEAD * IN_A_METRE[this.#state.unit] : z];
  }

  /** Puts handles on the selected person. Only a script with one asks for them. */
  async #findLimbs(): Promise<void> {
    const { selection, selected, shared } = this.#state;
    const script = this.#drawn;
    const part = selection.length === 1 && !shared && this.#canEdit && script !== null && /\bperson\s*\(/.test(script) ? selected : null;
    if (part !== this.#posed) this.#showLimbs(part, null);
    if (part === null) return;
    const person = await this.#engine.points(script!, part).catch(() => null);
    if (this.#disposed || this.#posed !== part || this.#drawn !== script) return;
    this.#showLimbs(part, person?.points ?? null);
    this.#prepare();
  }

  #showLimbs(part: string | null, points: Points | null): void {
    this.#posed = part;
    this.#putLimbs(points ?? {});
    const canPose = points !== null;
    if (canPose !== this.#state.canPose) this.#set({ canPose });
  }

  #putLimbs(points: Partial<Points>): void {
    const over = OVER_HEAD * IN_A_METRE[this.#state.unit];
    this.#viewer?.holdLimbs(Object.entries(points).map(([name, [x, y, z]]) => ({ name, at: [x, y, name === "head" ? z + over : z] })));
  }

  /** The first move of a hand would wait for this. It is work of the engine, and the page goes on. */
  #prepare(): void {
    if (this.#state.tool !== "pose" || !this.#state.canPose || this.#posed === null || this.#drawn === null || this.#bending) return;
    void this.#engine.ready(this.#drawn, this.#posed).catch(() => {});
  }

  /** The first scene with a target waits for the code that moves it, and only its handles come later. */
  #hold(rig: Rig | null, isAhead = false): void {
    this.#rig = rig;
    const joints = rig && Joints.open(rig);
    this.#viewer?.hold(joints, isAhead);
    if (rig && !joints) void Joints.load().then(() => this.#rig === rig && !this.#disposed && this.#hold(rig, isAhead), () => {});
  }

  /** Goes back when the engine does not take this width for an edge, and says which one it takes. */
  async #checkWidth(change: Change, { part, step, width }: { part: string; step: number; width: number }, before: string, script: string, ran: Promise<RunResult | null>): Promise<void> {
    const isStill = () => !this.#disposed && this.document.text === script;
    const choice = this.#choices.get(before);
    // Most widths fit, and then nothing in the scene talks about this one.
    if (!saidOf(await ran).some((words) => words.includes(`width=${width}`)) || !isStill()) return;
    const refusal = (await this.#engine.width(script, part, step, width).catch(() => null))?.refusal;
    if (!refusal || !isStill()) return;
    let other: number | null = null;
    for (const next of refusal.others) {
      const another = carry(before, [part], withWidth(change, next));
      const answer = another !== null && (await this.#engine.width(another, part, step, next).catch(() => null));
      if (!isStill()) return;
      if (answer && answer.isTaken) {
        // The edge may have that width already.
        if (another !== before) other = next;
        break;
      }
    }
    if (!this.document.takeBack()) return;
    if (choice && this.#state.selected === part) this.#choices.set(before, (this.#chosen = { ...choice }));
    this.#keep();
    this.#noteHistory();
    await this.#run(before, false);
    if (this.#disposed || this.document.text !== before) return;
    const take = () => this.change(withWidth(change, other!), "keep");
    this.#set({ refusal: { label: change.kind === "round" ? (change.isRound ? "Round" : "Chamfer") : "bevel width", words: refusal.words, instead: other === null ? null : { width: other, take } } });
  }

  /** Takes back the last thing that the person did, also when the engine still works on it. */
  undo(): void {
    if (!this.takeBackUnwritten()) this.document.undo();
  }

  /** What was undone before does not come back over something newer. */
  redo(): void {
    if (!this.#hasUnwritten) this.document.redo();
  }

  /** Whether the person did something that the script has not as a step yet. */
  get #hasUnwritten(): boolean {
    return this.#isUnwritten || this.#aims.length > 0 || this.#waiting !== null || this.document.text !== this.document.settled;
  }

  #noteUnwritten(isUnwritten: boolean): void {
    if (this.#isUnwritten === isUnwritten) return;
    this.#isUnwritten = isUnwritten;
    this.#noteHistory();
  }

  /**
   * Takes back what is in the hand, or what the engine still works on, and leaves every step as it is.
   * An answer that comes later is for nobody. Returns false when there is nothing like that.
   */
  takeBackUnwritten(): boolean {
    if (this.#state.busy) return false;
    if (this.keys.state.by !== null) {
      this.keys.letGo(false);
      return true;
    }
    if (this.#viewer?.key("Escape", false)) return true;
    if (!this.#hasUnwritten) return false;
    const aim = this.#aims.at(-1);
    if (aim) {
      this.#dropAim(aim);
      return true;
    }
    this.#waiting = null;
    const [shown, isDone] = [this.document.text, this.#isUnwritten && this.document.text !== this.document.settled];
    this.cancelChange();
    if (!isDone) return true;
    // The hand was done, so what the screen had is a step, and redo brings it back.
    void this.#write(shown, this.#state.selection, false);
    this.document.undo();
    return true;
  }

  cancelChange(): void {
    this.keys.forget();
    this.#viewer?.holdInstant(null);
    this.#dropBrush();
    this.#noteUnwritten(false);
    this.#pulling = null;
    if (this.#state.piece?.pulled) this.#set({ piece: { ...this.#state.piece, pulled: 0 } });
    const sizing = this.#sizing;
    this.#sizing = null;
    // The panel has the last measure of the hand, and goes back to the one of the script.
    if (sizing?.measured && this.#state.extent === sizing.shown) this.#set({ extent: { ...sizing.measured } });
    const copying = this.#copying;
    this.#copying = this.#early = null;
    const isBack = this.document.restore();
    this.#noteHistory();
    if (!isBack) return;
    if (copying && this.#state.selected === copying.names.at(-1)) this.#choose(copying.from, false);
    void this.#run(this.document.text);
  }

  // Other people

  /** Whether somebody else has a value in the hand that this would change. Then this hand lets go, and the page says who has it. */
  #isTaken(script: string): boolean {
    const holder = this.#together?.holder(() => differences(this.document.text, script));
    if (!holder) return false;
    if (this.keys.state.by !== null) this.keys.letGo(false);
    else if (!this.#viewer?.key("Escape", false)) this.cancelChange();
    this.#sayStuck({ who: holder, why: "is changing this" });
    return true;
  }

  #sayStuck(stuck: NonNullable<State["stuck"]>): void {
    clearTimeout(this.#unstuck);
    this.#set({ stuck });
    this.#unstuck = window.setTimeout(() => this.#set({ stuck: null }), STUCK_MS);
  }

  get #canEdit(): boolean {
    return this.#state.room?.canEdit ?? true;
  }

  /** The view moves what is in the hand, and the text has that move too. Both together would move it twice. */
  #beforeHand(): string {
    const { settled } = this.document;
    const copies = this.#copying && copyParts(settled, this.#copying.from);
    if (copies && copies.names.length < this.#copying!.names.length) {
      this.cancelChange();
      return this.document.text;
    }
    this.#underHand = { script: copies?.script ?? settled, names: copies?.names ?? this.#state.selection };
    return this.#underHand.script;
  }

  /** Makes a room with this scene, goes into it, and resolves with the link to edit it. */
  async invite(): Promise<string> {
    this.disconnectMcp();
    this.#isInviting = true;
    try {
      void this.#keepInAddress();
      // It may take long, and the script can change until it is here.
      const { Together } = await loadRooms();
      // The server looks at the size when it makes a room, and says what is wrong with it.
      if (this.document.settled.length > LIMITS.script) this.#unused = null;
      const isNew = !this.#unused;
      const key = (this.#unused ??= await makeRoom(this.document.settled));
      await this.#enter(Together, key, true);
      await this.#until(() => this.#state.room !== null || !this.#together, JOIN_MS);
      if (this.#state.room) {
        this.#unused = null;
        count("shared");
        history.replaceState(null, "", toHash(key));
        this.#project?.keep({ script: this.document.settled, room: key.code });
        this.#noteFiles("Your friends do not get");
        return this.#state.room.links.edit!;
      }
      this.#together?.leave();
      this.#together = null;
      if (isNew || this.#unused) throw new Error("The shared scene could not be reached.");
    } finally {
      this.#isInviting = false;
    }
    // The room of the last time is gone.
    return this.invite();
  }

  /** Until the shared scene has the script, a reload finds it in the address when it is not on the disk. */
  async #keepInAddress(): Promise<void> {
    if (this.#project?.isKept && !this.#project.notKept) return;
    const script = this.document.settled;
    // One that is too long for a link is too long for a room as well, and the server says so.
    const address = await toLink(script, location.href).catch(() => null);
    if (address && this.#isInviting && script === this.document.settled) history.replaceState(null, "", address);
  }

  rename(name: string): void {
    this.#together?.rename(name);
  }

  /** Follows the camera of a person. The same person again stops it. */
  follow(person: number): void {
    this.lookThroughCamera(false);
    this.#together?.follow(this.#together.following === person ? null : person);
  }

  /** Goes on alone, with a copy of the scene when it is here. */
  leaveRoom(): void {
    this.#together?.leave();
    if (this.#state.opening) return this.#startOver();
    this.#project?.note({ room: null, rest: null });
    this.#alone();
  }

  /** Deletes the shared scene for everyone. Returns false when the server does not say that it did. */
  deleteRoom(): Promise<boolean> {
    this.#together?.delete();
    return this.#until(() => this.#state.room === null, DELETE_MS);
  }

  /** Whether it is so before that time is over. */
  #until(isSo: () => boolean, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const look = () => isSo() && done(true);
      const done = (isDone: boolean) => {
        clearTimeout(timer);
        stop();
        resolve(isDone);
      };
      const timer = setTimeout(() => done(false), ms);
      const stop = this.subscribe(look);
      look();
    });
  }

  /** Goes into the room of a link. Until its script is here, there is nothing to write in. */
  async #open(key: Key): Promise<void> {
    this.document.lock(true);
    setTimeout(() => this.#state.opening === "soon" && this.#set({ opening: "late" }), JOIN_MS);
    try {
      const { Together } = await loadRooms();
      // The person may have left in the meantime.
      if (!this.#disposed && this.#invited) await this.#enter(Together, key, false);
    } catch (error) {
      if (this.#invited) this.#cannotEnter(explainLostFile(error, "Reload the page to open the shared scene.")?.text ?? "The shared scene could not be opened. Reload the page to try again.");
    }
  }

  async #enter(rooms: typeof Together, key: Key, isMaker: boolean): Promise<void> {
    const rest = this.#project?.rest && this.#project.room?.code === key.code ? fromBase64(this.#project.rest) : null;
    const host: RoomHost = {
      document: this.document,
      viewer: () => this.#viewer,
      isBusy: () => this.#state.busy || this.#isInviting,
      joined: () => {
        this.document.lock(!this.#canEdit || this.#state.busy);
        this.#set({ opening: null });
        this.#project?.note({ script: this.document.settled });
        if (!this.#state.ready) void this.#runUnlessFallen(false);
        this.#choose(this.#state.selection, false);
      },
      received: (at) => this.#received(at),
      changed: (room) => {
        this.#set({ room });
        if (room.isLive) this.#hush();
      },
      ended: (why) => this.#ended(why),
      busy: (isDay) => {
        if (!isDay && this.#busy === BUSY) return;
        this.#hush();
        const opens = rest && key.access === "edit" ? "Your changes are kept, and this page opens the scene" : "This page opens the scene";
        this.#busy = !isDay ? BUSY : `Shared scenes have reached their limit for today. ${this.#state.opening ? opens : "This page has your changes, and it connects again"} ${nextDay()}.`;
        this.#say(this.#busy, true);
        if (isDay && this.#state.opening) this.#set({ opening: "tomorrow" });
      },
      rest,
      keeps: (rest, isMine) => this.#keepsRest(rest, isMine),
      saved: (isSaved) => this.#saved(isSaved),
    };
    const together = await rooms.enter(key, host, isMaker);
    if (this.#disposed || !(isMaker || this.#invited)) {
      together.leave();
      return this.#set({ room: null });
    }
    this.#together = together;
    together.show({ builds: this.#state.busy });
  }

  /** Someone else changed the script. */
  #received(at: number): void {
    this.#project?.note({ script: this.document.settled });
    if (this.#built) this.#built.isShared = true;
    // The next piece of our own answer runs both.
    if (this.#arriving) return;
    const { text } = this.document;
    const isInHand = this.#state.gesture !== null;
    // It is not new, but it can have a slow line in it that the model just wrote.
    if (!this.#together?.someoneBuilds) {
      const script = isInHand ? this.#beforeHand() : text;
      return void this.#run(script, this.#engine.isOnTrial(script));
    }
    // The whole scene comes when the hand lets go.
    if (isInHand) return;
    if (this.#together.following === null) this.#viewer?.follow("changes");
    const end = text.indexOf("\n", at);
    const script = runnablePrefix(text.slice(0, at)) + (end < 0 ? "" : text.slice(end + 1));
    this.#runLive(script, this.#engine.isOnTrial(script));
  }

  /** Goes to the project at once: the person may close the page right after a word. */
  #keepsRest(rest: Uint8Array | null, isMine: boolean): void {
    this.#project?.note({ script: this.document.settled, rest: rest && base64(rest) });
    if (rest && isMine) this.#project?.secure();
  }

  /** While the server cannot save the scene, everybody has a copy, also who only looks. */
  #saved(isSaved: boolean): void {
    if (!isSaved) this.#project?.secure();
    this.#say(this.#canEdit ? NOT_SAVED.edit : NOT_SAVED.view, !isSaved);
  }

  /** Why the server does not let this page in. */
  #busy: string | null = null;

  #hush(): void {
    if (this.#busy) this.#say(this.#busy, false);
    this.#busy = null;
  }

  /** Stands in the conversation once, for as long as it is so. */
  #say(text: string, isSo: boolean): void {
    const { log } = this.#state;
    const rest = log.filter((entry) => entry.kind !== "problem" || entry.text !== text);
    if (isSo && rest.length === log.length) this.#log({ kind: "problem", text, fix: null });
    if (!isSo && rest.length < log.length) this.#set({ log: rest });
  }

  #ended(why: Closed): void {
    if (this.#isInviting) {
      this.#together = this.#unused = null;
      // `invite` looks again.
      return this.#set({});
    }
    const isGone = why !== Closed.Full;
    if (this.#state.opening) return this.#cannotEnter(isGone ? "This shared scene does not exist." : "This shared scene is full.", isGone);
    this.#log({ kind: "problem", text: ENDED[why] ?? "The shared scene ended.", fix: null });
    this.#project?.note({ room: null, rest: null });
    this.#alone();
  }

  #cannotEnter(text: string, isGone = false): void {
    this.#startOver(isGone);
    this.#log({ kind: "problem", text, fix: null });
  }

  /**
   * Goes on without the scene of the link. The link stays in the address bar, so that loading the page
   * again tries again, and what the person writes until then goes to a project of its own. When the
   * shared scene is gone, the copy that this browser has of it takes its place.
   */
  #startOver(isGone = false): void {
    const own = this.#project?.isKept ? this.#project : null;
    const takesPlace = isGone && own !== null;
    const { script, name } = own ? { script: own.script, name: `${own.state.name} copy` } : LAMP;
    if (takesPlace) own.note({ room: null, rest: null });
    else if (this.#project) this.#use(this.#project.apart({ name, script }));
    this.#alone(takesPlace ? undefined : location.href);
    this.#set({ opening: null });
    this.document.write(script, 0);
    this.#isLinked = false;
    this.#runFirst();
  }

  #alone(address = location.pathname): void {
    // Why it ended is said by itself.
    this.#hush();
    for (const text of Object.values(NOT_SAVED)) this.#say(text, false);
    this.#together = null;
    this.#invited = null;
    this.#set({ room: null });
    history.replaceState(null, "", address);
    this.document.lock(this.#state.busy);
    this.#choose(this.#state.selection, false);
  }

  // Files

  /** Why a file that somebody drops now goes nowhere. */
  get takesNoFiles(): string | null {
    return closed(this.#state, !missingFrom(this.document.settled, this.#files).length);
  }

  /** Where an image goes that somebody drops here. Beside the view, that is the selected part. */
  spotAt(x: number, y: number): ImageSpot {
    const under = this.#viewer?.under(x, y);
    if (under === undefined) return this.#selectedSpot;
    if (!under) return null;
    return this.#spotOn(under.part, this.#chosenFace?.part === under.part ? this.#chosenFace : null);
  }

  /** One image over a whole person would cover the face, the clothes and the hair with the same picture. */
  #spotOn(part: string, piece: Piece | null): ImageSpot {
    const script = this.document.settled;
    const source = isSet(part) ? copiedFrom(script, baseOf(part)) : part;
    return !piece && source && isPerson(script, source) ? "beside" : { part, piece };
  }

  /** An edge has no place for an image. */
  get #chosenFace(): Piece | null {
    const piece = this.#chosen?.piece;
    return piece && !piece.edge ? piece : null;
  }

  get #selectedSpot(): ImageSpot {
    const { selected } = this.#state;
    return selected === null ? null : this.#spotOn(selected, this.#chosenFace);
  }

  /** Marks what gets an image that is let go here, and says it in words. */
  offer(x: number, y: number): string {
    const spot = this.spotAt(x, y);
    if (spot === "beside") {
      this.#viewer?.mark(null);
      return "Put beside the scene";
    }
    this.#viewer?.mark(spot?.part ?? null);
    return spot ? `${ON}${spot.piece ? "the chosen face of " : ""}${spot.part}` : "Drop to add";
  }

  /** Asks the person for files, as if they had dropped them. */
  pickFiles(): void {
    const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, accept: ACCEPTED });
    input.onchange = () => void this.take([...input.files!]);
    input.click();
  }

  /** Puts what is in the files beside the scene, after those of before, so each finds its own name and place. */
  take(files: readonly File[], spot = this.#selectedSpot): Promise<void> {
    // What went wrong with those does not stop these.
    return (this.#taking = this.#taking.catch(() => {}).then(() => this.#takeAll(files, spot)));
  }

  async #takeAll(dropped: readonly File[], spot: ImageSpot): Promise<void> {
    const { files, refused } = await whole(dropped);
    // A version can have another file of the same name.
    await this.#bringAll();
    for (const { name, why } of refused) this.#refuse(`${name}: ${why}`);
    const taken: Taken[] = [];
    // The size of the scene before the first one, so that the next ones do not grow with it.
    const like = this.#viewer?.bounds() ?? null;
    let shown = performance.now();
    let isShown = true;
    for (const file of files) {
      try {
        // A part has room for one image, so the others get a place of their own.
        const one = await this.#take(file, like, taken, taken.some(({ isOn }) => isOn) ? null : spot);
        if (one) taken.push(one);
        isShown = false;
      } catch (error) {
        this.#refuse(`${file.name}: ${(error as Error).message}`);
      }
      // A scene for each file of a kit would take most of the time, and nobody would see one of them.
      if (isShown || performance.now() - shown < SHOW_MS) continue;
      await this.#runKept();
      shown = performance.now();
      isShown = true;
    }
    const result = isShown ? null : await this.#runKept();
    const last = taken.findLast(({ fills, isOn }) => fills || isOn)?.part;
    // What the person has in the hand stays there.
    if (last && result?.ok !== false && this.#state.gesture === null && this.#state.parts.some(({ name }) => name === last)) this.select(last, true);
    const turned = taken.filter(({ isYUp }) => isYUp).map(({ name }) => name);
    if (turned.length) this.#log({ kind: "notice", text: `${turned.join(", ")} came in with Y up, as most files of that program are. If a part lies down, turn off "Y up" on it.` });
    if (this.#together) this.#noteFiles("The others in this scene do not have", taken.map(({ name }) => name));
  }

  /** Whoever sees a part may load the page again at once, so its file has to be on the disk by then. */
  async #runKept(): Promise<RunResult | null> {
    await this.#project?.settled();
    return this.#disposed ? null : this.#run(this.document.text);
  }

  #refuse(text: string): void {
    const { room, error, absent } = this.#state;
    // Who can only look has no conversation, and reads it where the script asks for the file.
    if (room && !room.canEdit && error?.file) this.#set({ error: { ...error, message: `${text.replace(/\.$/, "")}. Drop ${error.file}, or choose it here.` } });
    else if (room && !room.canEdit && absent.length) this.#set({ absentWhy: `${text.replace(/\.$/, "")}.` });
    else this.#log({ kind: "problem", text, fix: null });
  }

  /** Writes a file that is new in the script, and gives nothing for one that the script waits for. Fails with why it cannot be used. */
  async #take(file: File, like: Box | null, before: readonly Taken[], spot: ImageSpot): Promise<Taken | null> {
    const kind = kindOf(file.name);
    if (/\.webp$/i.test(file.name)) throw new Error("no script can use a WebP. Save it as PNG or JPEG.");
    if (!kind) throw new Error("drop a model (GLB, OBJ, STL), a drawing (SVG, DXF), an image (PNG, JPEG), a font (TTF) or a table (CSV).");
    if (file.size > LARGEST_FILE) throw new Error(TOO_LARGE);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (kind === "image") return this.#takeImage(file, bytes, like, before, spot);
    return kind === "table" ? this.#takeTable(file.name, bytes) : this.#takeShape(kind, file.name, bytes, like, before);
  }

  /** Beside the scene and those `before` it. */
  async #takeShape(kind: ShapeKind, called: string, bytes: Uint8Array, like: Box | null, before: readonly Taken[]): Promise<Taken | null> {
    const { name, isWanted } = this.#nameFor(called, bytes);
    // Fails when the engine cannot read it, before it has the name of the right file.
    const box = await this.#engine.measure(name, bytes, this.#state.unit);
    if (!(await this.#isNew(name, bytes, isWanted))) return null;
    const scene = around([this.#viewer?.bounds() ?? [], before.flatMap(({ fills }) => fills ?? [])].flat());
    const { script, part, fills } = lineFor(this.document.settled, { kind, name, box }, scene, like, this.#state.unit);
    this.#viewer?.follow(scene ? "changes" : "scene");
    this.#add(script);
    return { name, part, fills, isYUp: box.isYUp };
  }

  /** On the part that it was dropped on, or on a plate of its own. */
  async #takeImage(file: File, bytes: Uint8Array, like: Box | null, before: readonly Taken[], spot: ImageSpot): Promise<Taken | null> {
    sidesOf(bytes);
    // The browser reads it beside the page, and turns a photo that says so.
    const seen = await createImageBitmap(file).catch(() => {
      throw new Error("it is damaged, and nobody can read it. Save it again.");
    });
    const { width, height } = seen;
    const label = !!spot && spot !== "beside" && showsPaint(seen, bytes);
    seen.close();
    const { name, isWanted } = this.#nameFor(file.name, bytes);
    const on = spot && spot !== "beside" && !isWanted ? this.#paintable(spot) : null;
    if (!(await this.#isNew(name, bytes, isWanted))) return null;
    if (on) {
      const geometry = this.#state.parts.find(({ name }) => name === on.part)?.geometry;
      const patterned = this.materials.get(geometry ?? "")?.some((material) => material.patterned);
      const script = paintImage(this.document.settled, on.source, { file: name, size: [on.size, (on.size * height) / width], label, faces: on.faces, patterned });
      if (script === null) throw new Error(`${on.part} is no longer in the script.`);
      this.#viewer?.follow("nothing");
      this.#add(script);
      return { name, part: on.part, fills: null, isOn: true };
    }
    const scene = around([this.#viewer?.bounds() ?? [], before.flatMap(({ fills }) => fills ?? [])].flat());
    const { script, part, fills } = writePlate(this.document.settled, name, { width, height }, scene, like, this.#state.unit);
    this.#viewer?.follow(scene ? "changes" : "scene");
    this.#add(script);
    return { name, part, fills };
  }

  /** The part of the script that an image on this part goes to, and how wide it is there. Fails with why nobody can put one on it. */
  #paintable({ part, piece }: Exclude<ImageSpot, "beside" | null>): { part: string; source: string; size: number; faces?: string } {
    const script = this.document.settled;
    const isCopied = isSet(part);
    const name = isCopied ? baseOf(part) : part;
    const source = isCopied ? copiedFrom(script, name) : this.#statementOf(part) ? part : null;
    if (!source) {
      throw new Error(isCopied ? `the script paints the copies of ${name} in their inst(). Take the color out of that line, and drop the image again.` : `no line of the script makes only ${part}, so there is no place to write the image.`);
    }
    const size = Math.max(...(this.#viewer?.sizeOf(part) ?? [1]));
    if (!piece) return { part, source, size };
    const faces = this.#viewer?.sideOf(piece);
    if (!faces) throw new Error(`the script has no word for only this face of ${part}. Press Escape to let go of the face, and the image goes on the whole part.`);
    return { part, source, size, faces };
  }

  /** The scene shows nothing of a table, so the page says that it is there. */
  async #takeTable(called: string, file: Uint8Array): Promise<Taken | null> {
    const table = readTable(file);
    const { name, isWanted } = this.#nameFor(called, file);
    if (!(await this.#isNew(name, file, isWanted))) return null;
    const { script, part } = writeTable(this.document.settled, name, table);
    this.#add(script);
    const rows = table.rows(table.separator).length - Number(table.hasHeader);
    this.#log({ kind: "notice", text: `${name} is in the script as ${part}, with ${rows} ${rows === 1 ? "row" : "rows"}.` });
    return { name, part, fills: null };
  }

  #nameFor(called: string, bytes: Uint8Array): { name: string; isWanted: boolean } {
    const wanted = missingFrom(this.document.settled, this.#files);
    const name = nameFor(called, bytes, this.#files, wanted);
    return { name, isWanted: wanted.includes(name) };
  }

  /** Gives it to the engine. Resolves with whether it still needs a line in the script. */
  async #isNew(name: string, bytes: Uint8Array, isWanted: boolean): Promise<boolean> {
    if (!isWanted) this.#mayChange();
    await this.#give(name, bytes, isWanted);
    // The script came from somewhere else, and this is the file that it waits for.
    if (isWanted) return false;
    // The model or someone else can have started in the meantime.
    this.#mayChange();
    return true;
  }

  /** One file is one step to undo. */
  #add(script: string): void {
    this.document.write(script, ++this.#turn);
    this.#keep();
    this.#noteHistory();
  }

  #mayChange(): void {
    const why = closed(this.#state);
    if (why) throw new Error(`${why}.`);
  }

  /** Wait for the engine to accept the file before changing the script. */
  async #give(name: string, bytes: Uint8Array, isWanted = false): Promise<void> {
    await this.#engine.give(name, bytes);
    this.#files.set(name, bytes);
    // The scene of a link is of whoever opens it. A shared one is of the others, until somebody here changes it.
    this.#project?.keepFiles(isWanted && !this.#together && !this.#invited);
  }

  /** A link and a shared scene only have the script. */
  #noteFiles(who: string, files: Iterable<string> = this.#files.keys(), then = "They can drop the same file on their page."): void {
    const used = missingFrom(this.document.settled, new Map());
    const names = [...files].filter((name) => used.includes(name));
    const text = `${who} ${names.join(", ")}. ${then}`;
    const isSaid = this.#state.log.some((entry) => entry.kind === "notice" && entry.text === text);
    if (names.length && !isSaid) this.#log({ kind: "notice", text });
  }

  /** Puts a link to this scene in the address bar and in the clipboard. Returns false when it is only in the first. */
  share(): Promise<boolean> {
    const { parts, hidden, shading } = this.#state;
    const seen = { pose: this.#viewer?.pose ?? null, shading, hidden: parts.map(({ name }) => name).filter((name) => hidden.has(name)) };
    const link = toLink(this.document.text, location.href, seen).then((address) => {
      history.replaceState(null, "", address);
      count("shared");
      return address;
    });
    this.#noteFiles("Who opens the link does not get");
    return copy(link);
  }

  async download(format: Format): Promise<boolean> {
    const { absent, hidden } = this.#state;
    save(new Blob([await this.#engine.export(format, [...hidden])]), format);
    // The other formats have no images.
    if (format === "glb") this.#noteFiles("The downloaded file does not get", absent, "It is grey there. Drop it on this page and download again.");
    else this.#noteStill();
    count("downloaded");
    return true;
  }

  /** The file for a 3D printer. `isFlat` lays every part on its best side, beside the others. */
  async print(isFlat: boolean): Promise<boolean> {
    return this.#saveTold((hidden) => this.#engine.print(hidden, isFlat), "3mf", isFlat ? "alchemesh-laid-flat" : undefined);
  }

  /** The file for a CAD program. */
  async step(): Promise<boolean> {
    return this.#saveTold((hidden) => this.#engine.step(hidden), "step");
  }

  /** Saves a file, and says what the person has to know about it. */
  async #saveTold(make: (hidden: string[]) => Promise<ToldFile>, format: Format, name?: string): Promise<boolean> {
    const { hidden, parts } = this.#state;
    const { bytes, warning } = await make([...hidden]);
    save(new Blob([bytes]), format, name);
    // The scene can be another one by now.
    if (this.#state.parts === parts) this.#set({ aboutFile: warning });
    this.#noteStill();
    count("downloaded");
    return true;
  }

  /** The person read what there is to know about the last file. */
  closeAboutFile(): void {
    this.#set({ aboutFile: null });
  }

  /** Saves what the person sees as a large picture. */
  async savePicture(hasBackground: boolean): Promise<boolean> {
    // Drawing it stops the page, so the button says first that it works.
    await new Promise((resolve) => setTimeout(resolve, BREATH_MS));
    const canvas = this.#viewer?.picture(hasBackground);
    if (!canvas) return false;
    save(await canvas.convertToBlob({ type: "image/png" }), "png");
    count("downloaded");
    return true;
  }

  /** The view goes with the first camera of the script, and shows what a video from it has. The person gets it back when they move it. */
  lookThroughCamera(isThrough = !this.#state.isThroughCamera): void {
    if (isThrough === this.#state.isThroughCamera || (isThrough && !this.#state.hasCamera)) return;
    this.#set({ isThroughCamera: isThrough });
    if (!isThrough) return this.#preview();
    if (this.#together?.following) this.#together.follow(null);
    void this.#findCameras();
  }

  /** Opens the panel for a video, with what the person chose the last time. */
  film(): void {
    if (this.#state.video) return;
    this.#set({ video: { setup: this.#videoSetup, cameras: null, isPossible: null, done: null, hasFailed: false } });
    this.#preview();
    void this.#findCameras(true);
    void this.#askForVideo();
  }

  setVideo(change: Partial<VideoSetup>): void {
    const { video } = this.#state;
    if (!video || video.done !== null) return;
    this.#videoSetup = { ...video.setup, ...change };
    this.#set({ video: { ...video, setup: this.#videoSetup, hasFailed: false } });
    this.#preview();
    if (change.shape || change.lines || change.rate) void this.#askForVideo();
  }

  /** Closes the panel. A video that is being made ends there, without a file. */
  leaveVideo(): void {
    this.#filming?.abort();
    this.#filming = null;
    this.#set({ video: null });
    this.#preview();
  }

  /** Makes the file. The page is free from here on, and what changes in the scene is not in the video. */
  async makeVideo(): Promise<void> {
    const { video, time } = this.#state;
    if (!video?.isPossible || video.done !== null || !time) return;
    const { shape, lines, rate, look } = video.setup;
    const filming = (this.#filming = new AbortController());
    const recording = this.#viewer?.record({ look, aspect: aspectOf(shape), camera: this.#filmedBy }, sizeOf(shape, lines), framesIn(time.length, rate));
    if (!recording) return;
    this.#set({ video: { ...video, done: 0, hasFailed: false } });
    this.#preview();
    const note = (change: Partial<VideoState>) => this.#state.video && this.#set({ video: { ...this.#state.video, ...change } });
    try {
      const { write } = await persist(() => import("../video/write.ts"));
      filming.signal.throwIfAborted();
      const file = await write(recording, lines, rate, filming.signal, (frames) => note({ done: frames / recording.frames }));
      if (filming.signal.aborted) return;
      save(file, "mp4");
      count("downloaded");
      this.leaveVideo();
      void this.#tell("download-video", Promise.resolve(true));
    } catch {
      if (filming.signal.aborted) return;
      note({ done: null, hasFailed: true });
      this.#preview();
    } finally {
      recording.dispose();
    }
  }

  /** The camera of the script that the person chose, when it is still there. */
  get #filmedBy(): ScriptCamera | null {
    const { video } = this.#state;
    return this.#cameras.find(({ name }) => name === video?.setup.camera) ?? null;
  }

  /** The view shows the video until it is being made, or what the camera of the script sees. */
  #preview(): void {
    const { video, isThroughCamera } = this.#state;
    const [camera] = this.#cameras;
    if (video?.done === null) this.#viewer?.preview({ look: video.setup.look, aspect: aspectOf(video.setup.shape), camera: this.#filmedBy });
    else this.#viewer?.preview(isThroughCamera && camera ? { look: "shown", aspect: aspectOf("16:9"), camera, endsWithClick: true } : null);
  }

  /** The scene has its cameras only after somebody asks. The first one of the script is the one to start with. */
  async #findCameras(isFirst = false): Promise<void> {
    const cameras = await this.#engine.cameras().catch(() => []);
    if (this.#disposed) return;
    this.#cameras = cameras;
    // Such as one in a function that nothing calls.
    if (!cameras.length) this.#set({ hasCamera: false, isThroughCamera: false });
    const { video } = this.#state;
    if (!video) return this.#preview();
    const names = cameras.map(({ name }) => name);
    const isGone = video.setup.camera !== null && !names.includes(video.setup.camera);
    const camera = (isFirst && video.setup.camera === null) || isGone ? (names[0] ?? null) : video.setup.camera;
    this.#set({ video: { ...video, cameras: names, setup: { ...video.setup, camera } } });
    if (video.done === null) this.#preview();
  }

  async #askForVideo(): Promise<void> {
    const { shape, lines, rate } = this.#videoSetup;
    const isPossible = await canWrite(...sizeOf(shape, lines), rate);
    const { video } = this.#state;
    // The look and the camera can be others by now, and the answer is not about them.
    const now = this.#videoSetup;
    if (video && now.shape === shape && now.lines === lines && now.rate === rate) this.#set({ video: { ...video, isPossible } });
  }

  /** Gives up a scene that takes too long. The script stays, and so does the last scene. */
  halt(): void {
    this.#engine.stop();
  }

  /** Runs the script again, for as long as it takes. */
  calculate(): void {
    void this.#run(this.document.text, false);
  }

  /** Hides the parts, or shows them when none of them is on the screen. */
  toggleHidden(parts: readonly string[]): void {
    // A chosen copy goes back to its set first, and goes away with it.
    if (this.#apart.length && parts.includes(this.#ownSet ?? "")) this.select(this.#ownSet, false);
    const hidden = new Set(this.#state.hidden);
    const hides = parts.some((part) => !hidden.has(part));
    for (const part of parts) hides ? hidden.add(part) : hidden.delete(part);
    this.#hide(hidden);
  }

  /** A new name can be one that a hidden part had before it was deleted. */
  #reveal(names: readonly string[]): void {
    const { hidden } = this.#state;
    if (names.some((name) => hidden.has(name))) this.#hide(new Set([...hidden].filter((name) => !names.includes(name))));
  }

  #hide(hidden: ReadonlySet<string>): void {
    this.#set({ hidden });
    this.#viewer?.hide(hidden);
  }

  shade(shading: Shading): void {
    this.#set({ shading });
    this.#viewer?.shade(shading);
  }

  // The conversation

  chooseModel(model: ModelId): void {
    const isOther = modelOf(model).maker !== modelOf(this.#state.model).maker;
    // An account that has nothing yet is still the one that the person just connected, whichever model they take.
    const isKnown = this.#spokenTo?.startsWith(`${this.#connection?.id}/`);
    this.#set({ model, ...(isOther && isKnown && { along: false }) });
    this.#noteSpoken();
  }

  /** Puts pictures beside the next message, in the order of the files. */
  async attach(files: readonly File[]): Promise<void> {
    const most = this.mostPictures;
    const free = Math.max(0, most - this.#state.attached.length);
    const pictures = files.filter(isPicture);
    const added = pictures.slice(0, free).map((file): [File, Attached] => [file, { id: crypto.randomUUID(), url: "", reference: null }]);
    const problems = files.filter((file) => !isPicture(file)).map(({ name }) => `${name} is no picture. Use a PNG, a JPEG or a WebP.`);
    const over = pictures.length - added.length;
    if (over) problems.push(`A message takes ${most} pictures. ${over} ${over === 1 ? "is" : "are"} not here.`);
    this.#set({ attached: [...this.#state.attached, ...added.map(([, one]) => one)], attachProblem: problems.join(" ") || null });
    // One after the other: a phone has no memory for ten open photos.
    for (const [file, { id }] of added) {
      try {
        const reference = await toReference(file);
        const url = toUrl(reference.full);
        this.#set({ attached: this.#state.attached.map((one) => (one.id === id ? { id, url, reference } : one)) });
      } catch (error) {
        problems.push((error as Error).message);
        // Both at once: a message that waits for this picture must not go without it.
        this.#set({ attached: this.#state.attached.filter((one) => one.id !== id), attachProblem: problems.join(" ") });
      }
    }
  }

  detach(id: string): void {
    URL.revokeObjectURL(this.#state.attached.find((one) => one.id === id)?.url ?? "");
    this.#set({ attached: this.#state.attached.filter((one) => one.id !== id), attachProblem: null });
  }

  /** Asks the person for pictures. A phone offers its camera too. */
  pickPictures(): void {
    const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, accept: PICTURES });
    input.onchange = () => void this.attach([...input.files!]);
    input.click();
  }

  /** Somebody holds files over the field of the message, or no more. */
  aim(isAimed: boolean): void {
    if (isAimed !== this.#state.isAimed) this.#set({ isAimed });
  }

  get mostPictures(): number {
    return (this.#connection || !this.#hasTrial ? ALL_REFERENCES : TRIAL_REFERENCES).most;
  }

  /** Sends a message: with the key of the person, with the free trial, or after they connect. */
  async ask(text: string, pictures = this.#state.attached): Promise<void> {
    if (!canAsk(this.#state)) return;
    this.#set({ attached: this.#state.attached.filter((one) => !pictures.includes(one)), attachProblem: null });
    const message: Message = { text, pictures };
    if (!this.#connection && !this.#hasTrial) return this.askToConnect("ways", message);
    count("asked");
    // Nobody but the demo knows what the demo said.
    if (this.#state.scripted) {
      this.#set({ scripted: false, log: [] });
      this.#recorder = this.#newRecorder();
    }
    const connection = this.#connection;
    const [agent, spokenTo] = [this.#agent, this.#spokenTo];
    const startsAnew = this.#state.moves && !this.#state.along;
    // Nobody else can read the thinking in a conversation, so another one gets the words at most.
    if (this.#state.moves) this.#agent = this.#newAgent({ about: agent.about, ...(!startsAnew && { said: agent.said, references: agent.references }) });
    this.#spokenTo = this.#recipient;
    const { said } = this.#agent;
    this.#noteSpoken();
    if (connection) {
      const { name, connect } = PROVIDERS[connection.provider];
      await this.#converse(message, () => connect(connection.key), this.#agent, this.#state.model, name, startsAnew);
    } else await this.#converse(message, trialLine, this.#agent, TRIAL_MODEL, null, startsAnew);
    // Nobody answered, so the messages of before are still with who had them.
    if (this.#agent.said === said) [this.#agent, this.#spokenTo] = [agent, spokenTo];
    else this.#set({ along: false });
    this.#noteSpoken();
    this.#rememberSaid();
  }

  /** Whether the messages of before go to the one that is connected, or to the one that gets connected next. */
  takeAlong(to: "along" | "alongNext", isWanted: boolean): void {
    this.#set({ [to]: isWanted });
  }

  /** Keeps the conversation in this browser with its project, or takes it out again. */
  remember(isWanted: boolean): void {
    this.#project?.keep({ conversation: isWanted ? this.#conversation : null });
  }

  /** The scene stays as it is. */
  clearConversation(): void {
    this.#agent = this.#newAgent();
    this.#recorder = this.#newRecorder();
    this.#earlier = [];
    this.#set({ log: [], scripted: false, along: false, alongNext: true, dollars: 0 });
    this.#noteSpoken();
    this.#rememberSaid();
  }

  /** Gives the person a file with all that happened, also in the middle of an answer. */
  saveConversation(): void {
    const page = { version: process.env.PAGE_VERSION!, engine: process.env.ENGINE_VERSION!, browser: navigator.userAgent, window: `${innerWidth} × ${innerHeight}` };
    const text = toFile({ page, earlier: this.#earlier, turns: this.#recorder.turns }, this.#keys);
    save(new Blob([text], { type: "application/json" }), "conversation.json");
  }

  get #conversation(): Remembered {
    return { said: recent(this.#agent.said), about: this.#agent.about, recipient: this.#spokenTo ?? this.#recipient };
  }

  /** The account and the company that get the next message. */
  get #recipient(): string {
    const { maker } = modelOf(this.#connection ? this.#state.model : TRIAL_MODEL);
    return `${this.#connection?.id ?? TRIAL}/${maker}`;
  }

  #rememberSaid(): void {
    if (!this.#disposed && this.#project?.conversation) this.#project.note({ conversation: this.#conversation });
  }

  #noteSpoken(): void {
    const spoken = this.#agent.said.length > 0;
    this.#set({ spoken, moves: spoken && this.#spokenTo !== this.#recipient, shown: this.#agent.references.length });
  }

  askToConnect(step: "ways" | "key", message: Message | null = this.#pendingMessage): void {
    this.#pendingMessage = message;
    this.#set({ connecting: step });
  }

  /** Returns the message that was waiting, so that it is not lost. */
  cancelConnect(): string | null {
    if (!this.#state.linked) this.disconnectMcp();
    const message = this.#pendingMessage;
    this.#pendingMessage = null;
    this.#set({ connecting: null, connectProblem: null, attached: [...(message?.pictures ?? []), ...this.#state.attached] });
    return message?.text ?? null;
  }

  useKey(key: string, kept: boolean): void {
    const connection: Connection = { provider: "anthropic", key, id: key === this.#connection?.key ? this.#connection.id : crypto.randomUUID() };
    keep(kept ? connection : null);
    this.#connect(connection);
  }

  /** Prepares the address where the person signs in, and waits for them to come back from it. */
  async offerOpenRouter(): Promise<void> {
    if (this.#signIn) return;
    this.#signIn = signIn();
    const { url, key } = await this.#signIn;
    if (this.#disposed) return;
    this.#set({ openRouter: url });
    try {
      this.#connect({ provider: "openrouter", key: await key, id: crypto.randomUUID() });
    } catch {
      this.#set({ connectProblem: "OpenRouter did not finish. Try again." });
    }
    // A sign-in works once.
    this.#signIn = null;
    this.#set({ openRouter: null });
  }

  disconnect(): void {
    keep(null);
    this.#connection = null;
    this.#set({ connection: null, connecting: null, along: false });
    this.#noteSpoken();
  }

  #connect(connection: Connection): void {
    this.#connection = connection;
    this.#keys.add(connection.key);
    const { models } = PROVIDERS[connection.provider];
    const { model, alongNext } = this.#state;
    this.#set({ along: alongNext, alongNext: true, connection: connection.provider, connecting: null, connectProblem: null, model: models.includes(model) ? model : models[0] });
    this.#noteSpoken();
    const last = this.#state.log.at(-1);
    const message = this.#pendingMessage ?? (last?.kind === "problem" && last.fix === "connect" ? this.#takeBackLast() : null);
    this.#pendingMessage = null;
    if (message) void this.ask(message.text, message.pictures);
  }

  stop(): void {
    this.#abort?.abort();
  }

  /** Sends the last message again, to who had it the first time. */
  retry(): void {
    if (this.#state.scripted && this.#demo) return void this.#play(this.#demo);
    const message = this.#takeBackLast();
    if (message) void this.ask(message.text, message.pictures);
  }

  /** Removes the last message of the person, and what came after it, from the conversation. */
  #takeBackLast(): Message | null {
    const { log } = this.#state;
    const at = log.findLastIndex((entry) => entry.kind === "person");
    const last = log[at];
    if (last?.kind !== "person") return null;
    this.#set({ log: log.slice(0, at) });
    return { text: last.text, pictures: last.pictures ?? [] };
  }

  /** Plays a demo in a project of its own. Only the scene that the page starts with makes place for it. */
  play(demo: Listed): void {
    if (!canAsk(this.#state)) return;
    const isUntouched = !this.#project?.isKept && this.document.text === LAMP.script;
    if (this.#project && !isUntouched) return this.go({ demo });
    this.#project?.note({ name: demo.name, isNamed: true });
    void this.#play(demo);
  }

  /** To its end, or until the person stops it. It has its own conversation, so a later message starts clean. */
  async #play(listed: Listed): Promise<void> {
    this.#demo = listed;
    this.#set({ scripted: true, log: [] });
    this.#recorder = this.#newRecorder();
    const agent = this.#newAgent();
    let demo: Demo | null = null;
    const first = async (signal: AbortSignal) => {
      ({ demo } = await untilDelivered(listed.load, signal, () => this.#set({ demoMissing: true })));
      // Do not start behind Projects. Choosing another project stops this demo.
      if (this.#state.listing) await this.#when(() => !this.#state.listing, signal);
      signal.throwIfAborted();
      if (this.#state.demoMissing) this.#set({ demoMissing: false });
      for (const [name, text] of Object.entries(demo.files ?? {})) {
        signal.throwIfAborted();
        await this.#give(name, new TextEncoder().encode(text));
      }
      return demoLine(replay(demo.first.answers, DEMO_PACE));
    };
    if (!(await this.#converse({ text: listed.ask, pictures: [] }, first, agent, "claude-opus-5-6", null))) return;
    for (const { ask, answers, camera } of demo!.then) {
      if (!(await this.#converse({ text: ask, pictures: [] }, () => demoLine(replay(answers, DEMO_PACE)), agent, "claude-opus-5-6", null))) return;
      if (camera && !matchMedia("(prefers-reduced-motion: reduce)").matches) this.lookThroughCamera(true);
    }
  }

  #newRecorder(): Recorder {
    return new Recorder(() => this.document.settled);
  }

  #newAgent(before?: Before): Agent {
    const hear = (event: AgentEvent) => {
      this.#hear(event);
      this.#recorder.hear(event);
    };
    const agent = new Agent(this.#workspace(), hear, before);
    if (this.#ran) agent.see(this.#ran);
    return agent;
  }

  async #converse({ text, pictures }: Message, line: (signal: AbortSignal) => Promise<Line>, agent: Agent, model: ModelId, provider: string | null, startsAnew = false): Promise<boolean> {
    const abort = (this.#abort = new AbortController());
    this.#turn++;
    this.cancelChange();
    void this.#keepVersion();
    // What the person wrote last may not have its scene yet, and a change of the model can take its turn.
    this.#asked = [...new Set([this.document.text, this.#drawn ?? ""])];
    if (this.#typing) void this.#run(this.document.text);
    const built = (this.#built = new Built(this.document.text));
    this.document.lock(true);
    this.#set({ busy: true, since: performance.now() });
    this.#made = this.#scene.parts;
    this.#project?.suggest(text);
    this.#together?.show({ builds: true });
    this.#choose(this.#state.selection, false);
    this.#log({ kind: "person", text, about: nameParts(this.#state.selection), startsAnew, pictures });
    this.#log({ kind: "work", started: this.#state.since, seconds: null });
    const references = pictures.flatMap(({ reference }) => reference ?? []);
    const through: Asked["through"] = this.#state.scripted ? "demo" : (this.#connection?.provider ?? "free");
    this.#recorder.begin({ text, about: this.#state.selection, startsAnew, model, through, pictures: references.map(({ full }) => full) });
    const before = this.document.settled;
    const recorder = this.#recorder;
    let error: unknown = null;
    try {
      await agent.send(await unlessStopped(line(abort.signal), abort.signal), model, text, abort.signal, references);
    } catch (thrown) {
      error = thrown;
    }
    const { stays, wentBack } = await this.#leaveWhole(built);
    if (wentBack) error ??= new AgentError("script");
    const isStopped = abort.signal.aborted;
    const nobody = hasNoTrial(error);
    const problem = error && !nobody ? await explain(error, isStopped, { maker: modelOf(model).maker, provider, stays }) : null;
    // Before the words about what went wrong: the way on stands only under the last of them.
    if (!this.#state.scripted && this.document.settled !== before) await this.#showResult();
    if (problem && !(isStopped && this.#state.scripted)) {
      this.#log(isStopped ? { kind: "notice", text: problem.text } : { kind: "problem", ...problem });
      agent.told(problem.text);
    }
    if (nobody) recorder.takeBack();
    else recorder.end({ how: !error ? "done" : isStopped ? "stopped" : "failed", error, words: problem?.text ?? null });
    if (this.#disposed) return false;
    this.#set({
      busy: false,
      demoMissing: false,
      log: this.#state.log.map((entry) => (entry.kind === "step" && entry.state === "running" ? { ...entry, state: "failed" } : timed(entry))),
    });
    this.#together?.show({ builds: false });
    this.document.lock(!this.#canEdit);
    if (this.document.settled !== before) void this.#keepVersion();
    // The answer goes on after its last change to the scene, and nothing takes a picture until it ends.
    this.#paintLater();
    this.#noteHistory();
    this.#choose(this.#state.selection, false);
    // A site without a free trial asks for a connection as if it had never tried.
    if (nobody) {
      this.#hasTrial = false;
      this.askToConnect("ways", this.#takeBackLast());
    }
    return !error && !isStopped;
  }

  /** Ends an answer that changed the scene with a picture of it, which costs nothing. The one that the model looked at last takes its place when the card is too slow for another. */
  async #showResult(): Promise<void> {
    if (this.#disposed || !this.#isCurrent || !this.#state.parts.length) return;
    const { log } = this.#state;
    const looked = log.findLast((entry) => entry.kind === "step" && !entry.by && (entry.tool !== "look" || entry.state === "done"));
    const { view, part } = (looked?.kind === "step" && looked.tool === "look" ? looked.input : {}) as { view?: string; part?: string };
    const beside = log.flatMap((entry) => (entry.kind === "person" ? (entry.pictures ?? []) : [])).at(-1)?.url;
    const same = looked?.kind === "step" && view === (beside ? "front" : "iso") && !part ? looked : null;
    // The answer is there without it, so a card or a canvas that fails takes nothing else along.
    const taken = await this.#takeResult(!!beside).catch((error: unknown) => console.warn("no picture of the scene", error));
    const image = taken ? toUrl(taken) : same?.image;
    if (!image || this.#disposed) return;
    // Twice the same picture says nothing more.
    if (same) this.#set({ log: this.#state.log.map((entry) => (entry.id === same.id ? { ...same, image: null } : entry)) });
    this.#log({ kind: "result", image, beside });
  }

  /** From the front to compare it with a picture, as most people take one, and otherwise from the corner. */
  async #takeResult(isBeside: boolean): Promise<Picture | null> {
    const canvas = isBeside ? this.#viewer?.photograph("front", null)?.canvas : this.#viewer?.photographWide();
    return canvas ? develop(this.#viewer!, canvas) : null;
  }

  /** What the answer that goes on now did to the script. */
  #built: Built | null = null;

  /** An answer can end anywhere, and leaves a script that runs. One that the person broke stays as they left it. */
  async #leaveWhole(built: Built): Promise<{ stays: Stays | null; wentBack: boolean }> {
    // The last lines may still have to show whether they run.
    if (this.#ending) await Promise.race([this.#ending, new Promise((late) => setTimeout(late, ENDING_MS))]);
    this.#ending = null;
    this.#built = null;
    const before = this.#disposed ? null : built.insteadOf(this.document.text);
    if (before !== null) {
      const played = this.#played;
      this.document.write(before, this.#turn);
      this.#keep(played);
      void this.#run(this.document.text, false);
    }
    return { stays: built.stays(this.document.text), wentBack: before !== null };
  }

  /** The scene of the lines that a broken answer left. */
  #ending: Promise<unknown> | null = null;

  #hear(event: AgentEvent): void {
    const { log } = this.#state;
    const last = log.at(-1);
    // A thought lasts since the end of what came before it. Its first words can arrive when it is over.
    if (event.kind === "text" || event.kind === "tool" || event.kind === "result") this.#set({ since: performance.now() });
    switch (event.kind) {
      case "text":
        if (last?.kind === "answer") this.#set({ log: [...log.slice(0, -1), { ...last, text: last.text + event.delta }] });
        else this.#log({ kind: "answer", text: event.delta });
        break;
      case "thinking":
        if (last?.kind === "thinking" && last.seconds === null) this.#set({ log: [...log.slice(0, -1), { ...last, text: event.text }] });
        else this.#log({ kind: "thinking", text: event.text, started: this.#state.since, seconds: null });
        if (event.done) this.#set({ since: performance.now(), log: this.#state.log.map((entry) => (entry.kind === "thinking" ? timed(entry) : entry)) });
        break;
      case "asks":
        this.#request++;
        break;
      case "tool": {
        // All steps of a request arrive before the first of them runs, and then each one starts from what the last one left.
        const before = this.#sceneBefore;
        const known = log.some((entry) => entry.id === event.id);
        if (known) this.#set({ log: log.map((entry) => (entry.id === event.id && entry.kind === "step" ? { ...entry, input: event.input, before } : entry)) });
        else this.#set({ log: [...log, { id: event.id, kind: "step", tool: event.name, input: event.input, state: "running", image: null, before, after: null, request: this.#request, isEarlier: false }] });
        break;
      }
      case "result": {
        const image = event.image ? toUrl(event.image) : null;
        this.#set({ log: log.map((entry) => (entry.id === event.id && entry.kind === "step" ? { ...entry, state: event.ok ? "done" : "failed", image, after: this.#scene, isEarlier: !isEdit(entry.tool) && !this.#isCurrent } : entry)) });
        if (this.#isCurrent) this.#made = this.#scene.parts;
        break;
      }
      case "answered":
        // The free trial costs the person nothing.
        if (this.#connection) this.#set({ dollars: this.#state.dollars + event.dollars });
    }
  }

  /** How many requests the model had. */
  #request = 0;
  /** The parts of the last script that ran whole. The view can have a part of the next one. */
  #made: string[] = [];
  get #sceneBefore(): Scene {
    const { script, parts } = this.#scene;
    return { script, parts: this.#drawn === script ? parts : this.#made };
  }

  get #scene(): Scene {
    return { script: this.document.settled, parts: (this.#whole?.parts ?? []).map(({ name }) => name) };
  }

  async #look(view: View, part: string): Promise<Sight> {
    // A change by hand may still be on its way.
    await this.#engine.turn();
    // A picture of a set has all of its copies.
    const { selection } = this.#state;
    if (this.#apart.length) this.#takeApart([]);
    queueMicrotask(() => this.#state.selection === selection && this.#choose(selection, false));
    return look({ viewer: this.#viewer, engine: this.#engine, parts: this.#state.parts, isCurrent: this.#isCurrent, moves: this.#state.time !== null }, view, part);
  }

  #workspace(): Workspace {
    const document = () => this.document;
    const write = (script: string) => {
      this.#arriving = null;
      document().write(script, this.#turn, true);
    };
    const settle = async (script: string) => {
      write(script);
      this.#keep();
      const { text } = document();
      const built = this.#built;
      const result = await this.#run(text);
      if (result?.ok) built?.ran(text);
      else if (result && !result.trouble && !this.#isWaiting) built?.failed(text);
      if (!result) return { ok: false, report: "Another change took its place." };
      return result.ok ? { ok: true, report: result.report } : { ok: false, report: `${result.line ? `line ${result.line}: ` : ""}${result.message}` };
    };
    return {
      script: () => document().text,
      selected: () => this.#state.selection,
      reference: () => this.#engine.reference(),
      writing: (script) => {
        if (!this.#arriving) {
          this.#viewer?.follow("scene");
          this.#noteEarlier();
        }
        this.#arriving = "script";
        this.#built?.begins("script");
        document().preview(script, true);
        this.#runLive(runnablePrefix(script));
      },
      editing: (oldText, newText) => {
        if (!this.#arriving) this.#viewer?.follow("changes");
        this.#arriving = "edit";
        this.#built?.begins("edit");
        const before = document().settled;
        const shown = replaceOnce(before, oldText, newText);
        if ("error" in shown) return;
        document().preview(shown.script, true);
        const runnable = replaceOnce(before, oldText, runnablePrefix(newText));
        if ("script" in runnable && runnable.script !== before) this.#runLive(runnable.script);
      },
      write: settle,
      edit: async (oldText, newText) => {
        const before = document().settled;
        const edited = replaceOnce(before, oldText, newText);
        if ("script" in edited) return settle(edited.script);
        await settle(before);
        return { ok: false, report: edited.error };
      },
      interrupted: () => {
        if (!this.#arriving) return;
        const built = this.#built;
        const lines = built?.keepsLines(this.#abort?.signal.aborted ?? false) ? runnablePrefix(document().text) : null;
        write(lines ?? document().settled);
        const { text } = document();
        if (lines !== null) built?.leaves(text);
        // A page that goes away stops the answer too, and never gets this far. It comes back to the scene from before.
        const played = this.#played;
        this.#ending = this.#run(text, true, true, false).then((result) => {
          const isEmpty = result?.ok && !result.parts.length;
          if (lines !== null && result && (isEmpty || (!result.ok && !result.trouble && !this.#isWaiting))) built?.failed(text);
          if (!this.#disposed) this.#keep(played);
        });
      },
      look: (view, part) => this.#look(view, part),
      check: async (part, expected) => {
        const findings = await this.#engine.check(part, expected, this.#asked);
        return this.#isCurrent ? findings : `${EARLIER}\n${findings}`;
      },
      effects: async () => (this.#isCurrent ? this.#engine.effects(this.#asked) : ["", "", ""]),
    };
  }

  // The script

  #editedByHand(isAll: boolean, isNew: boolean): void {
    this.#set({ refusal: null });
    if (isAll && isNew && this.#project) void this.#keepVersion(this.#project.script);
    this.#keep();
    this.#isAnother ||= isAll;
    if (isAll || !this.#isWaiting) {
      if (this.#isAnother) this.#viewer?.follow("scene");
      else if (isNew) this.#viewer?.follow("nothing");
      else this.#keepInView();
    }
    this.#noteHistory();
    clearTimeout(this.#typing);
    this.#typing = window.setTimeout(() => void this.#run(this.document.text, isNew), TYPING_MS);
  }

  /** Runs text that is still arriving. It may not make sense yet, so its errors are not shown. */
  #lastLive = "";
  /** The script that the scene in the view comes from. */
  #drawn: string | null = null;
  /** What the person had when they sent the message: their script, and the one of the last scene in case it does not run. */
  #asked: readonly string[] = [];
  get #isCurrent(): boolean {
    return this.#drawn === this.document.text;
  }
  #runLive(script: string, isNew = true): void {
    if (script === this.#lastLive) return;
    this.#lastLive = script;
    const start = performance.now();
    void this.#engine.run(script, { isNew, isPiece: true }).then((result) => {
      if (!result || this.#disposed) return;
      if (!result.ok) return this.#set({ trouble: result.trouble ?? null });
      // Numbers and functions come first, and make nothing to look at. The scene of before is worth more until then.
      if (!result.parts.length && this.#state.parts.length) return this.#noteEarlier();
      this.#show(result, script);
      this.#isPiece = true;
      void this.#mix();
      performance.measure("alchemesh:line-to-scene", { start });
    });
  }

  /** Runs a scene that this browser kept, which can be too slow for it. The computer of whoever made a link may be faster. */
  #runFirst(): void {
    void this.#runUnlessFallen(!this.#isLinked);
  }

  readonly #calculation = new Calculation();
  /** The script that waits because an earlier page fell on it. */
  #fallen: string | null = null;

  /** Runs what the page opens with. A script that took an earlier page down waits for the person. */
  async #runUnlessFallen(isLimited: boolean): Promise<void> {
    const script = this.document.text;
    const isFallen = await hasFallen(script);
    if (this.#disposed || script !== this.document.text) return;
    if (!isFallen) return void this.#run(script, false, isLimited);
    this.#fallen = script;
    this.#blame({ ok: false, line: null, message: FALLEN });
    this.#set({ trouble: "stopped" });
    this.showScript();
    this.#begin();
  }

  /** The scene in the view is the finished part of a script that arrives. */
  #isPiece = false;
  /** The scene in the view is not the one of the script that arrives. */
  #noteEarlier(): void {
    if (this.#state.parts.length && !this.#state.isEarlier) this.#set({ isEarlier: true });
  }

  /** Only the latest script may wait for the connection. */
  #onReturn: AbortController | null = null;

  /** `isWhole` says that a scene without parts is what the script is meant to give, and not a text that broke off. */
  async #run(script: string, isNew = true, isLimited = isNew, isWhole = true): Promise<RunResult | null> {
    this.#onReturn?.abort();
    this.#onReturn = null;
    this.#lastLive = "";
    clearTimeout(this.#typing);
    this.#typing = 0;
    this.#set({ trouble: null });
    this.#running++;
    this.#calculation.begins(script);
    const result = await this.#engine.run(script, { isNew, isLimited });
    this.#running--;
    if (!this.#running && !result?.ok) this.#calculation.ends();
    // What the hand has now goes on in the new scene.
    if (this.#brush) queueMicrotask(() => void this.#mix());
    if (!result || this.#disposed) return result;
    clearTimeout(this.#lateError);
    const wasWaiting = this.#isWaiting;
    this.#isWaiting = !result.ok && !result.trouble && missingFrom(script, this.#files).length > 0;
    if (!result.ok && (result.trouble === "missing" || result.download)) {
      // A failed download says nothing about the script. Keep its original time limit and never
      // restart a conversation, a partial script or a project that the person left.
      if (isWhole && !this.#running && script === this.document.text) {
        const { signal } = (this.#onReturn = new AbortController());
        tryLater(async () => {
          if (this.#state.busy) await this.#when(() => !this.#state.busy, signal);
          if (!signal.aborted && !this.#typing && script === this.document.text) void this.#run(script, isNew, isLimited);
        }, 60_000, signal, true);
      }
    } else if (!result.ok && !result.trouble && !this.#isWaiting) this.#broken = script;
    else if (result.ok && this.#broken === script) this.#broken = null;
    // Only when it begins, so that a person who moves the camera in the meantime keeps it.
    if (this.#isWaiting && !wasWaiting && (this.#together?.following ?? null) === null) this.#viewer?.waitForScene();
    if (result.ok && (isWhole || result.parts.length)) {
      this.#show(result, script);
      void this.#endDrawn();
      if (this.#fallen === script) void forgive(script);
      this.#lookAsSeen(result.parts.map(({ name }) => name));
      this.#isAnother = false;
      this.#set({ warnings: result.warnings });
      const { about } = this.#agent;
      this.#ran = { script, parts: new Map(result.parts.map(({ name, geometry, matrices }) => [name, `${geometry} ${matrices}`])) };
      this.#agent.see(this.#ran);
      if (!this.#state.busy && nameParts(about) !== nameParts(this.#agent.about)) this.#rememberSaid();
    }
    const trouble = result.ok ? null : (result.trouble ?? null);
    const error = result.ok || trouble ? null : result;
    if (!result.ok && !this.#isPiece && (this.#state.busy || this.#together?.someoneBuilds)) this.#noteEarlier();
    if (error) this.#lateError = window.setTimeout(() => this.#blame(error), this.#state.busy ? 0 : ERROR_MS);
    else this.#blame(null);
    this.#set({ trouble });
    if (trouble !== "missing") this.#begin();
    return result;
  }

  /** The graphics card gets the scene with the next frame, and that takes memory too. */
  async #endDrawn(): Promise<void> {
    for (let frame = 0; frame < 2; frame++) await new Promise((drawn) => requestAnimationFrame(drawn));
    if (!this.#running) this.#calculation.ends();
  }

  /** The first scene of a link starts as its maker saw it. */
  #lookAsSeen(names: readonly string[]): void {
    const seen = this.#seen;
    this.#seen = null;
    if (!seen) return;
    this.shade(seen.shading);
    this.#hide(new Set(names.filter((name) => seen.hidden.includes(name))));
    if (seen.pose) this.#viewer?.goTo(seen.pose, false);
  }

  /** Plays the motion, or stops it at the second of now. */
  playMotion(isPlaying = !this.#state.time?.isPlaying): void {
    this.#viewer?.play(isPlaying);
    this.#noteTime();
  }

  /** Stops at a second. */
  goToSecond(second: number): void {
    this.#viewer?.goToSecond(second);
    if (this.#state.time?.isPlaying) this.playMotion(false);
  }

  /** Opens the sheet with the keys of the script, or closes it. */
  showSheet(isOpen = !this.#state.showsSheet): void {
    this.keys.open(isOpen);
    this.#set({ showsSheet: isOpen });
  }

  /** What the hand of that sheet does to the page. */
  #desk(): Desk {
    const studio = this;
    /** This time that the hand has something. An answer for one that let go comes too late. */
    let hand = { needsWhole: false };
    return {
      get settled() {
        return studio.document.settled;
      },
      get time() {
        return studio.#viewer?.time ?? null;
      },
      closed: () => closed(this.#state) ?? (this.#state.video ? "Close the video first" : null),
      show: (script) => {
        const { time } = this.#viewer ?? {};
        const mine = hand;
        if (this.#isTaken(script)) return;
        this.document.preview(script);
        this.#noteHistory();
        if (!time || mine.needsWhole || this.#drawn === null) return void this.#run(script);
        this.#engine.instant(script, time.second, this.#drawn).then(
          (instant) => instant && mine === hand && !this.#disposed && this.#viewer?.holdInstant(this.#apart.length && this.#whole?.moving ? instantApart(instant, this.#whole.moving, placesApart(this.#whole.parts, this.#apart)) : instant),
          // Such as another colour at the start. The whole scene has all that a script can say.
          () => {
            if (mine !== hand || this.#disposed) return;
            mine.needsWhole = true;
            void this.#run(this.document.text);
          },
        );
      },
      restore: () => {
        hand = { needsWhole: false };
        this.#viewer?.holdInstant(null);
        this.document.restore();
        this.#noteHistory();
        // The scene in the view can be one that the hand made, or someone else changed it.
        if (!this.#isCurrent) void this.#run(this.document.text, false);
      },
      write: (script) => {
        hand = { needsWhole: false };
        if (this.#isTaken(script)) return null;
        this.#viewer?.follow("nothing");
        return this.#write(script, this.#state.selection, false).then(() => {});
      },
      play: (isPlaying) => this.playMotion(isPlaying),
      goTo: (second) => this.goToSecond(second),
      say: (gesture) => this.#set({ gesture }),
      refuse: (why) => this.#sayStuck({ why }),
    };
  }

  #noteTime(): void {
    const { length, isPlaying } = this.#viewer?.time ?? { length: 0, isPlaying: false };
    const { time } = this.#state;
    if ((time?.length ?? 0) !== length || (time?.isPlaying ?? false) !== isPlaying) this.#set({ time: length ? { length, isPlaying } : null });
  }

  #blame(error: ScriptError | null): void {
    this.document.markError(error?.line ?? null);
    this.#set({ error });
  }

  /** The first script had its turn. The page gets what it needs next. */
  #begin(): void {
    if (this.#isTaught) return;
    this.#isTaught = true;
    this.#set({ ready: true });
    void this.#engine.reference().then((reference) => {
      this.#operations = describe(this.#rows, reference);
      this.#choose(this.#state.selection, false);
    });
    // Without the network it loads with the first message, which says what is wrong.
    whenIdle(() => void loadClient().catch(() => {}));
    whenIdle(() => void this.#askForRooms().catch(() => {}));
    // A frame later the scene is on the screen. A tab that nobody looks at has no frames, and is no visit.
    requestAnimationFrame(() => whenIdle(startCounting));
  }

  #show(whole: Extract<RunResult, { ok: true }>, script: string): void {
    if (this.#drawn === null) performance.mark("alchemesh:first-scene");
    this.#drawn = script;
    this.#isPiece = false;
    const hand = this.#state.gesture !== null && this.#underHand?.script === script ? this.#underHand.names : null;
    if (hand && this.#copying) this.#copying.names = [...hand];
    if (hand) this.#set({ selection: hand, selected: hand.at(-1) ?? null });
    this.#whole = whole;
    this.#apart = this.#state.selection.filter((name) => copyAt(whole.parts, name));
    const scene = apart(whole, this.#apart);
    if (this.#brush && this.#brush.dyed !== "scene") this.#brush.dyed = this.#brush.asked = null;
    this.#hold(scene.rig, script === this.#ahead);
    this.#clips = new Map((scene.moving?.data.people ?? []).flatMap(({ mesh, recorded }) => (recorded ? [[mesh, recorded.clips]] : [])));
    this.#viewer?.show(scene.parts, scene.geometries, scene.images, scene.unit, hand, scene.moving && new Movement(scene.moving), scene.lights);
    this.#noteTime();
    this.#set({ hasCamera: hasCamera(script), hasKeys: hasKeys(script) });
    if (script === this.document.text || script === this.document.settled) this.keys.hear(script);
    if (!this.#state.hasCamera) this.lookThroughCamera(false);
    if (this.#state.video || this.#state.isThroughCamera) void this.#findCameras();
    const materials = new Map(scene.geometries.map((geometry) => [geometry.id, toShow(geometry.materials)]));
    for (const { geometry } of scene.parts) if (!materials.has(geometry)) materials.set(geometry, this.materials.get(geometry) ?? []);
    this.materials = materials;
    const { selection } = this.#state;
    this.#set({ ready: true, trouble: null, aboutFile: null, parts: scene.parts, isEarlier: false, dyed: new Map(), unit: scene.unit, absent: scene.absent, ...(!scene.absent.length && { absentWhy: null }) });
    this.#paintLater();
    if (!selection.length) return this.#set({ numbers: this.#numbersWith(null) });
    const names = new Set(scene.parts.map(({ name }) => name));
    // The scene from before a new part can come after it, and the part is still on its way.
    const isLate = script !== this.document.text;
    this.#choose(selection.filter((part) => names.has(part) || (isLate && this.#statementOf(part))), false);
    if (this.#chosen) this.#followPiece(script);
    if (this.#bending) void this.#bend(this.#bending);
  }

  readonly #roomCheck = new AbortController();

  async #askForRooms(): Promise<void> {
    const { signal } = this.#roomCheck;
    const canInvite = await untilDelivered(async () => {
      const response = await fetch("/api/rooms", { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
      const answer = await response.json();
      // An explicit false is final. A broken answer says nothing about this site.
      if (!response.ok || typeof answer?.open !== "boolean") throw new Error("Invalid response from /api/rooms");
      return answer.open;
    }, signal);
    if (!signal.aborted) this.#set({ canInvite });
  }

  #selectAt(at: number): void {
    const statement = statements(this.document.text).find(({ from, to }) => at >= from && at <= to);
    const made = statement && (setOf(this.document.text, statement)?.concat(COPIES) ?? statement.name);
    const part = made && this.#state.parts.some(({ name }) => name === made) ? made : null;
    if (part !== this.#state.selected) this.select(part, false);
  }

  /** The last statement that assigns the part. */
  #statementOf(part: string): Statement | null {
    return makerOf(this.document.text, part) ?? null;
  }

  #log(entry: Entry extends infer E ? (E extends Entry ? Omit<E, "id"> : never) : never): void {
    this.#set({ log: [...this.#state.log, { id: `entry-${++this.#entry}`, ...entry } as Entry] });
  }

  #noteOperation(): void {
    const name = this.document.callAtCursor;
    const operation = name && this.#operations.has(name) ? name : null;
    if (operation !== this.#state.operation) this.#set({ operation });
  }

  #noteHistory(): void {
    const hasUnwritten = this.#hasUnwritten;
    const [canUndo, canRedo] = [hasUnwritten || this.document.canUndo, !hasUnwritten && this.document.canRedo];
    if (canUndo !== this.#state.canUndo || canRedo !== this.#state.canRedo) this.#set({ canUndo, canRedo });
  }

  #set(change: Partial<State>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
}

/** A thought, or the work on a message, that ends now. */
const timed = (entry: Entry): Entry =>
  (entry.kind === "thinking" || entry.kind === "work") && entry.seconds === null ? { ...entry, seconds: Math.ceil((performance.now() - entry.started) / 1000) } : entry;

const ENDED: Partial<Record<Closed, string>> = {
  [Closed.TooLong]: "A shared scene has at most 100 KB of script. You now work on a copy of your own.",
  [Closed.Full]: "The shared scene is full. You now work on a copy of your own.",
  [Closed.Deleted]: "The shared scene was deleted. You now work on a copy of your own.",
  [Closed.NoSpace]: "There is no space left for changes to shared scenes. You now work on a copy of your own.",
  [Closed.Missing]: "The shared scene does not exist any more. You now work on a copy of your own.",
  [Closed.Garbled]: "Your changes cannot reach the shared scene. You now work on a copy of your own.",
};

/** The server wants less from this network. */
const BUSY = "Too much came from your network. This page keeps your changes and tries again every minute.";
const NOT_SAVED = {
  edit: "This shared scene cannot be saved right now. This browser keeps a copy, and puts it back in the scene when you open the link again.",
  view: "This shared scene cannot be saved right now. This browser keeps a copy under Projects.",
};

const loadRooms = () => persist(() => import("./together.ts"));

async function makeRoom(script: string): Promise<Key> {
  const answer = await fetch("/api/rooms", { method: "POST", body: JSON.stringify({ script }) });
  const body = await answer.json();
  if (!answer.ok) throw new Error(body.message);
  return body;
}

/** Safari does not say when it is idle. */
const whenIdle = (work: () => void) => ("requestIdleCallback" in window ? requestIdleCallback(work, { timeout: 3000 }) : setTimeout(work, 1000));

const errorType = (error: unknown) => (error as { type?: unknown } | null)?.type;
const hasNoTrial = (error: unknown) => errorType(error) === "trial_closed" && (error as { status?: number }).status === 404;
