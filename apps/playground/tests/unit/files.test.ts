/** What a person drops on the page becomes a line of the script. The engine runs each one. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Box, Vec3 } from "../../src/engine/types.ts";
import { kindOf, LARGEST_FILE, missingFrom, nameFor, type ShapeKind } from "../../src/files/files.ts";
import { whole } from "../../src/files/gltf.ts";
import { sidesOf } from "../../src/files/image.ts";
import { type Dropped, write, writePlate } from "../../src/files/lines.ts";
import { readTable, type Table, writeTable } from "../../src/files/table.ts";
import { edit, isYUp } from "../../src/language/change.ts";

const engine = (await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never;
const bytes = (text: string) => new TextEncoder().encode(text);
const LOGO = bytes('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill-rule="evenodd" d="M10 10H90V50H10Z M30 20V40H70V20Z"/></svg>');
const LAMP: Box = { min: [-0.1, -0.1, 0], max: [0.3, 0.1, 0.5] };

function run(session: Session, script: string) {
  const result = session.run(script);
  assert.ok(result.ok, `${"message" in result ? result.message : ""}\n${script}`);
  return result;
}
/** What the part fills. */
function boxOf(session: Session, script: string, name: string): Box {
  const result = run(session, script);
  const part = result.parts.find((part) => part.name === name);
  assert.ok(part, `${name} is a part of\n${script}`);
  const { positions } = result.geometries.find(({ id }) => id === part.geometry)!;
  const of = (axis: number) => [...positions].filter((_, i) => i % 3 === axis);
  return { min: [0, 1, 2].map((axis) => Math.min(...of(axis))) as Vec3, max: [0, 1, 2].map((axis) => Math.max(...of(axis))) as Vec3 };
}
/** A closed square, in the unit with this code. */
const dxf = (side: number, unit: number) =>
  bytes(["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", unit, "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", "0", "LWPOLYLINE", "8", "0", "90", 4, "70", 1, ...[[0, 0], [side, 0], [side, side], [0, side]].flatMap(([x, y]) => ["10", x, "20", y]), "0", "ENDSEC", "0", "EOF", ""].join("\n"));
const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by;

test("a file is known by its name, in any case, and the others are refused", () => {
  const names: [string, string | null][] = [["chair.glb", "model"], ["CHAIR.STL", "model"], ["logo.svg", "drawing"], ["plan.dxf", "drawing"], ["Inter Bold.TTF", "font"], ["Sales.CSV", "table"], ["brick.png", "image"], ["Foto.JPEG", "image"], ["photo.webp", null], ["part.step", null], ["notes.txt", null], ["glb", null]];
  for (const [name, kind] of names) assert.equal(kindOf(name), kind, name);
});

test("a script can still read the whole kit after the 33rd file arrives and a run fails", () => {
  const session = new Session(engine);
  const names = Array.from({ length: 33 }, (_, i) => `piece ${i + 1}.svg`);
  for (const name of names) session.give(name, LOGO);
  const script = names.map((name, i) => `p${i + 1} = load("${name}")`).join("\n");
  const failed = session.run(`missing = load("absent.svg")\n${script}`);
  assert.ok(!failed.ok && failed.file === "absent.svg");
  assert.deepEqual(run(session, script).parts.map(({ name }) => name), names.map((_, i) => `p${i + 1}`));
});

test("a file keeps its name, unless the script cannot say it or another file has it", () => {
  const taken = new Map([["logo.svg", LOGO]]);
  assert.equal(nameFor("chair.glb", bytes("x"), taken), "chair.glb");
  assert.equal(nameFor("logo.svg", bytes("other"), taken), "logo-2.svg");
  // The same file again is the same file.
  assert.equal(nameFor("logo.svg", LOGO.slice(), taken), "logo.svg");
  assert.equal(nameFor('my "best"\\logo\n#1.svg', LOGO, new Map()), "my -best--logo--1.svg");
  assert.equal(nameFor("Cadeira da vó (2).glb", LOGO, new Map()), "Cadeira da vó (2).glb");
});

test("the script says which files it needs", () => {
  const have = new Map([["chair.glb", LOGO]]);
  const script = 'a = load("chair.glb") # not "old.glb"\nb = load("logo.svg") | mat("wood.oak")\nc = text3d("read me.svg please", 1, 0.2, font="Inter.ttf")\n';
  assert.deepEqual(missingFrom(script, have), ["logo.svg", "Inter.ttf"]);
  assert.deepEqual(missingFrom("a = box(1, 1, 1)", have), []);
  // What a text says is no file.
  assert.deepEqual(missingFrom('a = text3d("logo.svg", 1, 0.2, "Inter.ttf")\nb = text3d( \'cup.glb\', 1, 0.2)', have), ["Inter.ttf"]);
});

test("a file that a script waits for is found, also under the name that another page gave it", () => {
  const other = bytes("<svg>other</svg>");
  const have = new Map([["logo.svg", LOGO]]);
  const waits: [string, string, Uint8Array, ReadonlyMap<string, Uint8Array>][] = [
    ["Ana-s logo.svg", "Ana's logo.svg", LOGO, new Map()],
    ["logo-2.svg", "logo.svg", other, have],
    // A Mac writes the accent apart from its letter.
    ["Cadeira da vó.glb", "Cadeira da vó.glb".normalize("NFD"), LOGO, new Map()],
    // A script from a computer has the folder too.
    ["models/chair.svg", "chair.svg", LOGO, new Map()],
  ];
  for (const [wanted, dropped, content, files] of waits) assert.equal(nameFor(dropped, content, files, [wanted]), wanted, dropped);
  assert.equal(nameFor("table.glb", LOGO, new Map(), ["models/chair.glb"]), "table.glb");
});

const file = (name: string, content: string | Uint8Array<ArrayBuffer>) => new File([content], name);
/** One triangle, as programs write it: the text in one file and the numbers in another. */
function triangle(uri: string) {
  const bin = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]).buffer);
  const indices = new Uint8Array(new Uint16Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2]).buffer);
  const all = new Uint8Array([...bin, ...indices]);
  const json = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ uri, byteLength: all.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }, { buffer: 0, byteOffset: bin.length, byteLength: indices.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, 0], max: [1, 1, 1] }, { bufferView: 1, componentType: 5123, count: 12, type: "SCALAR" }],
  };
  return { json: JSON.stringify(json), bin: all };
}

test("a glTF that comes with its other files is one file, in any order and with any of its names", async () => {
  for (const uri of ["chair.bin", "chair%20one.bin", "./buffers/chair.bin"]) {
    const { json, bin } = triangle(uri);
    const name = decodeURIComponent(uri).split("/").at(-1)!;
    const { files, refused } = await whole([file(name, bin), file("chair.gltf", json), file("logo.svg", LOGO)]);
    assert.deepEqual(files.map(({ name }) => name), ["chair.gltf", "logo.svg"], uri);
    assert.deepEqual(refused, []);
    const box = new Session(engine).measure("chair.gltf", new Uint8Array(await files[0].arrayBuffer()));
    assert.deepEqual(box.max.map((value, i) => value - box.min[i]), [1, 1, 1]);
  }
});

test("a glTF without its other files says which ones, and one that has all in it stays as it is", async () => {
  const { json, bin } = triangle("chair.bin");
  const { files, refused } = await whole([file("chair.gltf", json), file("logo.svg", LOGO)]);
  assert.deepEqual(files.map(({ name }) => name), ["logo.svg"]);
  assert.deepEqual(refused, [{ name: "chair.gltf", why: "it needs chair.bin. Drop them together." }]);
  const own = file("own.gltf", triangle(`data:application/octet-stream;base64,${Buffer.from(bin).toString("base64")}`).json);
  assert.deepEqual(await whole([own]), { files: [own], refused: [] });
  // What is no glTF is for the engine to refuse.
  for (const text of ["nope", "null", "[]", '{"buffers":[null]}', '{"buffers":[{"uri":5}],"images":[7]}', '{"buffers":{"uri":"a.bin"}}']) {
    const broken = file("broken.gltf", text);
    assert.deepEqual(await whole([broken]), { files: [broken], refused: [] }, text);
  }
});

test("one file that cannot be read does not hold up the others", async () => {
  const { json, bin } = triangle("chair.bin");
  const gone = Object.assign(file("gone.gltf", ""), { text: () => Promise.reject(new Error("moved")) });
  const { files, refused } = await whole([gone, file("chair.gltf", json), file("chair.bin", bin)]);
  assert.deepEqual(files.map(({ name }) => name), ["chair.gltf"]);
  assert.deepEqual(refused.map(({ name }) => name), ["gone.gltf"]);
});

test("a glTF that is too large with its files is refused before any of them is read", async () => {
  const read: string[] = [];
  /** Says that it is this large, and what is read of it. */
  const large = (name: string, size: number, text = "") => {
    const one = file(name, text);
    Object.defineProperty(one, "size", { value: size });
    one.arrayBuffer = async () => (read.push(name), new ArrayBuffer(3));
    one.text = async () => (read.push(name), text);
    return one;
  };
  const { json } = triangle("chair.bin");
  // Three bytes become four letters in the one file that the engine gets.
  const chair = await whole([large("chair.gltf", 1000, json), large("chair.bin", (LARGEST_FILE * 3) / 4)]);
  assert.deepEqual([chair.files, read], [[], ["chair.gltf"]]);
  assert.match(chair.refused[0].why, /32 MB/);
  read.length = 0;
  const huge = large("huge.gltf", LARGEST_FILE + 1, json);
  assert.deepEqual([(await whole([huge])).refused.length, read], [1, []]);
  // What fits is read.
  assert.equal((await whole([large("chair.gltf", 1000, json), large("chair.bin", LARGEST_FILE / 2)])).files.length, 1);
});

test("drawings that come together have one size, and stand in a line", () => {
  const session = new Session(engine);
  const box = session.measure("logo.svg", LOGO);
  session.give("logo.svg", LOGO);
  let script = "a = box(0.4, 0.2, 0.5, at=(0.1, 0, 0.25))\n";
  let scene = LAMP;
  const widths: number[] = [];
  for (let i = 0; i < 10; i++) {
    const { script: next, part } = write(script, { kind: "drawing", name: "logo.svg", box }, scene, LAMP);
    script = next;
    const { min, max } = boxOf(session, script, part);
    assert.ok(min[0] > scene.max[0], "beside what is there");
    widths.push(Number((max[0] - min[0]).toPrecision(3)));
    scene = { min: scene.min, max: [max[0], scene.max[1], scene.max[2]] };
  }
  assert.equal(new Set(widths).size, 1, `${widths}`);
});

test("a logo without a size gets one that fits the scene, and stands beside it on its ground", () => {
  const session = new Session(engine);
  const box = session.measure("logo.svg", LOGO);
  session.give("logo.svg", LOGO);
  const { script, part } = write("a = box(0.4, 0.2, 0.5, at=(0.1, 0, 0.25))\n", { kind: "drawing", name: "logo.svg", box }, LAMP);
  assert.equal(part, "logo");
  const logo = boxOf(session, script, "logo");
  const width = logo.max[0] - logo.min[0];
  assert.ok(width > 0.05 && width < 0.5, `${width} m wide in a scene of 0.5 m`);
  assert.ok(logo.min[0] > LAMP.max[0] && logo.min[0] < LAMP.max[0] + 0.3, "beside the scene");
  assert.ok(near(logo.min[2], 0, 1e-4), "on the ground");
  assert.ok(near((logo.min[1] + logo.max[1]) / 2, 0, 0.05), "in line with the scene");
});

/** How many of a unit are in a metre, by its definition. */
const IN_A_METRE = { m: 1, cm: 100, mm: 1000, um: 1e6, in: 1 / 0.0254, ft: 1 / 0.3048 };
/** How wide something is in metres, when a person drops it in a project with these units and nothing else. */
function widthInEmpty(unit: keyof typeof IN_A_METRE | null, name: string, content: Uint8Array): number {
  const session = new Session(engine);
  session.give(name, content);
  const [head, said] = [unit ? `units("${unit}")\n` : "", unit ?? "m"];
  const file = { kind: kindOf(name) as ShapeKind, name, box: session.measure(name, content, said) };
  const { script, part } = write(head, file, null, null, said);
  const { min, max } = boxOf(session, script, part);
  assert.ok(near(min[0], -max[0], (max[0] - min[0]) * 1e-3) && near(min[2], 0, (max[0] - min[0]) * 1e-3), `in the middle and on the ground: ${script}`);
  return (max[0] - min[0]) / IN_A_METRE[said];
}
const UNITS = [null, "m", "cm", "mm", "um", "in", "ft"] as const;
const plate = (size: string) => bytes(`<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 100 80"><path d="M0 0H100V80H0Z"/></svg>`);

test("a drawing with a size of its own has it in an empty project, in any unit", () => {
  const drawings: [string, Uint8Array, number][] = [
    ["mm.svg", plate('width="100mm" height="80mm"'), 0.1],
    ["cm.svg", plate('width="10cm" height="8cm"'), 0.1],
    ["inch.svg", plate('width="4in" height="3.2in"'), 0.1016],
    // Smaller than a coin, and larger than a house.
    ["small.svg", plate('width="8mm" height="6.4mm"'), 0.008],
    ["large.svg", plate('width="2000cm" height="1600cm"'), 20],
    // 4 is the code of the format for millimetres.
    ["plan.dxf", dxf(100, 4), 0.1],
  ];
  for (const [name, content, metres] of drawings) for (const unit of UNITS) assert.ok(near(widthInEmpty(unit, name, content), metres, metres * 1e-3), `${name} in ${unit}: ${widthInEmpty(unit, name, content)} m`);
});

test("a drawing with a size of its own keeps it beside a part that is much smaller or larger, in any unit", () => {
  // A plate of 20 mm beside a pin of 6 mm, and a card of 100 mm beside a house of 12 m.
  for (const [content, metres, room] of [[plate('width="20mm" height="16mm"'), 0.02, 0.006], [plate('width="100mm" height="80mm"'), 0.1, 12]] as const) {
    for (const unit of ["m", "cm", "mm", "in", "ft"] as const) {
      const session = new Session(engine);
      session.give("plate.svg", content);
      const scene: Box = { min: [0, 0, 0], max: [1, 1, 1].map((side) => side * room * IN_A_METRE[unit]) as Vec3 };
      const { script, part } = write(`units("${unit}")\n`, { kind: "drawing", name: "plate.svg", box: session.measure("plate.svg", content, unit) }, scene);
      const { min, max } = boxOf(session, script, part);
      const width = (max[0] - min[0]) / IN_A_METRE[unit];
      assert.ok(near(width, metres, metres * 1e-3), `${width} m and not ${metres} m, in ${unit} beside ${room} m`);
    }
  }
});

test("a drawing or a font without a size gets the same one in an empty project, whatever its unit", async () => {
  const font = new Uint8Array(await readFile(new URL("../../../../node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf", import.meta.url)));
  for (const [name, content] of [["icon.svg", LOGO], ["pixels.svg", plate('width="640" height="512"')], ["two.svg", bytes('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0H2V1H0Z"/></svg>')], ["plan.dxf", dxf(5000, 0)], ["Geist.ttf", font]] as const) {
    const widths = UNITS.map((unit) => widthInEmpty(unit, name, content));
    // A person sees it beside what they add next, which is about a metre.
    assert.ok(widths[0] >= 0.1 && widths[0] <= 3, `${name}: ${widths[0]} m`);
    for (const [i, width] of widths.entries()) assert.ok(near(width, widths[0], widths[0] * 1e-3), `${name} in ${UNITS[i]}: ${width} m and not ${widths[0]} m`);
  }
});

test("a model that knows its size keeps it, in any unit", () => {
  const source = new Session(engine);
  run(source, 'units("mm")\nseat = box(400, 380, 30)\nleg = box(30, 30, 450, at=(0, 0, -240))\n');
  const glb = source.export("glb");
  for (const [unit, size] of [["m", 0.4], ["mm", 400]] as const) {
    const session = new Session(engine);
    session.give("chair.glb", glb);
    const head = `units("${unit}")\n`;
    run(session, `${head}a = box(1, 1, 1)\n`);
    const { script } = write(head, { kind: "model", name: "chair.glb", box: session.measure("chair.glb", glb, unit) }, { min: [0, 0, 0], max: [1, 1, 1] });
    assert.doesNotMatch(script, /scale/);
    const box = boxOf(session, script, "chair");
    assert.ok(near(box.max[0] - box.min[0], size, size * 1e-3), `${box.max[0] - box.min[0]} ${unit}`);
    assert.ok(near(box.min[2], 0, size * 1e-3));
  }
});

test("a model of a format without a unit keeps a size that fits the scene, and gets one when it does not", () => {
  const session = new Session(engine);
  const obj = (size: number) => bytes(`v 0 0 0\nv ${size} 0 0\nv 0 ${size} 0\nv 0 0 ${size}\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n`);
  const room = (size: number): Box => ({ min: [0, 0, 0], max: [size, size, size] });
  const drop = (size: number, scene: Box | null) => write("", { kind: "model", name: "chair.obj", box: session.measure("chair.obj", obj(size)) }, scene).script;
  // A chair in metres beside a lamp in millimetres, and a cup in millimetres beside a desk in metres.
  for (const [size, scene] of [[1, 355], [40, 1.2]]) {
    session.give("chair.obj", obj(size));
    const { min, max } = boxOf(session, drop(size, room(scene)), "chair");
    const share = (max[0] - min[0]) / scene;
    assert.ok(share > 0.1 && share <= 0.5, `${share} of the scene`);
  }
  assert.doesNotMatch(drop(90, room(355)), /scale/);
  // Nothing says what it should be, so it is what the file says.
  assert.doesNotMatch(drop(40, null), /scale/);
});

test("an OBJ stands as it is until somebody says which way is up, and then keeps its ground, its place and its size", () => {
  const session = new Session(engine);
  // A post of 1 x 3 x 1. One program wrote its height along Y, and another along Z.
  const post = (up: "y" | "z") => bytes(`v 0 0 0\nv 1 0 0\n${up === "y" ? "v 0 3 0\nv 0 0 1" : "v 0 -1 0\nv 0 0 3"}\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n`);
  const size = ({ min, max }: Box) => max.map((value, i) => Number((value - min[i]).toFixed(3)));
  const scene: Box = { min: [-2, -2, 0.5], max: [2, 4, 3] };
  for (const up of ["y", "z"] as const) {
    session.give("post.obj", post(up));
    const { script, part } = write("x = 7\n", { kind: "model", name: "post.obj", box: session.measure("post.obj", post(up)) }, scene);
    const before = boxOf(session, script, part);
    assert.equal(isYUp(script, part), false);
    assert.deepEqual(size(before), up === "y" ? [1, 3, 1] : [1, 1, 3], "nobody guessed");
    const turned = edit(script, part, { kind: "up", isY: true })!;
    assert.equal(isYUp(turned, part), true);
    const after = boxOf(session, turned, part);
    assert.deepEqual(size(after), up === "y" ? [1, 1, 3] : [1, 3, 1]);
    for (const box of [before, after]) {
      assert.ok(near(box.min[2], 0.5, 1e-4), `${box.min[2]} is not on the ground`);
      assert.ok(near(box.min[0], before.min[0], 1e-4) && box.min[0] > scene.max[0]);
      assert.ok(near((box.min[1] + box.max[1]) / 2, 1, 1e-4), "in the middle of the scene");
    }
    assert.deepEqual(size(boxOf(session, edit(turned, part, { kind: "up", isY: false })!, part)), size(before));
  }
});

test("only a model that does not say which way is up asks for it", () => {
  assert.equal(isYUp('a = load("a.glb")', "a"), null);
  assert.equal(isYUp('a = load("a.stl")', "a"), null);
  assert.equal(isYUp('a = box(1, 1, 1) | add(load("a.obj"))', "a"), null);
  assert.equal(isYUp("a = load('A.OBJ', yup=true, union=true) | scale(2)", "a"), true);
  assert.equal(isYUp('a = load("a.obj", true)', "a"), true);
  assert.equal(edit('a = load("a.obj", union=true) | scale(2) # chair', "a", { kind: "up", isY: true }), 'a = load("a.obj", yup=true, union=true) | scale(2) # chair');
});

test("a size that no script can write is refused", () => {
  const box = { min: [0, 0, 0], max: [1e30, 1e30, 1e30] } as Box;
  assert.throws(() => write("", { kind: "drawing", name: "a.svg", box }, LAMP), /size/);
});

test("a file that the engine cannot read says so before anything is written", () => {
  const session = new Session(engine);
  assert.throws(() => session.measure("broken.glb", bytes("nope")), (error: Error) => /^GLB too short$/.test(error.message));
  assert.throws(() => session.measure("broken.ttf", bytes("nope")), /too short to be a TrueType/);
  assert.throws(() => session.measure("empty.svg", bytes("<svg></svg>")), /no shapes/);
});

type Engine = ConstructorParameters<typeof Session>[0];

test("a dropped file is read once to know what it fills", () => {
  const plate = (attributes: string) => `<svg ${attributes} xmlns="http://www.w3.org/2000/svg"><!-- ${"a drawing with much in it ".repeat(400)} --><rect x="5" y="5" width="30" height="20"/></svg>`;
  const lines = (units: string) => `0\nSECTION\n2\nHEADER\n999\n${"much in it ".repeat(400)}\n${units}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n10\n0\n20\n0\n40\n5\n0\nENDSEC\n0\nEOF\n`;
  const post = `# Blender 5.2.1 LTS\n${"# much in it\n".repeat(400)}v 1 0 0\nv 20 0 0\nv 1 60 0\nv 1 0 7\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n`;
  for (const [name, body, size, said] of [
    ["a.svg", plate('viewBox="0 0 40 30"'), [30, 20], { isSized: false, hasColors: false }],
    ["a.svg", plate('viewBox="0 0 40 30" width="80mm" height="60mm"'), [60, 40], { isSized: true, hasColors: false }],
    ["a.svg", plate('data-a="x > y" width="2in" height="2in" viewBox="0 0 50.8 50.8"'), [30, 20], { isSized: true, hasColors: false }],
    ["a.svg", plate('width="40" height="30"'), [30, 20], { isSized: false, hasColors: false }],
    ["a.dxf", lines(""), [10, 10], { isSized: false, hasColors: false }],
    ["a.dxf", lines("9\n$INSUNITS\n70\n0\n"), [10, 10], { isSized: false, hasColors: false }],
    ["a.dxf", lines("9\n$INSUNITS\n70\n5\n"), [100, 100], { isSized: true, hasColors: false }],
    ["a.obj", post, [19, 7, 60], { isYUp: true }],
    // Two shapes that cross on a plate open only in their colors, so they are measured in them the first time.
    ["a.svg", plate('width="40mm" height="30mm" viewBox="0 0 40 30"').replace("</svg>", '<rect x="10" y="8" width="10" height="8" fill="red"/><rect x="15" y="10" width="10" height="8" fill="blue"/></svg>'), [30, 20], { isSized: true, hasColors: true }],
  ] as const) {
    let read = 0;
    const { createSession } = engine as Engine;
    const counting = { createSession: () => {
      const session = createSession.call(engine);
      const { insertAsset } = session;
      session.insertAsset = (name: string, bytes: Uint8Array) => ((read += bytes.length), insertAsset.call(session, name, bytes));
      return session;
    } } as unknown as Engine;
    const { min, max, ...rest } = new Session(counting).measure(name, bytes(body), "mm");
    size.forEach((side, axis) => assert.ok(near(max[axis] - min[axis], side, 0.05), `${name}: ${max[axis] - min[axis]} and not ${side}`));
    assert.deepEqual(rest, said, body.slice(0, 90));
    assert.ok(read < 1.2 * body.length, `${name}: read ${(read / body.length).toFixed(1)} times`);
  }
});

test("measuring a file does not touch the scene", () => {
  const session = new Session(engine);
  run(session, "a = box(1, 2, 3)\n");
  session.measure("logo.svg", LOGO);
  assert.match(session.check("a"), /a/);
  assert.ok(session.export("glb").length > 100);
});

test("another file with the same name takes the place of the first one", () => {
  const session = new Session(engine);
  const script = 'a = load("logo.svg")\n';
  session.give("logo.svg", LOGO);
  const wide = boxOf(session, script, "a");
  session.give("logo.svg", bytes('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M10 10H30V50H10Z"/></svg>'));
  const narrow = boxOf(session, script, "a");
  assert.equal(wide.max[0] - wide.min[0], 80);
  assert.equal(narrow.max[0] - narrow.min[0], 20);
});

test("the names of the lines come from the file, and are not those of other parts", () => {
  const box = { min: [0, 0, 0], max: [1, 1, 1] } as Box;
  const at = (name: string, script = "") => write(script, { kind: "model", name, box } satisfies Dropped, null).part;
  assert.equal(at("Office Chair v2.glb"), "Office_Chair_v2");
  assert.equal(at("2024-chair.glb"), "chair");
  assert.equal(at("椅子.glb"), "model");
  assert.equal(at("lamp.glb", "lamp = box(1, 1, 1)\n"), "lamp_2");
  // The scene does not show a name that starts with `_`, and `PI` is a number.
  assert.equal(at("_final_v2.glb"), "final_v2");
  assert.equal(at("__x.glb"), "x_2");
  assert.equal(at("PI.glb"), "PI_2");
});

test("a font writes a text that can be read beside the scene", async () => {
  const font = await readFile(new URL("../../../../node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf", import.meta.url));
  const session = new Session(engine);
  const letters = new Uint8Array(font);
  session.give("Geist.ttf", letters);
  const { script, part } = write("", { kind: "font", name: "Geist.ttf", box: session.measure("Geist.ttf", letters) }, LAMP);
  assert.match(script, /text3d\("Text", .*"Geist\.ttf"\)/);
  const { min, max } = boxOf(session, script, part);
  assert.ok(max[0] - min[0] > 0.1 && max[0] - min[0] < 0.6);
  assert.ok(near(min[2], 0, 1e-3));
  for (const size of [1, 100, 355]) {
    const scene: Box = { min: [0, 0, 0], max: [size, size, size] };
    const beside = write("", { kind: "font", name: "Geist.ttf", box: session.measure("Geist.ttf", letters) }, scene);
    const { min } = boxOf(session, beside.script, beside.part);
    assert.ok(near(min[2], 0, size * 1e-4), `${min[2]} above the ground of a scene of ${size}`);
  }
});

test("a script that needs a file from somewhere else says which one, and what to do", () => {
  const session = new Session(engine);
  for (const script of ['a = load("logo.svg")', 'a = text3d("Hi", 1, 0.2, "Inter.ttf")', 'load_scene("house.glb")', 'rows = load_csv("sales.csv")']) {
    const name = /"([^"]+\.\w+)"/.exec(script)![1];
    assert.deepEqual(session.run(`b = box(1, 1, 1)\n${script}\n`), { ok: false, line: 2, message: `This page does not have ${name}. Drop it, or choose it here.`, file: name });
  }
  assert.deepEqual(session.run('rows = load_json("sales.json")\n'), { ok: false, line: 1, message: "This page cannot use sales.json." });
});

test("an OBJ of a program that puts Y up stands, and its line says so", () => {
  const post = "v 0 0 0\nv 20 0 0\nv 0 60 0\nv 0 0 20\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n";
  for (const [header, start, height] of [
    ["# Blender 5.2.1 LTS\n", 'post = load("post.obj", yup=true)', 60],
    ["# This file uses centimeters as units for non-parametric coordinates.\n", 'post = load("post.obj", yup=true)', 60],
    ["# Blender 5.2.1 LTS\n# up: Z\n", 'post = load("post.obj")', 20],
    ["# Created by FreeCAD <https://www.freecad.org>\n", 'post = load("post.obj")', 20],
    ["", 'post = load("post.obj")', 20],
  ] as const) {
    const session = new Session(engine);
    const file = bytes(header + post);
    session.give("post.obj", file);
    const { script, part, fills } = write("", { kind: "model", name: "post.obj", box: session.measure("post.obj", file, "mm") }, null, null, "mm");
    assert.ok(script.startsWith(`${start} |`), `${header}${script}`);
    const box = boxOf(session, `units("mm")\n${script}`, part);
    assert.ok(near(box.max[2] - box.min[2], height, 1e-3), `${header}${box.max[2] - box.min[2]} high`);
    assert.ok(near(fills.max[2], box.max[2], 1e-3), "the next file finds its place beside it");
  }
});

test("a drawing with colors comes in with them, and its line says so", () => {
  const svg = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 40 20">${inside}</svg>`;
  for (const [what, drawing, call, width] of [
    ["a white disc over a square", svg('<rect width="20" height="20" fill="#203040"/><circle cx="10" cy="10" r="6" fill="#fff"/>'), 'badge = load("badge.svg", colors=true)', 20],
    ["shapes that cross, which had no solid", svg('<rect width="20" height="20" fill="#203040"/><rect x="15" y="5" width="25" height="10" fill="red"/>'), 'badge = load("badge.svg", colors=true)', 40],
    ["a stroke over its fill", svg('<rect x="5" y="5" width="10" height="10" fill="red" stroke="#203040" stroke-width="4"/>'), 'badge = load("badge.svg", colors=true)', 14],
    ["one color", svg('<path fill-rule="evenodd" d="M0 0h20v20H0z M5 5h9v9H5z"/>'), 'badge = load("badge.svg")', 20],
    ["a plate with holes", svg('<rect width="20" height="20"/><circle cx="10" cy="10" r="6"/>'), 'badge = load("badge.svg")', 20],
  ] as const) {
    const session = new Session(engine);
    const file = bytes(drawing);
    session.give("badge.svg", file);
    const { script, part, fills } = write("", { kind: "drawing", name: "badge.svg", box: session.measure("badge.svg", file, "mm") }, null, null, "mm");
    assert.equal(script.split(" | ")[0], call, what);
    const box = boxOf(session, `units("mm")\n${script}`, part);
    assert.ok(near(box.max[0] - box.min[0], width, 1e-3) && near(fills.max[0] - fills.min[0], width, 1e-3), `${what}: ${box.max[0] - box.min[0]} wide`);
  }
});

const countOf = ({ rows, separator, hasHeader }: Table) => rows(separator).length - Number(hasHeader);

test("a table is read as the person sees it: its numbers, without the names of the columns", () => {
  // The file, its rows, and a cell with the number that a person reads there.
  const tables: [string, string, number, string, number][] = [
    ["names over numbers", "month,value\nJan,23\nFeb,19\n", 2, "[1][1]", 19],
    ["numbers alone", "12,3\n4,5\n", 2, "[0][0]", 12],
    ["the mark that Excel puts first", "\uFEFF12,3\n4,5\n", 2, "[0][0]", 12],
    ["semicolons, and lines of Windows", "mes;valor\r\nJan;23\r\n", 1, "[0][1]", 23],
    ["tabs", "month\tvalue\nJan\t23\n", 1, "[0][1]", 23],
    ["notes and empty lines", "# from the shop\n\nmonth,value\n\nJan,23\n# end\n", 1, "[0][1]", 23],
    ["numbers in quotes", '"month","value"\n"Jan","23"\n', 1, "[0][1]", 23],
    ["a comma in a name over semicolons", "place, city;value\nBar, Rio;7\n", 1, "[0][1]", 7],
    ["a comma in a name in quotes", 'place,value\nOslo,3\n"Rio, RJ",7\n', 2, "[1][1]", 7],
    ["a semicolon in a name in quotes", '"Rio; RJ",7\n"Oslo; NO",3\n', 2, "[1][1]", 3],
    ["a quote and a line break in a name in quotes", 'a,b\n"he said ""hi,\nyou""",5\n', 1, "[0][1]", 5],
    ["an inch, which is no quote", 'pipe,size\nshort 5",7\nlong 9",8\n', 2, "[1][1]", 8],
    ["decimal commas", "mes;valor\nJan;23\nFev;1.234,5\n", 2, "[1][1]", 1234.5],
    ["decimal commas in quotes, after tabs", 'mes\tvalor\nJan\t"23,5"\n', 1, "[0][1]", 23.5],
    ["decimal commas in a single column", "valor\n23,5\n24,1\n", 2, "[1][0]", 24.1],
    ["whole numbers on both sides of a comma", "x,y\n23,5\n", 1, "[0][1]", 5],
  ];
  for (const [what, body, rows, cell, value] of tables) {
    const session = new Session(engine);
    const table = readTable(bytes(body));
    assert.equal(countOf(table), rows, what);
    const [, row, column] = cell.match(/\[(\d+)\]\[(\d+)\]/)!;
    assert.equal(table.rows(table.separator)[Number(row) + Number(table.hasHeader)][Number(column)], value, `${what}, on the page`);
    session.give("my sales.csv", bytes(body));
    const { script, part } = writeTable("a = box(1, 1, 1)", "my sales.csv", table);
    assert.equal(part, "my_sales", what);
    const box = boxOf(session, `${script}bar = box(my_sales${cell}, len(my_sales), 1)\n`, "bar");
    assert.ok(near(box.max[0] - box.min[0], value, 1e-4) && near(box.max[1] - box.min[1], rows, 1e-4), what);
  }
});

test("a quote that never closes is refused, because the rest of the table would be one cell", () => {
  assert.throws(() => readTable(bytes('a,1\n"b,2\nc,3\n')), /row 2 and never closes/);
});

test("a table of words keeps its first row, because nothing says that it is another thing", () => {
  assert.equal(countOf(readTable(bytes("Ana,Rio\nBo,Oslo\n"))), 2);
  assert.equal(writeTable("", "people.csv", readTable(bytes("Ana,Rio\nBo,Oslo\n"))).script, 'people = load_csv("people.csv")\n');
});

test("a table has a name that the script does not use", () => {
  const table = readTable(bytes("a,b\n1,2\n"));
  assert.equal(writeTable("sales = 3\n", "sales.csv", table).script, 'sales = 3\nsales_2 = load_csv("sales.csv", header=true)\n');
  assert.equal(writeTable("", "2024.csv", table).part, "table");
});

test("what is no table is refused before the script has it", () => {
  const photo = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0xff);
  const windows = Uint8Array.of(0x4d, 0xea, 0x73, 0x2c, 0x31, 0x0a);
  const utf16 = Uint8Array.of(0xff, 0xfe, 0x61, 0, 0x2c, 0, 0x31, 0);
  for (const body of [photo, windows, utf16, bytes("a\0b,1\n")]) assert.throws(() => readTable(body), /not text in UTF-8/);
  for (const body of ["", "\n \n", "# only a note\n"]) assert.throws(() => readTable(bytes(body)), /no rows/);
});

/** The start of a PNG with these sides. */
const png = (width: number, height: number) => {
  const file = new Uint8Array(33);
  file.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(file.buffer).setUint32(16, width);
  new DataView(file.buffer).setUint32(20, height);
  return file;
};

test("an image says how large it is, and one that no script can use says why", () => {
  assert.deepEqual(sidesOf(png(640, 480)), { width: 640, height: 480 });
  // A JPEG of a camera has a block about the camera before the one with its size.
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, 6, 1, 2, 3, 4, 0xff, 0xff, 0xc2, 0, 17, 8, 0x04, 0x38, 0x07, 0x80, 3, 0, 0]);
  assert.deepEqual(sidesOf(jpeg), { width: 1920, height: 1080 });
  assert.throws(() => sidesOf(png(9000, 100)), /9000 × 100 points\. Make it 8,192 or less/);
  assert.throws(() => sidesOf(bytes("hello")), /no PNG or JPEG inside/);
  assert.throws(() => sidesOf(jpeg.slice(0, 12)), /no PNG or JPEG inside/);
});

test("an image beside the scene is a plate with its proportion, on the same ground", () => {
  const { script, part, fills } = writePlate("lamp = box(0.4, 0.2, 0.5)\n", "Capa do disco.png", { width: 1000, height: 500 }, LAMP);
  assert.equal(part, "Capa_do_disco");
  const [width, , height] = fills.max.map((value, axis) => value - fills.min[axis]);
  assert.ok(near(width / height, 2, 1e-6) && near(fills.min[2], LAMP.min[2], 1e-9) && fills.min[0] > LAMP.max[0], JSON.stringify(fills));
  assert.match(script, /^lamp = .*\nCapa_do_disco = box\(.*\) \| box_uv\(rect=\(0, 0, 1, 1\), faces="front"\) \| mat\(.*texture="Capa do disco\.png".*faces="front"\)\n$/);
});

test("a scene opens without its image, says which one it is, and takes it when it comes", () => {
  const session = new Session(engine);
  const script = 'wall = box(1, 1, 1) | box_uv() | mat("brick", texture="brick.png")\npost = box(1, 1, 3) | mat("oak", color=(1, 0, 0))';
  const before = run(session, script);
  assert.deepEqual([before.absent, before.parts.map(({ name }) => name)], [["brick.png"], ["post", "wall"]]);
  session.give("brick.png", png(4, 4));
  assert.deepEqual(run(session, script).absent, []);
  // A model is no surface: the scene cannot do without it.
  const other = session.run('chair = load("chair.glb")');
  assert.ok(!other.ok && other.file === "chair.glb");
});
