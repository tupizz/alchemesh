/**
 * Everything that a person can do with a click or a key, in one table. The buttons, the keys, the
 * tips and the search read it, so a new action is one entry here.
 */
import { hasSides } from "../engine/sides.ts";
import { countOf, isSet } from "../language/copies.ts";
import type { Format } from "../engine/types.ts";
import type { Shape } from "../language/parts.ts";
import type { Shading, Tool, ViewName } from "../viewer/viewer.ts";
import { openShapes } from "./shapes-menu.ts";
import type { State } from "./state.ts";
import type { Studio } from "./studio.ts";

export interface Command {
  name: string;
  /** Other words that people look for it with. */
  words: string;
  /** What it does, when the name does not say it. */
  about?: string;
  /** "Mod" is Command on a Mac and Control elsewhere. */
  keys?: string;
  /** Keys that other programs have for it. */
  alsoKeys?: readonly string[];
  /** Its key also works while the person writes. */
  everywhere?: true;
  /** Holding its key does it again. */
  repeats?: true;
  /** False where it means nothing, so that nobody sees it. */
  offered?: (state: State) => boolean;
  /** Why it cannot be done now. */
  blocked?: (state: State) => string | null;
  /** A promise tells whether it worked, and the button shows that. */
  run: (studio: Studio) => void | Promise<boolean>;
  /** What the key does, when that is not the same as a click. */
  press?: (studio: Studio) => void;
}

const BUILDING = "The model is building";
const building = ({ busy }: State) => (busy ? BUILDING : null);

const switching = (state: State) => (state.opening ? "The shared scene is opening" : building(state));
const changingProject = (state: State) => state.demoMissing ? null : switching(state);
/** Whoever can only look has no scene of their own to go back to. */
export const canGoBack = ({ room }: State): boolean => room?.canEdit ?? true;
const unselected = ({ selected }: State) => (selected ? null : "Select a part first");
const sharedLine = (part: string | null) => part && `No line of the script makes only ${part}`;

/** Why nobody can put something in the scene by hand, or give it a file that it waits for when nothing `changes`. */
export function closed(state: State, changes = true): string | null {
  if (changes && state.room && !state.room.canEdit) return "You can only look at this scene";
  return switching(state) ?? (state.ready ? null : "The scene is still loading");
}

/** Why the selection cannot be changed by hand. */
export const untouchable = (state: State): string | null => closed(state) ?? unselected(state) ?? sharedLine(state.shared);

/** Why nobody can choose a face of the selection. */
const closedFaces = (state: State): string | null => {
  const { selection, selected, hidden, parts } = state;
  const why = untouchable(state) ?? (selection.length > 1 ? "Select one part only" : hidden.has(selected!) ? "The part is hidden" : null);
  return why ?? (isInSet(state) || !parts.some(({ name }) => name === selected) ? "The part has copies" : null);
};

/** A set of copies is chosen, or one of its copies. */
const isInSet = ({ parts, selected }: State): boolean => selected !== null && (isSet(selected) || isCopy({ parts, selected }));
const isCopy = ({ parts, selected }: Pick<State, "parts" | "selected">): boolean => parts.some(({ name, copyOf }) => name === selected && !!copyOf);
const ofWhole = (state: State): string | null => (isCopy(state) ? "This is for the whole set. Press Escape first" : null);
const closedCopies = (state: State): string | null =>
  untouchable(state) ?? (state.hidden.has(state.selected!) ? "The part is hidden" : null) ?? (state.parts.some(({ name, matrices, apart }) => name === state.selected && countOf({ matrices, apart }) < 2 && isSet(name)) ? "The set has one copy" : null);

/** Nobody can choose a side of a part with too many triangles, so nothing speaks of it. */
const withSides = ({ parts, selected }: State): boolean => parts.every((part) => part.name !== selected || hasSides(part));

const tool = (id: Tool, name: string, keys: string, words: string): Command => ({
  name,
  words,
  keys,
  blocked: untouchable,
  run: (studio) => studio.use(id),
  press: (studio) => void studio.viewer?.grab(id),
});

const shape = (id: Shape, words: string): Command => ({ name: `Add ${id}`, words: `new create insert ${words}`, blocked: (state) => closed(state), run: (studio) => studio.add(id) });

const view = (id: ViewName, name: string, keys: string, words: string): Command => ({ name, words, keys, run: (studio) => studio.viewer?.look(id) });

const shading = (id: Shading, name: string, about: string, words: string): Command => ({ name, words, about, run: (studio) => studio.shade(id) });

/** A file and a picture have what the person sees. */
const unseen = ({ parts, hidden }: State): string | null => (!parts.length ? "The scene is empty" : parts.every(({ name }) => hidden.has(name)) ? "Every part is hidden" : null);

const download = (format: Format, purpose: string, words: string, run = (studio: Studio): Promise<boolean> => studio.download(format)): Command => ({
  name: `Download for ${purpose}`,
  words: `save export file ${format} ${words}`,
  blocked: unseen,
  run,
});

const picture = (name: string, hasBackground: boolean, words: string): Command => ({
  name,
  words: `save export image photo png 4k render screenshot ${words}`,
  blocked: unseen,
  run: (studio) => studio.savePicture(hasBackground),
});

const open = (address: string) => () => void window.open(address, "_blank", "noreferrer");

const table = {
  search: { name: "Search actions", words: "find command", keys: "Mod+K", everywhere: true, offered: () => false, run: (studio) => studio.search("") },
  projects: {
    name: "Projects",
    words: "open recent saved files scenes list switch rename duplicate delete",
    keys: "Mod+O",
    everywhere: true,
    offered: ({ project }) => project !== null,
    blocked: changingProject,
    run: (studio) => studio.list("projects"),
  },
  versions: {
    name: "Versions",
    words: "earlier history restore previous older checkpoint recover",
    offered: (state) => state.project !== null && canGoBack(state),
    blocked: switching,
    run: (studio) => studio.list("versions"),
  },
  "new-project": { name: "New project", words: "empty blank start over clear file scene", offered: ({ project }) => project !== null, blocked: changingProject, run: (studio) => studio.go("new") },
  undo: {
    name: "Undo",
    words: "go back revert mistake",
    keys: "Mod+Z",
    repeats: true,
    blocked: (state) => building(state) ?? (state.canUndo ? null : "Nothing to undo"),
    run: (studio) => studio.undo(),
  },
  redo: {
    name: "Redo",
    words: "go forward again repeat",
    keys: "Mod+Shift+Z",
    repeats: true,
    blocked: (state) => building(state) ?? (state.canRedo ? null : "Nothing to redo"),
    run: (studio) => studio.redo(),
  },
  move: tool("move", "Move", "G", "drag position translate slide grab put"),
  rotate: tool("rotate", "Rotate", "R", "turn spin tilt angle"),
  scale: tool("scale", "Scale", "S", "make bigger smaller larger resize size grow shrink"),
  pose: {
    name: "Pose",
    words: "person body hand foot hips head bend arm leg drag",
    offered: ({ canPose }) => canPose,
    blocked: untouchable,
    run: (studio) => studio.use("pose"),
  },
  "add-file": { name: "Import a file", words: "open upload insert new model logo svg font image picture texture photo label", blocked: (state) => closed(state, !state.error?.file && !state.absent.length), run: (studio) => studio.pickFiles() },
  // Its buttons and its key open the pictures of `Shapes.tsx`, which go on to the search when somebody writes.
  add: { name: "Add a shape", words: "new create insert", keys: "Shift+A", offered: () => false, blocked: (state) => closed(state), run: () => {}, press: (studio) => void (openShapes() || studio.search("Add ")) },
  "add-box": shape("box", "cube block square"),
  "add-cylinder": shape("cylinder", "tube round column pole"),
  "add-sphere": shape("sphere", "ball round globe"),
  "add-cone": shape("cone", "pyramid point"),
  "add-ring": shape("ring", "torus donut round"),
  "add-text": shape("text", "letters words font sign"),
  "add-person": shape("person", "human figure character body man woman mannequin"),
  duplicate: {
    name: "Duplicate",
    words: "copy clone double again another",
    keys: "Shift+D",
    blocked: (state) => untouchable(state) ?? ofWhole(state),
    run: (studio) => studio.duplicate(),
    press: (studio) => void studio.duplicateInHand(),
  },
  rename: {
    name: "Rename",
    words: "name call title",
    keys: "F2",
    everywhere: true,
    blocked: (state) => closed(state) ?? unselected(state) ?? ofWhole(state) ?? (state.fields ? null : sharedLine(state.selected)),
    run: (studio) => studio.askName(true),
  },
  delete: { name: "Delete", words: "remove erase clear trash", keys: "X", alsoKeys: ["Delete", "Backspace"], blocked: untouchable, run: (studio) => studio.remove() },
  hide: {
    name: "Hide or show the part",
    words: "invisible visible eye",
    keys: "H",
    blocked: (state) => unselected(state) ?? ofWhole(state),
    run: (studio) => studio.toggleHidden(studio.state.selection),
  },
  "select-all": {
    name: "Select everything",
    words: "all parts selected whole scene",
    keys: "A",
    blocked: ({ parts }) => (parts.length ? null : "The scene is empty"),
    run: (studio) => studio.selectAll(),
  },
  deselect: { name: "Deselect", words: "nothing none clear selection", keys: "Escape", blocked: ({ selected }) => (selected ? null : "No part is selected"), run: (studio) => studio.leave() },
  play: {
    name: "Play",
    words: "pause animate animation motion move start run stop hold freeze",
    about: "Or pause",
    keys: "Space",
    offered: ({ time }) => time !== null,
    blocked: ({ time }) => (time ? null : "Nothing moves in this scene"),
    run: (studio) => studio.playMotion(),
  },
  sheet: {
    name: "Dope Sheet",
    words: "keys keyframes keyframe animation timeline graph edit motion frames open close",
    about: "The keys of the motion",
    offered: ({ hasKeys }) => hasKeys,
    blocked: ({ hasKeys }) => (hasKeys ? null : "The script has no keys"),
    run: (studio) => studio.showSheet(),
  },
  "next-copy": { name: "Next copy", words: "one instance single alone of set choose tree", keys: "N", repeats: true, offered: isInSet, blocked: closedCopies, run: (studio) => studio.nextCopy(1) },
  "previous-copy": { name: "Previous copy", words: "one instance single alone of set choose back", keys: "Shift+N", repeats: true, offered: isInSet, blocked: closedCopies, run: (studio) => studio.nextCopy(-1) },
  "next-face": { name: "Next face", words: "hole side round surface inside part choose", keys: "F", repeats: true, offered: withSides, blocked: closedFaces, run: (studio) => studio.nextFace(1) },
  "previous-face": { name: "Previous face", words: "hole side round surface inside part choose back", keys: "Shift+F", repeats: true, offered: withSides, blocked: closedFaces, run: (studio) => studio.nextFace(-1) },
  "next-edge": { name: "Next edge", words: "rim corner line inside part choose round bevel chamfer", keys: "E", repeats: true, offered: withSides, blocked: closedFaces, run: (studio) => studio.nextEdge(1) },
  "previous-edge": { name: "Previous edge", words: "rim corner line inside part choose back round bevel chamfer", keys: "Shift+E", repeats: true, offered: withSides, blocked: closedFaces, run: (studio) => studio.nextEdge(-1) },
  frame: { name: "Frame all", words: "zoom to fit center whole scene everything lost", about: "Fits the whole scene in the view", keys: "Home", run: (studio) => studio.viewer?.frame() },
  "frame-part": {
    name: "Frame the part",
    words: "zoom to selection closer focus",
    keys: ".",
    blocked: unselected,
    run: (studio) => studio.viewer?.frame(true),
  },
  corner: view("iso", "Corner view", "0", "isometric 3d default angle"),
  front: view("front", "Front view", "1", "look from the front"),
  back: view("back", "Back view", "Ctrl+1", "look from behind rear"),
  right: view("right", "Right view", "3", "look from the right side"),
  left: view("left", "Left view", "Ctrl+3", "look from the left side"),
  top: view("top", "Top view", "7", "look from above plan"),
  bottom: view("bottom", "Bottom view", "Ctrl+7", "look from below under"),
  perspective: {
    name: "Perspective",
    words: "orthographic parallel projection camera lens",
    about: "Makes what is far smaller, or not",
    keys: "5",
    run: (studio) => studio.viewer?.toggleProjection(),
  },
  camera: {
    name: "Look through the camera",
    words: "script camera view tour film animation follow",
    about: "The view goes with the camera of the script until you move it",
    keys: "Numpad0",
    offered: ({ hasCamera }) => hasCamera,
    run: (studio) => studio.lookThroughCamera(),
    // Without a camera both zeros do the same.
    press: (studio) => (studio.state.hasCamera ? studio.lookThroughCamera() : studio.viewer?.look("iso")),
  },
  wire: shading("wire", "Wireframe", "Only the edges", "lines see through"),
  solid: shading("solid", "Solid", "The shapes, all in one gray", "clay plain grey"),
  material: shading("material", "Material", "The colors and materials", "colors colours render textures"),
  share: {
    name: "Copy link",
    words: "share send url address",
    offered: ({ room }) => !room,
    // Its address is the link of the shared scene, which has no script here yet.
    blocked: switching,
    run: (studio) => studio.share(),
  },
  invite: {
    name: "Invite",
    words: "friends people collaborate together share live multiplayer",
    about: "Others edit this scene with you",
    offered: ({ canInvite, room }) => canInvite || room !== null,
    blocked: ({ ready }) => (ready ? null : "The scene is still loading"),
    run: (studio) => studio.showInvitation(true),
  },
  leave: { name: "Leave the shared scene", words: "exit alone copy", offered: ({ room, opening }) => room !== null || opening !== null, run: (studio) => studio.leaveRoom() },
  "download-glb": download("glb", "games and the web", "gltf blender unity godot three"),
  "download-flat": download("3mf", "3D printing, laid flat", "print printer slicer bed plate arrange side by side", (studio) => studio.print(true)),
  "download-3mf": download("3mf", "3D printing, as in the scene", "print printer slicer in place assembled", (studio) => studio.print(false)),
  "download-stl": download("stl", "older 3D printers", "print printing slicer mesh"),
  "download-step": download("step", "CAD", "stp fusion freecad solidworks", (studio) => studio.step()),
  "download-picture": picture("Download a picture", true, "wallpaper"),
  "download-cutout": picture("Download a picture without background", false, "transparent cutout alpha logo"),
  "download-video": {
    name: "Download a video",
    words: "save export film movie mp4 h264 clip record render animation motion camera",
    blocked: ({ parts, hidden, time }) => (!parts.length ? "The scene is empty" : !time ? "Nothing moves in this scene" : parts.every(({ name }) => hidden.has(name)) ? "Every part is hidden" : null),
    run: (studio) => studio.film(),
  },
  "download-conversation": {
    name: "Download the conversation",
    words: "chat messages save export file json debug log history problem report",
    offered: ({ log }) => log.length > 0,
    run: (studio) => studio.saveConversation(),
  },
  "clear-conversation": {
    name: "Clear the conversation",
    words: "chat messages forget new empty delete history",
    about: "The scene stays as it is",
    offered: ({ log }) => log.length > 0,
    blocked: building,
    run: (studio) => studio.clearConversation(),
  },
  connect: { name: "Connect an account", words: "sign in log login key api openrouter anthropic claude chatgpt gpt", blocked: building, run: (studio) => studio.askToConnect("ways") },
  script: {
    name: "Script",
    words: "code editor panel text show hide open close",
    about: "Shows or hides it",
    keys: "Mod+B",
    everywhere: true,
    run: (studio) => studio.toggleScript(),
  },
  halt: { name: "Stop the calculation", words: "cancel abort slow long waiting", offered: ({ work }) => work === "calculating", run: (studio) => studio.halt() },
  calculate: { name: "Calculate again", words: "run retry refresh slow anyway", offered: ({ trouble, busy }) => trouble !== null && !busy, run: (studio) => studio.calculate() },
  stop: { name: "Stop the model", words: "cancel abort claude", offered: ({ busy }) => busy, run: (studio) => studio.stop() },
  explain: {
    name: "Explain the operation at the cursor",
    words: "help what does this do script function arguments",
    keys: "F1",
    everywhere: true,
    blocked: ({ operation }) => (operation ? null : "Put the cursor on an operation in the script"),
    run: (studio) => studio.explain(true),
  },
  github: { name: "Alchemesh on GitHub", words: "source code repository", run: open("https://github.com/tupizz/alchemesh") },
  privacy: { name: "Privacy", words: "data keep where", run: open("/privacy") },
} satisfies Record<string, Command>;

export type CommandId = keyof typeof table;
export const COMMANDS: Record<CommandId, Command> = table;
const IDS = Object.keys(COMMANDS) as CommandId[];

// Keys

const onApple = () => /Mac|iP(?:hone|ad|od)/.test(navigator.platform);

/** What the key means, or `null` when it means nothing here. */
export function commandOf({ key, code, metaKey, ctrlKey, shiftKey, altKey }: KeyboardEvent, apple = onApple()): CommandId | null {
  if (altKey) return null;
  const mod = apple ? metaKey : ctrlKey;
  if (metaKey && !apple) return null;
  // The number pad and the main row are the same, whatever the layout writes with them.
  // Only the zero is not: in Blender the one of the number pad is the camera.
  const digit = code === "Numpad0" ? code : /^(?:Numpad|Digit)(\d)$/.exec(code)?.[1];
  const name = digit ?? (code === "NumpadDecimal" ? "." : key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key);
  const pressed = (modifiers: string[]) => [...modifiers, name].join("+");
  const isPlain = !metaKey && !ctrlKey;
  // Shift only counts where it makes a difference, because some layouts need it to write a letter.
  const wanted = [mod && pressed(["Mod", ...(shiftKey ? ["Shift"] : [])]), ctrlKey && pressed(["Ctrl"]), isPlain && shiftKey && pressed(["Shift"]), isPlain && name];
  for (const keys of wanted) {
    const found = keys && IDS.find((id) => COMMANDS[id].keys === keys || COMMANDS[id].alsoKeys?.includes(keys));
    if (found) return found;
  }
  return null;
}

const SYMBOLS: Record<string, string> = { Mod: "⌘", Shift: "⇧", Ctrl: "⌃", Escape: "Esc", Numpad0: "Num 0", ArrowUp: "↑", ArrowDown: "↓" };
const WORDS: Record<string, string> = { Mod: "Ctrl", Escape: "Esc", Numpad0: "Num 0", ArrowUp: "↑", ArrowDown: "↓" };

/** The keys as they are written on the keyboard, in the order of the system. */
export function showKeys(keys: string, apple = onApple()): string[] {
  const names = keys.split("+");
  if (!apple) return names.map((name) => WORDS[name] ?? name);
  const order: string[] = ["Ctrl", "Shift", "Mod"];
  return names.sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9)).map((name) => SYMBOLS[name] ?? name);
}

/** The keys as `aria-keyshortcuts` wants them. */
export const ariaKeys = (keys: string) => keys.replace("Mod", onApple() ? "Meta" : "Control").replace("Ctrl", "Control");

/** Does what the key means. Returns false when it means nothing. */
export function press(studio: Studio, event: KeyboardEvent, writes: boolean): boolean {
  if (!writes && studio.keys.pressed?.(event)) return true;
  if (!writes && studio.key(event.key, event.metaKey || event.ctrlKey)) return true;
  const id = commandOf(event);
  if (!id) return false;
  const command: Command = COMMANDS[id];
  if (writes && !command.everywhere) return false;
  if (command.blocked?.(studio.state) || (event.repeat && !command.repeats)) return true;
  if (command.press) command.press(studio);
  else studio.perform(id);
  return true;
}

// Search

export interface Found {
  id: CommandId;
  /** Why it cannot be done now. */
  blocked: string | null;
}

const EMPTY_WORDS = new Set(["a", "an", "the", "it", "its", "to", "my", "me", "this", "please"]);
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The actions for these words, the best first. Without words, everything that can be done now. */
export function find(query: string, state: State): Found[] {
  const offered = IDS.filter((id) => COMMANDS[id].offered?.(state) ?? true).map((id): Found => ({ id, blocked: COMMANDS[id].blocked?.(state) ?? null }));
  const asked = wordsOf(query).filter((word) => !EMPTY_WORDS.has(word));
  if (!asked.length) return query.trim() ? [] : offered.filter(({ blocked }) => !blocked);
  const writing = /[\p{L}\p{N}]$/u.test(query) ? asked.at(-1)! : null;
  return offered
    .map((found) => ({ found, score: score(COMMANDS[found.id], asked, writing) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ found }) => found);
}

/** Zero unless every word is there. The start of a word is enough in the name, and elsewhere for the word that is still being written. */
function score({ name, words }: Command, asked: string[], writing: string | null): number {
  const [own, other] = [wordsOf(name), wordsOf(words)];
  let sum = 0;
  for (const word of asked) {
    const best = own.includes(word) ? 4 : own.some((one) => one.startsWith(word)) ? 3 : other.includes(word) ? 2 : word === writing && other.some((one) => one.startsWith(word)) ? 1 : 0;
    if (!best) return 0;
    sum += best;
  }
  return sum;
}
