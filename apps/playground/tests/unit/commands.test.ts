/** One table feeds the keys, the buttons, the tips and the search. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { closed, COMMANDS, type CommandId, commandOf, find, showKeys } from "../../src/studio/commands.ts";
import { INITIAL, type State } from "../../src/studio/state.ts";

const LAMP: State["parts"][number] = { name: "lamp", geometry: "lamp", matrices: [[]], triangles: 12, measures: null };
const editing: State = { ...INITIAL, project: { id: "1", name: "Stool", remembers: false }, ready: true, parts: [LAMP], selected: "lamp", selection: ["lamp"], fields: [], canUndo: true, canRedo: true };
const press = (key: string, options: Partial<KeyboardEvent> = {}, apple = true) =>
  commandOf({ key, code: /^\d$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...options } as KeyboardEvent, apple);

test("no key does two things", () => {
  const keys = Object.values(COMMANDS).flatMap(({ keys, alsoKeys = [] }) => [...(keys ? [keys] : []), ...alsoKeys]);
  assert.equal(new Set(keys).size, keys.length);
});

test("the keys that people bring from Blender still work", () => {
  const expected: Record<string, CommandId> = { g: "move", r: "rotate", s: "scale", h: "hide", a: "select-all", x: "delete", 1: "front", 3: "right", 7: "top", 0: "corner", 5: "perspective" };
  for (const [key, id] of Object.entries(expected)) assert.equal(press(key), id, key);
  assert.equal(press("1", { code: "Numpad1" }), "front");
  assert.equal(press("0", { code: "Numpad0" }), "camera");
  assert.equal(press("7", { ctrlKey: true }), "bottom");
  assert.equal(press(".", { code: "NumpadDecimal" }), "frame-part");
  assert.equal(press("Home", { code: "Home" }), "frame");
  assert.equal(press("Escape", { code: "Escape" }), "deselect");
  assert.equal(press("A", { shiftKey: true }), "add");
  assert.equal(press("D", { shiftKey: true }), "duplicate");
  assert.equal(press("F2", { code: "F2" }), "rename");
  // The keys that other programs delete with. A laptop from Apple only has the second one.
  for (const key of ["Delete", "Backspace"]) assert.equal(press(key, { code: key }), "delete");
  // Caps Lock writes the same letter as Shift, and is not Shift.
  assert.equal(press("A"), "select-all");
  assert.equal(press("G", { shiftKey: true }), "move");
});

test("while a shared scene opens, its link stays in the address, and the person can leave", () => {
  // Its code may not be here either.
  const opening: State = { ...INITIAL, opening: "soon" };
  assert.match(COMMANDS.share.blocked!(opening)!, /opening/i);
  assert.ok(find("leave", opening).some(({ id, blocked }) => id === "leave" && !blocked));
  assert.equal(COMMANDS.share.blocked!({ ...opening, opening: null }), null);
});

test("on a Mac the key is Command, and elsewhere Control", () => {
  assert.equal(press("z", { metaKey: true }), "undo");
  assert.equal(press("Z", { metaKey: true, shiftKey: true }), "redo");
  assert.equal(press("k", { metaKey: true }), "search");
  // In a field on a Mac, this cuts the rest of the line.
  assert.equal(press("k", { ctrlKey: true }), null);
  assert.equal(press("z", { ctrlKey: true }, false), "undo");
  assert.equal(press("k", { ctrlKey: true }, false), "search");
  assert.equal(press("g", { metaKey: true }), null);
  assert.equal(press("g", { altKey: true }), null);
  assert.deepEqual([showKeys("Mod+Shift+Z", true), showKeys("Mod+Shift+Z", false)], [["⇧", "⌘", "Z"], ["Ctrl", "Shift", "Z"]]);
});

const SEARCHES: [string, CommandId][] = [
  ["make bigger", "scale"],
  ["Make it bigger", "scale"],
  ["resize", "scale"],
  ["turn", "rotate"],
  ["drag", "move"],
  ["print", "download-flat"],
  ["bed", "download-flat"],
  ["print in place", "download-3mf"],
  ["stl", "download-stl"],
  ["save", "download-glb"],
  ["cad", "download-step"],
  ["top view", "top"],
  ["from above", "top"],
  ["zoom to fit", "frame"],
  ["go back", "undo"],
  ["history", "versions"],
  ["restore", "versions"],
  ["share", "share"],
  ["friends", "invite"],
  ["invisible", "hide"],
  ["wire", "wire"],
  ["colors", "material"],
  ["sign in", "connect"],
  ["orthographic", "perspective"],
  ["screenshot", "download-picture"],
  ["png", "download-picture"],
  ["transparent", "download-cutout"],
  ["import", "add-file"],
  ["my logo", "add-file"],
  ["cube", "add-box"],
  ["add", "add-box"],
  ["ball", "add-sphere"],
  ["donut", "add-ring"],
  ["letters", "add-text"],
  ["human", "add-person"],
  ["duplicate", "duplicate"],
  ["clone", "duplicate"],
  ["remove", "delete"],
  ["rename", "rename"],
  ["everything selected", "select-all"],
];
for (const [query, id] of SEARCHES) test(`"${query}" finds ${id} first`, () => assert.equal(find(query, { ...editing, canInvite: true })[0]?.id, id));

test("words that no action has find nothing, so that Claude can be asked", () => {
  for (const query of ["paint it red", "add a chimney", "qwerty"]) assert.deepEqual(find(query, editing), []);
});

test("the list of shapes has nothing else in it", () => {
  assert.deepEqual(find("Add ", editing).map(({ id }) => COMMANDS[id].name), ["Add box", "Add cylinder", "Add sphere", "Add cone", "Add ring", "Add text", "Add person"]);
  // A word that is not finished can still become another one.
  assert.ok(find("addr", editing).some(({ id }) => id === "share"));
});

test("without words it offers what can be done now, and with words it says why something cannot", () => {
  const open = find("", { ...INITIAL, ready: true, parts: [LAMP] }).map(({ id }) => id);
  assert.ok(!open.includes("scale") && !open.includes("undo") && open.includes("top"));
  assert.ok(find("", editing).some(({ id }) => id === "scale"));
  assert.match(find("scale", { ...editing, selected: null, selection: [], fields: null })[0].blocked!, /Select a part/);
  assert.match(find("scale", { ...editing, busy: true })[0].blocked!, /model is building/);
  const viewer = { ...editing, fields: null, room: { canEdit: false } as State["room"] };
  assert.match(find("scale", viewer)[0].blocked!, /only look/);
});

test("who can only look puts nothing in the scene, but can give a file that it waits for", () => {
  const viewer: State = { ...editing, room: { canEdit: false } as State["room"] };
  assert.match(closed(viewer)!, /only look/);
  assert.equal(closed(viewer, false), null);
  assert.match(closed({ ...viewer, opening: "soon" }, false)!, /opening/);
  const add = (state: State) => find("Import a file", state)[0].blocked;
  assert.match(add(viewer)!, /only look/);
  assert.equal(add({ ...viewer, error: { ok: false, line: 1, message: "", file: "logo.svg" } }), null);
});

test("what a hand cannot change says why, and names the part", () => {
  const several: State = { ...editing, selected: "lamp", selection: ["bulbs", "lamp"], shared: "bulbs" };
  for (const id of ["move", "delete", "duplicate"] as const) assert.equal(COMMANDS[id].blocked!(several), "No line of the script makes only bulbs");
  // A name is for one part, and the last one has a line.
  assert.equal(COMMANDS.rename.blocked!(several), null);
  for (const id of ["add-box", "delete", "rename", "duplicate"] as const) {
    assert.match(COMMANDS[id].blocked!({ ...editing, busy: true })!, /model is building/);
    assert.match(COMMANDS[id].blocked!({ ...editing, room: { canEdit: false } as State["room"] })!, /only look/);
    assert.match(COMMANDS[id].blocked!({ ...editing, opening: "soon" })!, /opening/);
    assert.match(COMMANDS[id].blocked!({ ...editing, ready: false })!, /loading/);
  }
});

test("every name is different, and every action can be found by its own name", () => {
  const all = Object.entries(COMMANDS);
  assert.equal(new Set(all.map(([, { name }]) => name)).size, all.length);
  const states: State[] = [{ ...editing, canInvite: true }, { ...editing, busy: true }, { ...editing, work: "calculating" }, { ...editing, trouble: "stopped" }, { ...editing, time: { length: 6, isPlaying: true } }, { ...editing, log: [{ id: "1", kind: "answer", text: "A stool." }] }, { ...editing, hasCamera: true }, { ...editing, canPose: true }, { ...editing, hasKeys: true }, { ...editing, parts: [{ ...LAMP, name: "lamp copies", matrices: [[], []] }], selected: "lamp copies", selection: ["lamp copies"] }, { ...editing, room: { canEdit: true } as State["room"] }];
  for (const [id, { name }] of all) {
    // The search is where the person already is, and it shows every shape.
    if (id === "search" || id === "add") continue;
    assert.ok(states.some((state) => find(name, state).slice(0, 2).some((found) => found.id === id)), name);
  }
});

test("there is no picture of a scene that nobody sees", () => {
  const stool = { name: "stool" } as State["parts"][number];
  const scene = { ...editing, parts: [LAMP, stool] };
  for (const id of ["download-picture", "download-cutout"] as const) {
    assert.equal(COMMANDS[id].blocked!({ ...scene, hidden: new Set(["lamp"]) }), null);
    assert.match(COMMANDS[id].blocked!({ ...scene, hidden: new Set(["lamp", "stool"]) })!, /hidden/);
    assert.match(COMMANDS[id].blocked!({ ...scene, parts: [] })!, /empty/);
  }
});
