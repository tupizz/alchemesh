/** One table feeds the keys, the buttons, the tips and the search. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMANDS, type CommandId, commandOf, find, showKeys } from "../../src/studio/commands.ts";
import { INITIAL, type State } from "../../src/studio/state.ts";

const LAMP = { name: "lamp" } as State["parts"][number];
const editing: State = { ...INITIAL, project: { id: "1", name: "Stool" }, ready: true, parts: [LAMP], selected: "lamp", fields: [], canUndo: true, canRedo: true };
const press = (key: string, options: Partial<KeyboardEvent> = {}, apple = true) =>
  commandOf({ key, code: /^\d$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...options } as KeyboardEvent, apple);

test("no key does two things", () => {
  const keys = Object.values(COMMANDS).flatMap((command) => ("keys" in command && command.keys ? [command.keys] : []));
  assert.equal(new Set(keys).size, keys.length);
});

test("the keys that people bring from Blender still work", () => {
  const expected: Record<string, CommandId> = { g: "move", r: "rotate", s: "scale", h: "hide", 1: "front", 3: "right", 7: "top", 0: "corner", 5: "perspective" };
  for (const [key, id] of Object.entries(expected)) assert.equal(press(key), id, key);
  assert.equal(press("1", { code: "Numpad1" }), "front");
  assert.equal(press("7", { ctrlKey: true }), "bottom");
  assert.equal(press(".", { code: "NumpadDecimal" }), "frame-part");
  assert.equal(press("Home", { code: "Home" }), "frame");
  assert.equal(press("Escape", { code: "Escape" }), "deselect");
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
  ["print", "download-3mf"],
  ["stl", "download-stl"],
  ["save", "download-glb"],
  ["cad", "download-step"],
  ["top view", "top"],
  ["from above", "top"],
  ["zoom to fit", "frame"],
  ["go back", "undo"],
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
];
for (const [query, id] of SEARCHES) test(`"${query}" finds ${id} first`, () => assert.equal(find(query, { ...editing, canInvite: true })[0]?.id, id));

test("words that no action has find nothing, so that Claude can be asked", () => {
  for (const query of ["paint it red", "add a chimney", "qwerty"]) assert.deepEqual(find(query, editing), []);
});

test("without words it offers what can be done now, and with words it says why something cannot", () => {
  const open = find("", { ...INITIAL, ready: true, parts: [LAMP] }).map(({ id }) => id);
  assert.ok(!open.includes("scale") && !open.includes("undo") && open.includes("top"));
  assert.ok(find("", editing).some(({ id }) => id === "scale"));
  assert.match(find("scale", { ...editing, selected: null, fields: null })[0].blocked!, /Select a part/);
  assert.match(find("scale", { ...editing, busy: true })[0].blocked!, /model is building/);
  const viewer = { ...editing, fields: null, room: { canEdit: false } as State["room"] };
  assert.match(find("scale", viewer)[0].blocked!, /only look/);
});

test("every name is different, and every action can be found by its own name", () => {
  const all = Object.entries(COMMANDS);
  assert.equal(new Set(all.map(([, { name }]) => name)).size, all.length);
  const states: State[] = [{ ...editing, canInvite: true }, { ...editing, busy: true }, { ...editing, work: "calculating" }, { ...editing, trouble: "stopped" }, { ...editing, room: { canEdit: true } as State["room"] }];
  for (const [id, { name }] of all) {
    // The search is where the person already is.
    if (id === "search") continue;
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
