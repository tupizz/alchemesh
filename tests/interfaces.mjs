#!/usr/bin/env node
/**
 * The same requests through every interface. Each one must give the answer that the row expects.
 *
 * node tests/interfaces.mjs             the npm package and its two programs
 * node tests/interfaces.mjs target/ci   also the native programs in that folder
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { loadAlchemesh } from "../lib/index.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const NODE = process.execPath;
const NATIVE = process.argv[2] && resolve(process.argv[2]);

const ROUND_BODY = 'units("mm")\nbody = box(20, 20, 20) | bevel(all, 2, segs=8)\npin = cyl(5, 20, at=(40, 0, 0))\n';
const FINISH = 'sign = box(1,1,1) | mat("paint",color=(1,0,0),metallic=1,roughness=0.2,emissive=(0,0.5,0))';
const TWO_FINISHES = FINISH + ' | color(1,0,0,faces=top)';
const COPIES = '_block = box(1,1,1)\ninst(_block | color(1,0,0), at=[(0,0,0)], name="one")\ninst(_block | color(0,1,0), at=[(2,0,0)], name="two")';
const LENS = 'lens = box(1,1,1) | mat("glass", transmission=1)\ncap = box(1,1,1, at=(2,0,0)) | color(1,0,0)';
const FACETED = "The STEP file has flat facets in place of round faces of body";

const COMMAND_LINES = {
  "npm alchemesh": [NODE, join(REPO, "bin/alchemesh.mjs")],
  ...(NATIVE && { alchemesh: [join(NATIVE, "alchemesh")] }),
};
const MCP_SERVERS = {
  "npm alchemesh-mcp": [NODE, join(REPO, "bin/alchemesh-mcp.mjs")],
  ...(NATIVE && { "alchemesh-mcp": [join(NATIVE, "alchemesh-mcp")] }),
};

const CONVERTERS = NATIVE ? { alchemesh: [join(NATIVE, "alchemesh")], "alchemesh-cad": [join(NATIVE, "alchemesh-cad")] } : {};

/** A new interface is one line here: its name and how to talk to it. */
const INTERFACES = {
  "npm package": inProcess,
  ...(NATIVE && { "alchemesh-server": http }),
  ...Object.fromEntries(Object.entries(COMMAND_LINES).map(([who, program]) => [who, commandLine(...program)])),
  ...Object.fromEntries(Object.entries(MCP_SERVERS).map(([who, program]) => [who, mcp(...program)])),
};

/** The interfaces that take a JSON object, whose options can have any name and type. */
const JSON_INTERFACES = {
  ...(NATIVE && { "alchemesh-server": async (args) => (await postEval(args)).json() }),
  ...Object.fromEntries(Object.entries(MCP_SERVERS).map(([who, program]) => [who, callEval(...program)])),
};

const OPEN_SHEET = "p = sheet([[(0,0,0),(1,0,0)],[(0,1,0),(1,1,0)]], t=0, open=true)";
const CUBE = "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nf 1 4 3 2\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n";
const KIT = Array.from({ length: 40 }, (_, i) => `piece ${String(i).padStart(2, "0")}.obj`);

const TWO_PARTS = "lid_7 = box(1, 1, 1)\nbase_7 = box(2, 2, 2)";
const ONE_BY_ONE = ["glb", "gltf", "svg", "pdf", "dxf"].map((format) => [
  `a .${format} has the name of its part, and the answer says what it left out`,
  { request: { code: TWO_PARTS, out: `a.${format}` }, expect: { volumes: { lid_7: 1, base_7: 8 }, inFile: ["base_7"], leftOut: 1 } },
]);

/** Well written up to the part that is never calculated, and what the refusal says. */
const HIDDEN_MISTAKES = [
  ["v = 1 if true else 1 2", "line 2: unexpected number '2'"],
  ["xs = [x if x > 0 else for x in [1]]", "line 2: unknown identifier 'for'"],
  ["v = 1 if true else max(1,, 2)", "line 2: unexpected ','"],
  ["a = 1 or (2, 3]", "line 2: '(' is closed by ']'"],
  ["a = 1 or [2)", "line 2: '[' is closed by ')'"],
];

/** Scripts that run and do not do what they say, and what the warning says. */
const SILENT_TRAPS = [
  ["p = box(1,1,1) | cut(box(1,1,1, at=(5,0,0)))", "cut nothing"],
  ["p = box(1,1,1) | subsurf(2, crease=0.5)", "angle in degrees"],
  ['p = box(1,1,1) | deform("noise", amount=0.05, scale=3)', "8 points"],
];

/** An image of two pixels: red, then blue. */
const RED_BLUE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR42mP4z8DAwPAfAAcAAf/Hcw2XAAAAAElFTkSuQmCC", "base64");
const BALL = "sphere(0.5, segs=48, rings=24";

/** Scripts whose picture shows what the material says, and the colours in its front view. */
const PICTURES = {
  "a light block stays visible from all four views with a weak lamp": {
    code: 'units("m")\nblock = box(1,1,1) | color(0.8,0.8,0.8)\nlight("point", at=(0,-3,3), intensity=1)',
    volumes: { block: 1 },
    shows: [[0.25, 0.25, "visible"], [0.75, 0.25, "visible"], [0.25, 0.75, "visible"], [0.75, 0.7, "visible"]],
  },
  "chrome still reflects the room with a weak lamp": {
    code: 'units("m")\nball = sphere(1, segs=64) | mat("chrome")\nlight("point", at=(0,-3,3), intensity=1)',
    volumes: { ball: 4.172 },
    shows: [[0.25, 0.25, "visible"]],
  },
  "a point on the left and a spot aimed at the right of a wall away from the origin": {
    code: 'wall = box(2,0.5,2,at=(5,0,0))\nlight("point", at=(4.5,-0.55,0), color=(1,0,0), intensity=5)\nlight("spot", at=(5.5,-1,0), target=(5.5,0,0), color=(0,0,1), intensity=32)',
    volumes: { wall: 2 },
    shows: [[0.15, 0.27, "red"], [0.35, 0.27, "blue"]],
  },
  "the image of a material": {
    code: 'block_7 = box(1, 1, 1) | box_uv(rect=(0, 0, 1, 1)) | mat("photo", texture="red_blue.png")',
    files: { "red_blue.png": RED_BLUE },
    volumes: { block_7: 1 },
    shows: [[0.15, 0.3, "red"], [0.35, 0.3, "blue"]],
  },
  "what a metal reflects, in its own colour, beside a plastic that reflects white": {
    code: `brass_7 = ${BALL}, at=(-0.6, 0, 0)) | mat("brass", color=(0.9, 0, 0), metallic=1, roughness=0.5)
plastic_7 = ${BALL}, at=(0.6, 0, 0)) | mat("plastic", color=(0.9, 0, 0), metallic=0, roughness=0)`,
    volumes: { brass_7: 0.52, plastic_7: 0.52 },
    // The middle of each ball, moved up and right to where the key light is mirrored.
    shows: [[0.157, 0.236, "red"], [0.392, 0.236, "white"]],
  },
};

/** Whether red, green and blue, from 0 to 255, are the colour of that name. */
const COLORS = {
  visible: rgb => Math.min(...rgb) > 48,
  red: ([r, g, b]) => r > 60 && r > 1.6 * Math.max(g, b),
  blue: ([r, g, b]) => b > 60 && b > 1.6 * Math.max(r, g),
  white: (rgb) => Math.min(...rgb) > 120,
};

/** The colours of a preview, at places from 0 to 1. Its rows have 8 bits and the PNG filter Sub. */
function pixels(png) {
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const data = [];
  for (let i = 8; i < png.length; i += 12 + png.readUInt32BE(i)) {
    if (png.toString("latin1", i + 4, i + 8) === "IDAT") data.push(png.subarray(i + 8, i + 8 + png.readUInt32BE(i)));
  }
  const rows = inflateSync(Buffer.concat(data));
  const stride = 1 + 3 * width;
  assert.equal(rows.length, stride * height);
  return (u, v) => {
    const row = Math.floor(v * height) * stride;
    const sum = [0, 0, 0];
    for (let x = 0; x <= Math.floor(u * width); x++) for (let k = 0; k < 3; k++) sum[k] = (sum[k] + rows[row + 1 + 3 * x + k]) & 255;
    return sum;
  };
}

// The volumes come from the corners of the outlines, such as 10 * (n / 2 * 50^2 * sin(360 / n)), less what the box takes.
const LID = "extrude2d([(-55,-60), (55,-60), (60,-55), (60,55), (55,60), (-55,60), (-60,55), (-60,-55)], 9.2, 12)";
const RING = `(${LID.replace("9.2, 12", "-9.2, 9.2")} | cut(cyl(57, 30, segs=96, z0=-15)))`;
const SHALLOW_CUTS = `units("mm")
bevelled = box(40, 40, 10, z0=0) | bevel(vertical, 4) | cut(box(1, 10, 30, at=(20, 0, 5)))
mark = cyl(50, 10, z0=0) | rot(0, 0, 5.625) | cut(box(0.12, 4, 30, at=(49.7592, 0, 5)))
eight = regpoly2d(8, 50, rot=22.5) | extrude2d(0, 10) | cut(box(2, 10, 30, at=(46.194, 0, 5)))
sixteen = regpoly2d(16, 50, rot=11.25) | extrude2d(0, 10) | cut(box(0.4, 10, 30, at=(49.039264, 0, 5)))
lid_first = ${LID} | add(${RING})
ring_first = ${RING} | add(${LID})`;

/**
 * request: { code, strict = true, scene = false, out, files }, where `files` lie beside the script
 * expect:  { volumes } or { refusal }, then
 *          inFile    the parts whose name is in the file that was written
 *          leftOut   how many parts the answer says it left out
 *          json      fields that an answer in JSON has
 *          warns     what the only warning says
 *          shows     colours of the picture, as [from the left, from the top, name]
 *          paint     names of materials and of attributes that are in the file that was written
 */
const REQUESTS = {
  "a box has the volume of its sides": {
    request: { code: "p = box(1, 2, 3)" },
    expect: { volumes: { p: 6 } },
  },
  "a shallow cut takes away what it cuts, and a union adds nothing": {
    request: { code: SHALLOW_CUTS },
    expect: { volumes: { bevelled: 15630, mark: 78033.727, eight: 70610.68, sixteen: 76516.686, lid_first: 116544.622, ring_first: 116544.622 } },
  },
  "a misspelt name is refused with a suggestion": {
    request: { code: "p = bxo(1, 2, 3)", out: "a.stl" },
    expect: { refusal: "did you mean 'box'" },
  },
  ...Object.fromEntries(HIDDEN_MISTAKES.map(([code, refusal]) => [
    `a mistake in a part that is not calculated is refused: ${code.split("\n").at(-1)}`,
    { request: { code: `p = box(1, 1, 1)\n${code}`, out: "a.stl" }, expect: { refusal } },
  ])),
  "strict refuses an open surface": {
    request: { code: OPEN_SHEET, out: "a.stl" },
    expect: { refusal: "invariant violation on 'p'" },
  },
  "without strict an open surface is kept": {
    request: { code: OPEN_SHEET, strict: false },
    expect: { volumes: { p: 0 } },
  },
  "strict refuses a Boolean that moved its tool": {
    request: { code: "p = box(2,2,2) | add(box(1,1,1) | rot(0,0,0.0000001), at=(1.499999,1,1.5))", out: "a.stl" },
    expect: { refusal: "ALCHEMESH_BOOLEAN_APPROXIMATE" },
  },
  "a kit of 40 files is read whole": {
    request: {
      code: KIT.map((name, i) => `p${i} = load("${name}") | move(${2 * i}, 0, 0)`).join("\n"),
      files: Object.fromEntries(KIT.map((name) => [name, CUBE])),
    },
    expect: { volumes: Object.fromEntries(KIT.map((_, i) => [`p${i}`, 1])) },
  },
  "a file is read from beside the script": {
    request: { code: 'm = load("cube.obj")', files: { "cube.obj": CUBE } },
    expect: { volumes: { m: 1 } },
  },
  "a file name can come from a variable": {
    request: { code: 'folder = "parts_"\nm = load(folder + "cube.obj")', files: { "parts_cube.obj": CUBE } },
    expect: { volumes: { m: 1 } },
  },
  "the options of load can come before the file": {
    request: { code: 'm = load(yup=false, path="cube.obj")', files: { "cube.obj": CUBE } },
    expect: { volumes: { m: 1 } },
  },
  "a wide stroke of an SVG is ink": {
    request: { code: 'm = load("bar.svg")', files: { "bar.svg": '<svg fill="none" stroke="black" stroke-width="2"><path d="M2 2H22"/></svg>' } },
    expect: { volumes: { m: 40 }, warns: "read as drawn lines" },
  },
  "a thin stroke of an SVG is a cut line": {
    request: { code: 'm = load("cut.svg")', files: { "cut.svg": '<svg fill="none" stroke="black" stroke-width="0.1"><rect width="20" height="10"/></svg>' } },
    expect: { volumes: { m: 200 }, warns: "read as cut lines" },
  },
  "an OBJ of Blender is read as Z up, and the answer says how to stand it up": {
    request: { code: 'm = load("cube.obj")', files: { "cube.obj": `# Blender 5.2.1 LTS\n${CUBE}` } },
    expect: { volumes: { m: 1 }, warns: "set yup=true" },
  },
  "a backslash in a file name is not an escape": {
    request: { code: 'm = load("new\\cube.obj")', files: { "new\\cube.obj": CUBE } },
    expect: { volumes: { m: 1 } },
  },
  "a file name can have an apostrophe": {
    request: { code: 'm = load("ana\'s.obj")', files: { "ana's.obj": CUBE } },
    expect: { volumes: { m: 1 } },
  },
  "a missing file is refused by its name": {
    request: { code: 'm = load("nothing.obj")' },
    expect: { refusal: "nothing.obj" },
  },
  "an export of one part says how many it left out": {
    request: { code: TWO_PARTS, out: "a.stl" },
    expect: { volumes: { lid_7: 1, base_7: 8 }, leftOut: 1 },
  },
  ...Object.fromEntries(ONE_BY_ONE),
  "a scene has every part": {
    request: { code: TWO_PARTS, out: "a.glb", scene: true },
    expect: { volumes: { lid_7: 1, base_7: 8 }, inFile: ["lid_7", "base_7"] },
  },
  "the JSON answer has the sections and the accuracy of the curves": {
    request: { code: "chord_tol(0.01)\np = cyl(1, 2)\nsection(p, z=0.5)" },
    expect: { json: ["sections", "chord_features"] },
  },
  ...Object.fromEntries(SILENT_TRAPS.map(([code, warns]) => [`a trap is explained: ${code}`, { request: { code }, expect: { warns } }])),
  "a selection of faces that matches nothing is refused with a suggestion": {
    request: { code: 'p = box(1, 1, 1) | mat("red", color=(1,0,0), faces="topp")', out: "a.glb" },
    expect: { refusal: "did you mean 'top'?" },
  },
  "a second set of copies with the same name is refused": {
    request: { code: "_tile = box(1, 1, 1)\ninst(_tile, at=[(0, 0, 0)])\ninst(_tile, at=[(5, 0, 0)])", out: "a.glb", scene: true },
    expect: { refusal: "already placed copies called 'tile'" },
  },
  "a painted part is still painted after subsurf": {
    request: { code: "p = box(1, 1, 1) | vcolor(color=(1, 0, 0)) | subsurf(1, crease=30)", out: "a.glb" },
    expect: { volumes: { p: 1 }, inFile: ["p"], paint: ["COLOR_0"] },
  },
  "glass stays on a window that is pushed in": {
    request: {
      code: 'p = box(4,0.3,3) | imprint(rect2d(1,1.4), faces=front, tag="win") | extrude("win", -0.12) | mat("glass", color=(0,0,1), faces="win")',
      out: "a.glb",
    },
    expect: { volumes: { p: 3.432 }, inFile: ["p"], paint: ["glass"] },
  },
  "a long loop is fine": {
    request: { code: "_xs = [i for i in range(40000)]\np = box(len(_xs) / 40000, 2, 3)" },
    expect: { volumes: { p: 6 } },
  },
  "a loop without an end is refused by the work budget": {
    request: { code: "p = box(1, 1, 1)\nx = [i for i in range(100000000)]", out: "a.glb" },
    expect: { refusal: "line 2: the script needs more than its work budget of 80000000 units" },
  },
  ...Object.fromEntries(Object.entries(PICTURES).map(([what, { code, files, volumes, shows }]) => [
    `a picture shows ${what}`,
    { request: { code, files, out: "a.png", scene: true }, expect: { volumes, shows } },
  ])),
  "an unknown format is refused with the list": {
    request: { code: "p = box(1, 1, 1)", out: "a.xyz" },
    expect: { refusal: "supported: .glb" },
  },
};

/** Options added to `{ code: "p = box(1, 2, 3)" }`, and what the refusal says. */
const REFUSED_OPTIONS = {
  "a text is not a boolean": [{ strict: "false" }, "'strict' must be a boolean, got \"false\""],
  "a text is not a number": [{ size: "big" }, "'size' must be an integer, got \"big\""],
  "a number is not a text": [{ part: 3 }, "'part' must be a string, got 3"],
  "a misspelt option": [{ stirct: false }, "unknown argument 'stirct'"],
  "an unknown mode": [{ mode: "xray" }, "unknown render mode 'xray'"],
};

/** Where the parts of a 3MF are, by name: the lowest and the highest point of each one. */
function heights(file) {
  const objects = file.toString("latin1").matchAll(/<object id="\d+" name="([^"]+)".*?<\/object>/g);
  return Object.fromEntries([...objects].map(([xml, name]) => {
    const z = [...xml.matchAll(/ z="([^"]+)"/g)].map(([, number]) => Number(number));
    return [name, [Math.min(...z), Math.max(...z)].map((number) => Math.round(number * 100) / 100 + 0)];
  }));
}

const SIGN = 'units("mm")\nboard = box(180, 90, 4) | rot(90, 0, 0)\nletter = text3d("A", 22, 3, at=(0, 0, 2)) | rot(90, 0, 0)\nbeam = box(20, 20, 300)\n';
const FLAT = { beam: [0, 20], board: [0, 4], letter: [0, 3] };

/**
 * { args, env, input, status = 0, out, err, absent, flat }: the exit code, what stdout and stderr must contain,
 * a file that must not be there, and the `heights` of the parts in `a.3mf`.
 * The folder has `part.alchemesh`, `inside/main.alchemesh`, which includes a file beside it, and `cube.obj`.
 */
const COMMANDS = {
  "include reads beside the script": { args: ["eval", "inside/main.alchemesh"], out: "vol=8.000" },
  "eval writes all its files or none": {
    args: ["eval", "part.alchemesh", "--out", "a.stl", "--out", "b.xyz"],
    status: 1,
    err: /b.xyz: .*supported: .glb/,
    absent: "a.stl",
  },
  "a face limit in the environment": {
    args: ["eval", "cube.alchemesh"], env: { ALCHEMESH_MAX_FACES: "5" }, status: 1, err: /exceeds max face budget \(5\)/,
  },
  "an unknown dialect is a usage error": {
    args: ["eval", "part.alchemesh", "--dialect", "klingon"], status: 2, err: "unknown dialect 'klingon'",
  },
  "every file can have the other name of its format": {
    args: ["eval", "part.alchemesh", "--out", "a.stl", "--out", "b.vrml"],
    out: "parts=1",
  },
  "a preview that is too large is made smaller, and the answer says so": {
    args: ["eval", "part.alchemesh", "--size", "9999", "--out", "a.png"],
    err: /WARN: --size 9999 clamped to 2048 \(supported range 128\.\.=2048\)/,
  },
  "a round part that is flat facets in a STEP file has its name told": {
    args: ["eval", "round.alchemesh", "--scene", "--out", "a.step"],
    err: new RegExp(`^NOTE: ${FACETED}$`, "m"),
  },
  "3MF names all the finish it drops in one note": {
    args: ["eval", "finish.alchemesh", "--out", "a.3mf"],
    err: /^NOTE: 3MF omits metal, roughness and glow for sign .*$/m,
  },
  "OBJ names the glow as well as the metal and roughness": {
    args: ["eval", "finish.alchemesh", "--json", "--out", "a.obj"],
    out: /"warnings":\["OBJ omits metal, roughness and glow for sign/,
  },
  "a USD part gets one finish, even when the two faces have the same color": {
    args: ["eval", "finishes.alchemesh", "--out", "a.usda"],
    err: /^NOTE: USD keeps one .*metal, roughness and glow.*sign/m,
  },
  "an ordinary box needs no note": {
    args: ["eval", "part.alchemesh", "--json", "--out", "a.obj", "--out", "a.3mf", "--out", "a.usdz"],
    out: /"warnings":\[\]/,
  },
  "the JSON answer names the glass in the 3MF file": {
    args: ["eval", "lens.alchemesh", "--scene", "--json", "--out", "a.3mf"],
    out: /"warnings":\["3MF omits light transmission for lens/,
  },
  "the JSON answer has that sentence too": {
    args: ["eval", "round.alchemesh", "--scene", "--json", "--out", "a.stp"],
    out: new RegExp(`"warnings":\\[[^\\]]*${FACETED}"`),
  },
  "a STEP file of a cylinder has no such sentence, although another part would": {
    args: ["eval", "round.alchemesh", "--json", "--out", "a.step"],
    out: /^(?!.*flat facets)/,
  },
  "another format has no such sentence": {
    args: ["eval", "round.alchemesh", "--scene", "--json", "--out", "a.stl"],
    out: /^(?!.*flat facets)/,
  },
  "one word lays every part flat, and the answer names the one that a common bed is too small for": {
    args: ["eval", "sign.alchemesh", "--laid-flat", "--out", "a.3mf", "--render", "a.png"],
    err: /^NOTE: beam is larger than a common bed \(220 x 220 mm\)$/m,
    flat: FLAT,
  },
  "the JSON answer names it too": {
    args: ["eval", "sign.alchemesh", "--laid-flat", "--json", "--out", "a.3mf"],
    out: /"warnings":\[[^\]]*beam is larger than a common bed/,
    flat: FLAT,
  },
  "without that word the parts are where the script has them": {
    args: ["eval", "sign.alchemesh", "--scene", "--out", "a.3mf"],
    flat: { beam: [-150, 150], board: [-45, 45], letter: [-10.94, 10.94] },
  },
  "a missing script says so": {
    args: ["eval", "nothing.alchemesh"], status: 1, err: /cannot read 'nothing\.alchemesh': .*no such file or directory.*check the path/i,
  },
  "a missing mesh suggests checking the path": {
    args: ["inspect", "nothing.glb"], status: 1, err: /nothing\.glb.*check the path/i,
  },
  "a missing file says so": {
    args: ["eval", "missing.alchemesh"],
    status: 1,
    err: /load\(\): .*nothing\.obj.*no such file or directory/i,
  },
  "a missing include says so": {
    args: ["eval", "lost.alchemesh"],
    status: 1,
    err: /include\(\): .*nothing\.alchemesh.*no such file or directory/i,
  },
};

/** What an MCP server answers to one line, with the fields and the folder of `COMMANDS`. */
const LOAD_CUBE = toolCall("eval", { code: 'm = load("cube.obj")' });
const TOO_MANY_FACES = /exceeds max face budget \(5\)/;
const MUG_BESIDE_ITS_TABLE = `units("mm")
floor = box(2000, 1600, 10, z0=-10)
table = box(400, 400, 500, z0=0)
mug = cyl(40, 95, z0=500, at=(660, 0, 0))
mug_handle = torus(22, 5, at=(702, 0, 547), rot=(90, 0, 0))`;
const TWO_COLOURS = 'block = box(1,1,1) | color(1,0,0) | mat("top", color=(0,0,1), faces=top)';
const GRADIENT = 'block = box(1,1,1) | color(1,1,1) | vcolor(low=(1,0,0), high=(0,1,0), axis=x, faces=top)';
const TWO_OPACITIES = 'block = box(1,1,1) | color(1,1,1) | mat("top", color=(1,1,1), alpha=0.5, faces=top)';
const CALLS = {
  "USD reports glow strength even on a part with a single finish": {
    input: toolCall("eval", { code: 'sign = box(1,1,1) | mat("bulb",emissive=(1,0,0),emissive_strength=5)', out: ["a.usda"] }),
    out: /NOTE: USD omits glow strength for sign/,
  },
  "a strength with no light has no effect": {
    input: toolCall("eval", { code: 'sign = box(1,1,1) | mat("off",emissive=(0,0,0),emissive_strength=5)', out: ["a.usdz"] }),
    out: /^(?![^]*NOTE:)[^]*a\.usdz/,
  },
  "a USD file of copies needs a note only when they share a mesh": {
    input: [toolCall("eval", { code: COPIES, out: ["a.usda"] }), toolCall("export", { scene: true, path: "b.usdz" })].join("\n"),
    out: /NOTE: USD keeps one color for .*copies(?![^]*NOTE:)[^]*b\.usdz/,
  },
  "only the active finishes count, and a single glow survives USD": {
    input: toolCall("eval", { code: FINISH + ' | mat("red",emissive=(1,0,0))', out: ["a.usda"] }),
    out: /^(?![^]*NOTE:)[^]*a\.usda/,
  },
  "USD compares emission on faces, even with one color and one roughness": {
    input: toolCall("eval", { code: 'top = box(1,1,1) | color(1,1,1) | mat("light",color=(1,1,1),emissive=(1,0,0),faces=top)', out: ["a.usdz"] }),
    out: /NOTE: USD keeps one setting for glow on top/,
  },
  "a gradient needs GLB when neither OBJ nor 3MF can keep the corner colours": {
    input: toolCall("eval", { code: GRADIENT, out: ["a.obj", "a.3mf"] }),
    out: /^(?![^]*3MF keeps them)[^]*NOTE: .*3MF .*gradient.*block.*GLB/,
  },
  "USD names the part with more than one opacity": {
    input: toolCall("eval", { code: TWO_OPACITIES, out: ["a.usda"] }),
    out: /NOTE: USD keeps one opacity for block/,
  },
  "one note names both colour losses and the format that keeps the colours": {
    input: toolCall("eval", { code: TWO_COLOURS, out: ["a.obj", "a.usda"] }),
    out: /NOTE: OBJ omits colors for block .*3MF keeps them.*USD keeps one color for block/,
  },
  "the note names an image and the surface properties OBJ drops": {
    input: toolCall("eval", { code: 'block = box(1,1,1) | box_uv(size=1) | mat("photo", texture="red_blue.png", metallic=1, roughness=0.2)', out: ["a.obj", "a.3mf", "a.usda"] }),
    out: /NOTE: OBJ, 3MF and USD omit images for block.*OBJ and 3MF omit metal and roughness for block/,
  },
  "a person keeps their separate shells, and a stray piece still gets a warning": {
    input: [
      toolCall("eval", { code: 'units("m")\nwalker = person(moves=[("run", 2)])' }),
      toolCall("inspect", { lint: true }),
      toolCall("eval", { code: "loose = person() | add(box(0.1,0.1,0.1,at=(5,0,0))) | move(10,0,0)" }),
    ].join("\n"),
    out: /^(?![^]*FLOATING_SHELL[^\n]*walker:)[^]*OK lint: 0 findings[^]*FLOATING_SHELL[^\n]*loose:/,
  },
  ...Object.fromEntries([
    "person(at=[(0,0,0),(1,0,0),(2,0,0)])",
    "person() | array(3, step=(1,0,0))",
    "person() | radial(4, r=2)",
    "person(at=(2,0,0)) | radial(4)",
  ].map(code => [
    `people keep their shells with ${code}`,
    { input: [toolCall("eval", { code: `units("m")\nwalkers = ${code}` }), toolCall("inspect", { lint: true })].join("\n"),
      out: /^(?![^]*FLOATING_SHELL)[^]*walkers:[^]*OK lint: 0 findings/ },
  ])),
  "a loose box among people in a circle still gets a warning": {
    input: toolCall("eval", { code: "walkers = person() | radial(4, r=2) | add(box(0.1,0.1,0.1, at=(5,0,0)))" }),
    out: /FLOATING_SHELL[^\n]*walkers:/,
  },
  "gaps of the same set give the two ends of the range": {
    input: [
      toolCall("eval", { code: "_pin=cyl(0.5,1,z0=0)\nrow=inst(_pin, at=[(1.5*i,0,0.00001*i) for i in range(60)])\nfloor=box(95,2,0.5,at=(45,0,-0.25))" }),
      toolCall("inspect", { lint: true }),
    ].join("\n"),
    out: /LINT: 2 finding[^]*GRAZING_GAP[^]*floor<->pin \(50 pairs: floor<->pin_10,[^]*min_dist=1\.00e-4\.\.5\.90e-4/,
  },
  "five overlapping copies give ten clashes with each other and five with the wall": {
    input: [
      toolCall("eval", { code: '_pin = cyl(0.5,1)\nrow = inst(_pin, at=[(0.22*i,0,0) for i in range(5)], name="row")\nwall = box(5,0.4,0.5)' }),
      toolCall("inspect", { lint: true }),
    ].join("\n"),
    out: /^(?![^]*row_4<->)(?![^]*row_4=INTERSECTING)[^]*row<->row \(10 pairs: row_0<->row_1, row_0<->row_2, row_0<->row_3, \.\.\.\)[^]*row<->wall \(5 pairs: row_0<->wall,[^]*LINT: 2 finding[^]*row<->row \(10 pairs: row_0<->row_1, row_0<->row_2, row_0<->row_3, \.\.\.\)[^]*row<->wall \(5 pairs: row_0<->wall,/,
  },
  "a round part that is flat facets in a STEP file has its name told, by eval and by export": {
    input: `${toolCall("eval", { code: ROUND_BODY, out: ["a.step"], scene: true })}\n${toolCall("export", { path: "b.stp", part: "body" })}`,
    out: new RegExp(`NOTE: ${FACETED}[^]*NOTE: ${FACETED}`),
  },
  "the answer names the glass once per export, including a batch": {
    input: [
      toolCall("eval", { code: LENS, out: ["a.obj", "a.3mf", "a.usda", "b.usdz", "a.glb"], scene: true }),
      toolCall("export", { path: "b.obj", part: "lens" }),
    ].join("\n"),
    out: /NOTE: OBJ, 3MF and USD omit light transmission for lens[^]*NOTE: OBJ omits light transmission for lens/,
  },
  "a solid part and a GLB of the whole scene need no note about glass": {
    input: [toolCall("eval", { code: LENS, out: ["a.usda", "a.obj"] }), toolCall("export", { path: "b.glb", scene: true })].join("\n"),
    out: /^(?![^]*(?:omits opacity|light transmission))[^]*b\.glb/,
  },
  "a STEP file of a cylinder, and another format, have no such sentence": {
    input: `${toolCall("eval", { code: ROUND_BODY, out: ["a.step"] })}\n${toolCall("export", { paths: ["b.stl"], scene: true })}`,
    out: /^(?![^]*flat facets)[^]*b\.stl/,
  },
  "every file can have the other name of its format": {
    input: `${toolCall("eval", { code: "p = box(1, 1, 1)" })}\n${toolCall("export", { paths: ["a.stl", "b.vrml"] })}`,
    out: "exported 'b.vrml'",
  },
  "a face limit": { args: ["--max-faces", "5"], input: LOAD_CUBE, out: TOO_MANY_FACES },
  "a face limit in the environment": { env: { ALCHEMESH_MAX_FACES: "5" }, input: LOAD_CUBE, out: TOO_MANY_FACES },
  "an option wins over the environment": {
    args: ["--max-faces=6"], env: { ALCHEMESH_MAX_FACES: "5" }, input: LOAD_CUBE, out: "vol=1.000",
  },
  "a limit in the environment that is not a number is ignored": {
    env: { ALCHEMESH_MAX_FACES: "many" }, input: LOAD_CUBE, out: "vol=1.000",
  },
  "a size limit": { args: ["--max-import-bytes=99"], input: LOAD_CUBE, out: /exceeds max (import )?size \(99 bytes\)/ },
  "a line over 16 MiB is refused, and the next one is answered": {
    input: `${toolCall("eval", { code: "#".repeat(16 * 1024 * 1024) })}\n${LOAD_CUBE}`,
    out: /"code":-32600,"message":"request exceeds 16777216-byte frame limit"[^]*vol=1\.000/,
  },
  "eval writes all its files or none": {
    input: toolCall("eval", { code: "p = box(1, 1, 1)", out: ["a.stl", "b.xyz"] }),
    out: /export 'b.xyz' failed after eval succeeded .*supported: .glb/,
    absent: "a.stl",
  },
  "a script with a mistake of writing changes nothing, and undo goes back one good script": {
    input: [
      toolCall("eval", { code: "base = box(1, 1, 1)" }),
      toolCall("eval", { code: "other = box(2, 2, 2)" }),
      toolCall("eval", { code: "base = box(9, 9, 9)\nv = 1 if true else 1 2" }),
      toolCall("tx", { action: "undo" }),
    ].join("\n"),
    out: /ERR: line 2: unexpected number '2'[^]*OK undo\\nOK \[[\d.]+ms\] parts=1\\n- base: [^]* vol=1\.000 /,
  },
  "parts that nothing holds are named once, and again when somebody asks for the whole report": {
    input: [
      toolCall("eval", { code: MUG_BESIDE_ITS_TABLE }),
      toolCall("eval", { code: "rug = box(300, 300, 2, z0=0, at=(-500, 0, 0))" }),
      toolCall("inspect", { lint: true }),
      toolCall("eval", { code: "table = box(400, 400, 500, z0=0, at=(660, 0, 0))" }),
      toolCall("inspect", { lint: true }),
    ].join("\n"),
    out: /^(?:(?!in the air).)*\\nin the air: nothing holds mug \+ mug_handle\. .*\n(?:(?!in the air).)*\n.*\\nin the air: nothing holds mug \+ mug_handle\. .*\n(?:(?!in the air).)*\n(?:(?!in the air).)*\n$/,
  },
  "a new material is a change, with the material before it": {
    input: [
      toolCall("eval", { code: 'a = box(1,1,1) | mat("red", color=(1,0,0))\nb = box(2,2,2)\nc = box(3,3,3)' }),
      toolCall("eval", { code: 'a = a | mat("blue", color=(0,0,1))' }),
    ].join("\n"),
    out: /unchanged\(2\): b, c [^]*diff: a: material red -> blue\b/,
  },
  "export writes all its files or none": {
    input: `${toolCall("eval", { code: "p = box(1, 1, 1)" })}\n${toolCall("export", { paths: ["a.stl", "b.xyz"] })}`,
    out: /export 'b.xyz' failed: .*supported: .glb/,
    absent: "a.stl",
  },
};

/** The programs with a `convert` command, with the fields and the folder of `COMMANDS`. */
const CONVERSIONS = {
  "the format override determines the material note": {
    args: ["convert", "finish.alchemesh", "--to", "3mf", "model.bin"],
    err: /^NOTE: 3MF omits metal, roughness and glow for sign .*$/m,
  },
  "only the output that loses the finish gets the note": {
    args: ["convert", "--json", "finishes.alchemesh", "-o", "a.usda,b.glb"],
    out: /"warnings":\["USD keeps one .*metal, roughness and glow.*sign.*"warnings":\[\]/,
  },
  "an approximate Boolean is reported": { args: ["convert", "shifted.alchemesh", "a.stl"], err: /^WARN: .*ALCHEMESH_BOOLEAN_APPROXIMATE/ },
  "a face limit in the environment": {
    args: ["convert", "cube.alchemesh", "a.stl"], env: { ALCHEMESH_MAX_FACES: "5" }, status: 1, err: /exceeds max face budget \(5\)/,
  },
  "include reads beside the script": { args: ["convert", "inside/main.alchemesh", "a.stl"], out: /size=\[2.00,2.00,2.00\]/ },
};

const EMPTY_ROOT = "ERR: ALCHEMESH_MCP_ROOT is empty: name a folder, or unset it to stay in the start folder";

const OLD_ROOT = "ERR: SCULTA_MCP_ROOT is not read anymore: name the folders in ALCHEMESH_MCP_ROOT";

/**
 * How an MCP server starts, with the fields and the folder of `COMMANDS`.
 * A limit that cannot be understood stops the server: starting without it would leave another limit.
 */
const STARTS = {
  "no root": { args: [] },
  "a root": { args: ["--root", "inside"] },
  "a root in the environment": { env: { ALCHEMESH_MCP_ROOT: "inside" } },
  "a blank root": { args: ["--root", " "], status: 2, err: "--root '' is not a folder" },
  "an empty --root=": { args: ["--root="], status: 2, err: "--root '' is not a folder" },
  "a bare --root": { args: ["--root"], status: 2, err: "--root needs a folder" },
  "a flag instead of the root": { args: ["--root", "--log", "x.jsonl"], status: 2, err: "--root '--log' is not a folder" },
  "a root that does not exist": { args: ["--root", "typo"], status: 2, err: "--root 'typo' is not a folder" },
  "one good root and one blank": { args: ["--root", "inside", "--root="], status: 2, err: "--root '' is not a folder" },
  "an empty environment": { env: { ALCHEMESH_MCP_ROOT: "" }, status: 2, err: EMPTY_ROOT },
  "a blank environment": { env: { ALCHEMESH_MCP_ROOT: "  " }, status: 2, err: EMPTY_ROOT },
  "a good root and an empty environment": {
    args: ["--root", "inside"], env: { ALCHEMESH_MCP_ROOT: "" }, status: 2, err: EMPTY_ROOT,
  },
  "only a separator in the environment": { env: { ALCHEMESH_MCP_ROOT: delimiter }, status: 2, err: "--root '' is not a folder" },
  "a face limit of zero": { args: ["--max-faces", "0"], status: 2, err: "--max-faces must be a positive integer \\(got '0'\\)" },
  "a bare face limit": { args: ["--max-faces"], status: 2, err: "--max-faces requires a positive integer" },
  "a size limit in words": {
    args: ["--max-import-bytes=big"],
    status: 2, err: "--max-import-bytes must be a positive integer \\(got 'big'\\)",
  },
  "the old name of the root variable": { env: { SCULTA_MCP_ROOT: "inside" }, status: 2, err: OLD_ROOT },
  "both names of the root variable": { env: { SCULTA_MCP_ROOT: "typo", ALCHEMESH_MCP_ROOT: "inside" } },
  "a trailing separator in the environment": {
    env: { ALCHEMESH_MCP_ROOT: `inside${delimiter}` },
    status: 2, err: "--root '' is not a folder",
  },
};

/**
 * { cwd, args, env, roots, told }: how an MCP server starts, and the folders where it must stay.
 * A relative path counts from the first one, and `told` means that stderr says which one it is.
 * The paths are those of `limitFolders`, and every name in it is made for the test.
 */
const LIMITS = {
  "with no root, the start folder": { cwd: "start", roots: ["start"] },
  "started in /, a folder of its own": { cwd: "/", roots: ["home/alchemesh-workspace"], told: true },
  "started in the home folder, a folder of its own": { cwd: "home", roots: ["home/alchemesh-workspace"], told: true },
  "started above the home folder, a folder of its own": { cwd: ".", roots: ["home/alchemesh-workspace"], told: true },
  "started below the home folder, that folder": { cwd: "home/project", roots: ["home/project"] },
  "--root wins over the start folder": { cwd: "start", args: ["--root", "../other"], roots: ["other"] },
  "ALCHEMESH_MCP_ROOT wins over the start folder": { cwd: "start", env: { ALCHEMESH_MCP_ROOT: "../other" }, roots: ["other"] },
  "--root comes before ALCHEMESH_MCP_ROOT, and both count": {
    cwd: "start", args: ["--root", "../other"], env: { ALCHEMESH_MCP_ROOT: "../third" }, roots: ["other", "third"],
  },
  "the home folder, when --root names it": { cwd: "home", args: ["--root", "."], roots: ["home"] },
};

function summary({ text = "", error, file, leftOut }, partNames) {
  const volumes = {};
  for (const [, name, volume] of text.matchAll(/^- (\S+): .* vol=(\S+)/gm)) volumes[name] = Number(volume);
  return { volumes, error, inFile: partNames.filter((name) => file?.includes(name)), leftOut };
}

function run(command, args, { cwd, input = "", env = {} }) {
  return new Promise((done, fail) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ALCHEMESH|SCULTA)_/.test(k)));
    const child = spawn(command, args, { cwd, env: { ...clean, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.stdin.on("error", () => {}); // a program that refuses its options does not read the input
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
    child.stdin.end(input);
  });
}

/** How many names a note such as `(omitted: a, b)` lists. */
const omitted = (note) => /omitted: ([^)\]]*)/.exec(note)?.[1].split(", ").length ?? 0;
const written = (cwd, out) => (out && existsSync(join(cwd, out)) ? readFileSync(join(cwd, out)) : undefined);

function commandLine(command, ...first) {
  return async ({ code, strict, scene, out }, cwd) => {
    const args = [...first, "eval", "-", "--json", strict ? "--strict" : "--no-strict"];
    if (scene) args.push("--scene");
    if (out) args.push("--out", out);
    const { stdout, stderr } = await run(command, args, { cwd, input: code });
    const json = JSON.parse(stdout);
    return { json, text: json.text, error: json.error, file: written(cwd, out), leftOut: omitted(stderr) };
  };
}

function toolCall(name, args) {
  return JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
}

/** The answer of the MCP tool `eval` in a new server. */
function callEval(command, ...first) {
  return async (args, cwd) => {
    const { stdout } = await run(command, first, { cwd, input: toolCall("eval", args) + "\n" });
    const { content, isError } = JSON.parse(stdout).result;
    const { text } = content[0];
    return { text, error: isError ? text : undefined };
  };
}

function mcp(...program) {
  return async ({ code, strict, scene, out }, cwd) => {
    const answer = await callEval(...program)({ code, strict, scene, ...(out && { out: [out] }) }, cwd);
    return { ...answer, file: written(cwd, out), leftOut: omitted(answer.text) };
  };
}

async function inProcess({ code, strict, scene, out, files }) {
  const session = (await loadAlchemesh()).createSession();
  try {
    for (const [name, content] of Object.entries(files)) session.insertAsset(name, Buffer.from(content));
    const json = session.eval(code, { strict });
    const { text } = json;
    if (!out) return { json, text, leftOut: 0 };
    const format = extname(out).slice(1);
    const file = Buffer.from(scene ? session.exportSceneBytes(format) : session.exportBytes(format));
    return { text, file, leftOut: scene ? 0 : session.syncStatus().omitted_count };
  } catch (e) {
    return { error: e.message };
  } finally {
    session.free();
  }
}

let address;
async function startServer() {
  const port = await new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
  const server = spawn(join(NATIVE, "alchemesh-server"), ["--bind", `127.0.0.1:${port}`], { stdio: "ignore" });
  server.unref(); // the test ends when its last request does
  process.on("exit", () => server.kill());
  for (let i = 0; i < 200; i++) {
    if (await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false)) return `http://127.0.0.1:${port}`;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("alchemesh-server did not start");
}

async function postEval(request) {
  address ??= startServer();
  return fetch(`${await address}/v1/eval`, { method: "POST", body: JSON.stringify(request) });
}

async function http({ code, strict, scene, out, files }) {
  const assets = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v).toString("base64")]));
  const post = (format) => postEval({ code, strict, assets, format, ...(scene && { scene }) });
  const json = await (await post("json")).json();
  const { text, error } = json;
  if (error || !out) return { json, text, error, leftOut: 0 };
  const answer = await post(extname(out).slice(1));
  const body = Buffer.from(await answer.arrayBuffer());
  if (!answer.ok) return { error: JSON.parse(body).error };
  return { text, file: body, leftOut: Number(answer.headers.get("x-alchemesh-omitted-parts")) };
}

let failures = 0;
async function check(name, who, test) {
  const cwd = mkdtempSync(join(tmpdir(), "alchemesh-interfaces-"));
  try {
    await test(cwd);
  } catch (e) {
    failures++;
    console.error(`FAIL ${who}: ${name}\n     ${e.message.replaceAll("\n", "\n     ")}`);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

for (const [name, { request, expect }] of Object.entries(REQUESTS)) {
  const full = { strict: true, scene: false, ...request, files: request.files ?? {} };
  const partNames = [...full.code.matchAll(/^(\w+) = /gm)].map((m) => m[1]);
  await Promise.all(
    Object.entries(INTERFACES).map(([who, ask]) =>
      check(name, who, async (cwd) => {
        for (const [file, content] of Object.entries(full.files)) writeFileSync(join(cwd, file), content);
        const answer = await ask(full, cwd);
        const got = summary(answer, partNames);
        if (expect.refusal) {
          assert.ok(got.error?.includes(expect.refusal), `expected a refusal with "${expect.refusal}", got: ${got.error ?? answer.text}`);
          assert.equal(answer.file, undefined, "a refused request writes no file");
        } else if (expect.warns) {
          const warnings = /^WARN: (.*)$/m.exec(answer.text ?? got.error)?.[1].split(" | line ") ?? [];
          assert.equal(got.error, undefined);
          assert.ok(warnings.length === 1 && warnings[0].includes(expect.warns), `expected a warning with "${expect.warns}", got: ${answer.text}`);
          if (answer.json) assert.equal(answer.json.warnings.length, 1, "the JSON answer has the same warning");
        } else if (expect.json) {
          const missing = expect.json.filter((field) => answer.json && !answer.json[field]?.length);
          assert.deepEqual([got.error, ...missing], [undefined], "fields that the JSON answer does not have");
        } else {
          assert.equal(got.error, undefined);
          assert.match(answer.text, /^OK \[/, "a request that is accepted is no error");
          assert.notEqual(answer.json?.ok, false, "the JSON answer says so too");
          const { paint = [], shows = [], ...rest } = expect;
          for (const [u, v, color] of shows) {
            const seen = pixels(answer.file)(u, v);
            assert.ok(COLORS[color](seen), `expected ${color} at ${u}, ${v} of the picture, got ${seen}`);
          }
          assert.deepEqual(paint.filter((name) => !answer.file.includes(name)), [], "materials that the file does not have");
          assert.deepEqual({ inFile: [], leftOut: 0, ...got, error: undefined }, { inFile: [], leftOut: 0, error: undefined, ...rest });
        }
      })
    )
  );
}

for (const [name, [options, refusal]] of Object.entries(REFUSED_OPTIONS)) {
  await Promise.all(
    Object.entries(JSON_INTERFACES).map(([who, ask]) =>
      check(name, who, async (cwd) => {
        const { text, error } = await ask({ code: "p = box(1, 2, 3)", ...options }, cwd);
        assert.ok(error?.includes(refusal), `expected a refusal with "${refusal}", got: ${error ?? text}`);
      })
    )
  );
}

const FOLDER = {
  "red_blue.png": RED_BLUE,
  "cube.obj": CUBE,
  "part.alchemesh": "p = box(1, 2, 3)\n",
  "sign.alchemesh": SIGN,
  "round.alchemesh": ROUND_BODY,
  "lens.alchemesh": LENS,
  "finish.alchemesh": FINISH,
  "finishes.alchemesh": TWO_FINISHES,
  "cube.alchemesh": 'm = load("cube.obj")\n',
  "shifted.alchemesh": "p = box(2,2,2) | add(box(1,1,1) | rot(0,0,0.0000001), at=(1.499999,1,1.5))\n",
  "missing.alchemesh": 'm = load("nothing.obj")\n',
  "lost.alchemesh": 'include("nothing.alchemesh")\n',
  "inside/main.alchemesh": 'include("lib.alchemesh")\nm = cube(2)\n',
  "inside/lib.alchemesh": "def cube(s) = box(s, s, s)\n",
};

async function runEach(rows, programs) {
  for (const [name, { args = [], env, input, status = 0, out = "", err = "", absent, flat }] of Object.entries(rows)) {
    await Promise.all(
      Object.entries(programs).map(([who, [command, ...first]]) =>
        check(name, who, async (cwd) => {
          mkdirSync(join(cwd, "inside"));
          for (const [file, content] of Object.entries(FOLDER)) writeFileSync(join(cwd, file), content);
          const got = await run(command, [...first, ...args], { cwd, env, input });
          assert.equal(got.status, status, `exit code ${got.status}, expected ${status}: ${got.stderr}`);
          assert.ok(got.stdout.search(out) >= 0, `stdout has no ${out}: ${got.stdout}`);
          assert.ok(got.stderr.search(err) >= 0, `stderr has no ${err}: ${got.stderr}`);
          assert.ok(!absent || !existsSync(join(cwd, absent)), `${absent} was written`);
          if (flat) assert.deepEqual(heights(readFileSync(join(cwd, "a.3mf"))), flat);
        })
      )
    );
  }
}
await runEach(COMMANDS, COMMAND_LINES);
await runEach(CONVERSIONS, CONVERTERS);
const glbJson = file => JSON.parse(file.toString("utf8", 20, 20 + file.readUInt32LE(12)));
// Green on the left and transparent magenta on the right.
const half = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAZUlEQVR4nO3QAQkAAAjAsPcvrTFEGA9wWM1tx/sCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/gMsQ4jh0pheIrEAAAAASUVORK5CYII=", "base64");
await check("a label on a loaded clip keeps the paint in the exported GLB", "npm package", async () => {
  const code = 'units("m")\ncard = box(2,0.1,2) | color(1,1,0) | box_uv(rect=(0,0,1,1), faces=front) | move(animate(0,1,seconds=1),0,0)';
  const clip = await inProcess({ code, files: {}, scene: true, out: "go.glb" });
  const labelled = await inProcess({
    code: 'units("m")\ncard = load("go.glb", clip="motion") | mat("label", texture="half.png")',
    files: { "go.glb": clip.file, "half.png": half }, scene: true, out: "label.glb",
  });
  assert.equal(labelled.error, undefined);
  assert.equal(glbJson(labelled.file).animations.length, 1);
  const back = await inProcess({ code: 'card = load("label.glb")', files: { "label.glb": labelled.file }, out: "back.png" });
  const [r, g, b] = pixels(back.file)(0.35, 0.25);
  assert.ok(r > 100 && g > 100 && b < 60, `expected yellow paint, got ${r},${g},${b}`);
});
for (const [when, steps] of Object.entries({
  "after the image": 'mat("leaf", texture="half.png") | vcolor(color=(1,1,1,0.5))',
  "before the image": 'vcolor(color=(1,1,1,0.5)) | mat("leaf", texture="half.png")',
})) {
  await check(`a leaf keeps its clear pixels with see-through paint ${when}`, "npm package", async () => {
    const code = `leaf = box(2,0.01,2) | box_uv(rect=(0,0,1,1), faces=front) | ${steps}`;
    const { file, error } = await inProcess({ code, files: { "half.png": half }, out: "leaf.glb", strict: false });
    assert.equal(error, undefined);
    assert.ok(file.includes(half), "the file has the image as it was");
  });
}
await check("one opaque PNG on two paints makes one GLB image", "npm package", async () => {
  const opaque = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWNg+M/wHwAEAQH/U7xMcQAAAABJRU5ErkJggg==", "base64");
  const code = [1, 2].map(i => `tile${i} = box(1,0.1,1) | color(${i}/10,0.75,0.1) | box_uv(size=1) | mat("label", texture="x.png") | move(${i}*1.2,0,0)`).join("\n");
  const { file } = await inProcess({ code, files: { "x.png": opaque }, scene: true, out: "tiles.glb" });
  assert.equal(glbJson(file).images.length, 1);
});
await check("a session gives the scene laid flat, without the parts that it is told to leave out", "npm package", async () => {
  const session = (await loadAlchemesh()).createSession();
  session.eval(SIGN);
  const before = session.exportSceneBytes("3mf");
  const laid = session.laidFlat({ without: ["letter"] });
  const { letter, ...rest } = FLAT;
  assert.deepEqual(heights(Buffer.from(laid.exportSceneBytes("3mf"))), rest);
  assert.equal(laid.largerThanBed(), "beam is larger than a common bed (220 x 220 mm)");
  assert.equal(session.largerThanBed(), "beam is larger than a common bed (220 x 220 mm)");
  assert.equal(session.largerThanBed({ without: ["beam"] }), null);
  assert.throws(() => session.laidFlat({ without: ["lid"] }), /lid/);
  laid.free();
  assert.deepEqual(session.exportSceneBytes("3mf"), before, "the scene stays as it is");
  session.free();
});
await check("a session says which parts are flat facets in a STEP file", "npm package", async () => {
  const session = (await loadAlchemesh()).createSession();
  session.eval(ROUND_BODY);
  assert.equal(session.facetedInStep({ scene: true }), FACETED);
  assert.equal(session.facetedInStep({ part: "body" }), FACETED);
  assert.equal(session.facetedInStep(), null, "the last part is a cylinder");
  assert.equal(session.facetedInStep({ scene: true, without: ["body"] }), null);
  session.free();
});
await check("OBJ leaves a shared corner closed when its faces need two colours", "npm package", async () => {
  const { file } = await inProcess({ code: TWO_COLOURS, files: {}, out: "block.obj" });
  const vertices = file.toString().split("\n").filter(line => line.startsWith("v "));
  assert.equal(vertices.length, 8, "each corner has just one index");
  assert.ok(vertices.every(line => line.split(" ").length === 4), "no partial colour");
  const back = await inProcess({ code: 'block = load("block.obj")', files: { "block.obj": file }, strict: true });
  assert.equal(back.error, undefined);
});
await check("a new paint replaces the solid colour of an OBJ", "npm package", async () => {
  const { file } = await inProcess({ code: 'block = box(1,1,1) | color(1,0,0)', files: {}, out: "block.obj" });
  for (const [change, colour] of [["", "red"], [" | color(0,0,1)", "blue"], [' | mat("steel", color=(0,0,1))', "blue"]]) {
    const back = await inProcess({ code: 'block = load("block.obj")' + change, files: { "block.obj": file }, out: "back.png" });
    assert.ok(COLORS[colour](pixels(back.file)(0.25, 0.25)), colour);
  }
});
const tiles = Array.from({ length: 300 }, (_, i) => {
  const x = 2 * (i % 20), z = 2 * Math.floor(i / 20), v = 4 * i + 1;
  const rgb = `${(i % 20) / 19} ${Math.floor(i / 20) / 14} 0.25`;
  return `v ${x} 0 ${z} ${rgb}
v ${x + 1} 0 ${z} ${rgb}
v ${x + 1} 0 ${z + 1} ${rgb}
v ${x} 0 ${z + 1} ${rgb}
f ${v} ${v + 1} ${v + 2} ${v + 3}`;
}).join("\n");
await check("an OBJ with 300 colours makes one GLB material", "npm package", async () => {
  const { file, error } = await inProcess({ code: 'tiles = load("tiles.obj")', files: { "tiles.obj": tiles }, strict: false, out: "tiles.glb" });
  assert.equal(error, undefined);
  const { materials, meshes } = JSON.parse(file.toString("utf8", 20, 20 + file.readUInt32LE(12)));
  assert.equal(materials.length, 1);
  assert.equal(meshes[0].primitives.length, 1);
  assert.ok("COLOR_0" in meshes[0].primitives[0].attributes);
});
await check("a blue wash tints flat and shaded triangles of an OBJ scan evenly", "npm package", async () => {
  // The two left triangles are flat grey. The right edge is one shade lighter.
  const scan = `v 0 0 0 0.5 0.5 0.5
v 1 0 0 0.5 0.5 0.5
v 2 0 0 0.504 0.504 0.504
v 0 0 1 0.5 0.5 0.5
v 1 0 1 0.5 0.5 0.5
v 2 0 1 0.504 0.504 0.504
f 1 2 5
f 1 5 4
f 2 3 6
f 2 6 5`;
  const { file, error } = await inProcess({ code: 'q = load("scan.obj") | color(0.2,0.4,0.9)', files: { "scan.obj": scan }, strict: false, out: "scan.png" });
  assert.equal(error, undefined);
  const sample = pixels(file);
  const left = sample(0.16, 0.22), right = sample(0.34, 0.22);
  assert.ok(left[2] > left[0] + 40 && Math.abs(left[2] - right[2]) < 8, `flat ${left}, shaded ${right}`);
});
// A single trailing value is the homogeneous weight. Two are an incomplete RGB triplet.
await check("OBJ reads a weight without treating it as paint", "npm package", async () => {
  const { text } = await inProcess({ code: 'block = load("cube.obj")', files: { "cube.obj": CUBE.replace(/^v .+/gm, "$& 1") }, strict: true });
  assert.doesNotMatch(text, /vertex colors/);
});
for (const extra of ["0.8 0.2", "a b c", "nan nan nan", "90 90 90", "some lines"]) {
  await check(`bad OBJ colours leave the whole shape intact: ${extra}`, "npm package", async () => {
    const cube = extra === "some lines" ? CUBE.replace("\n", " 1 0 0\n") : CUBE.replace(/^v .+/gm, "$& " + extra);
    const load = content => inProcess({ code: 'block = load("cube.obj")', files: { "cube.obj": content }, strict: true, out: "block.png" });
    const back = await load(cube);
    assert.equal(back.error, undefined);
    assert.match(back.text, /vertex colors/);
    assert.ok(back.file.equals((await load(CUBE)).file));
  });
}
async function paintsAfter(code, name, files = {}) {
  const { file } = await inProcess({ code, files, out: name, strict: false });
  const { file: glb, error } = await inProcess({ code: `back = load("${name}")`, files: { [name]: file }, strict: false, out: "back.glb" });
  assert.equal(error, undefined);
  const { materials } = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
  return materials.map(m => m.pbrMetallicRoughness.baseColorFactor);
}
await check("all 300 flat colours survive a trip from OBJ through 3MF", "npm package", async () => {
  const paints = await paintsAfter('tiles = load("tiles.obj")', "tiles.3mf", { "tiles.obj": tiles });
  assert.equal(new Set(paints.map(p => p.join())).size, 300);
});
for (const format of ["3mf", "usda"]) {
  await check(`a cut-out stays solid in ${format}, whatever the alpha of its corners`, "npm package", async () => {
    const { file } = await inProcess({ code: "leaf = box(1,1,1) | color(1,1,1) | vcolor(color=(1,1,1,0.6))", files: {}, out: "leaf.glb" });
    // The same length, so that the sizes in the file still hold.
    const cutOut = Buffer.from(file.toString("latin1").replaceAll('"BLEND"', '"MASK" '), "latin1");
    for (const [leaf, alpha] of [[cutOut, 1], [file, 0.6]]) {
      const [paint] = await paintsAfter('leaf = load("leaf.glb")', "back." + format, { "leaf.glb": leaf });
      assert.ok(Math.abs(paint[3] - alpha) < 0.003, `${paint} instead of ${alpha}`);
    }
  });
}
await check("paint on one face leaves the others in the normal grey in a 3MF", "npm package", async () => {
  const paints = await paintsAfter("block = box(1,1,1) | vcolor(color=(1,0,0), faces=top)", "block.3mf");
  const isRed = ([r, g, b]) => r > 0.9 && g < 0.1 && b < 0.1;
  const isGrey = ([r, g, b]) => r < 0.9 && Math.max(r, g, b) - Math.min(r, g, b) < 0.2;
  assert.equal(paints.length, 2);
  assert.ok(paints.some(isRed) && paints.some(isGrey), JSON.stringify(paints));
});
for (const format of ["3mf", "usda"]) {
  await check(`uniform corner colour and alpha multiply the material in ${format}`, "npm package", async () => {
    const [paint] = await paintsAfter("block = box(1,1,1) | color(1,1,1,0.5) | vcolor(color=(1,0,0,0.6))", "block." + format);
    assert.deepEqual(paint.slice(0, 3), [1, 0, 0]);
    assert.ok(Math.abs(paint[3] - 0.3) < 0.003, paint);
  });
}
await check("USD uses the red paint on the faces instead of the old glass", "npm package", async () => {
  const code = 'b = box(2,2,2) | mat("glass") | color(0.9,0.1,0.1)';
  const { file } = await inProcess({ code, files: {}, out: "block.usda" });
  const back = await inProcess({ code: 'b = load("block.usda")', files: { "block.usda": file }, out: "back.png" });
  assert.ok(COLORS.red(pixels(back.file)(0.25, 0.25)));
});
for (const format of ["3mf", "usda", "usdz"]) {
  await check(`glass stays translucent after a trip through ${format}`, "npm package", async () => {
    const name = "lens." + format;
    const { file } = await inProcess({ code: LENS, files: {}, out: name, scene: true });
    const back = await inProcess({ code: `model = load("${name}")`, files: { [name]: file }, out: "back.glb" });
    assert.equal(back.error, undefined);
    const glb = back.file;
    const { materials } = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
    assert.ok(materials.some(m => m.alphaMode === "BLEND" && m.pbrMetallicRoughness.baseColorFactor[3] < 0.5), "the lens lets light through");
    assert.ok(materials.some(m => m.pbrMetallicRoughness.baseColorFactor[3] === 1), "the cap stays opaque");
  });
}
await runEach(STARTS, MCP_SERVERS);
await runEach(CALLS, MCP_SERVERS);

for (const [who, [command, ...args]] of Object.entries(MCP_SERVERS)) {
  for (const action of ["undo", "reset"]) {
    await check(`${action} with a tag preserves the scene, undo history and checkpoints`, who, async (cwd) => {
      const input = [
        toolCall("eval", { code: "block = box(1,1,1)" }),
        toolCall("tx", { action, tag: "missing" }),
        toolCall("tx", { action: "checkpoint", tag: "base" }),
        toolCall("eval", { code: "block = box(2,2,2)" }),
        toolCall("tx", { action: "checkpoint", tag: "wide" }),
        toolCall("eval", { code: "block = box(2,2,3)" }),
        toolCall("tx", { action, tag: "typo" }),
        toolCall("tx", { action, tag: "base" }),
        toolCall("inspect", {}),
        toolCall("tx", { action: "undo" }),
        toolCall("tx", { action: "rollback", tag: "base" }),
      ].join("\n");
      const { stdout } = await run(command, args, { cwd, input: input + "\n" });
      const [, empty, , , , , unknown, known, now, previous, saved] = stdout.trim().split("\n").map(line => JSON.parse(line).result);
      for (const reply of [empty, unknown, known]) {
        assert.equal(reply.isError, true, reply.content[0].text);
        assert.match(reply.content[0].text, new RegExp(`${action} takes no tag.*rollback`));
      }
      assert.match(empty.content[0].text, /no checkpoints/);
      assert.match(unknown.content[0].text, /typo.*base.*wide/);
      assert.deepEqual([now, previous, saved].map(reply => summary(reply.content[0], []).volumes.block), [12, 8, 1]);
    });
  }
}

/** The folders of `LIMITS`. The home folder is given through a link, as macOS does with /var. */
function limitFolders(dir) {
  for (const folder of ["start", "start-evil", "other", "third", "home/project", "tmp"]) mkdirSync(join(dir, folder), { recursive: true });
  symlinkSync(join(dir, "home"), join(dir, "home-link"));
  return { HOME: join(dir, "home-link/"), USERPROFILE: join(dir, "home-link"), TMPDIR: join(dir, "tmp"), TEMP: join(dir, "tmp") };
}

/** The error of each call, or undefined, and what the server says on stderr. */
async function errorsOf([command, ...first], { args = [], cwd, env }, calls) {
  const got = await run(command, [...first, ...args], { cwd, env, input: calls.map((call) => toolCall("eval", call) + "\n").join("") });
  assert.equal(got.status, 0, got.stderr);
  const answers = got.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line).result);
  return { stderr: got.stderr, errors: answers.map(({ isError, content }) => (isError ? content[0].text : undefined)) };
}
const save = (path) => ({ code: "p = box(1, 1, 1)", out: [path] });

await Promise.all(
  Object.entries(LIMITS).flatMap(([name, { cwd, args, env, roots, told }]) =>
    Object.entries(MCP_SERVERS).map(([who, program]) =>
      check(name, who, async (tmp) => {
        const dir = realpathSync(tmp);
        const start = { cwd: resolve(dir, cwd), args, env: { ...limitFolders(dir), ...env } };
        await errorsOf(program, start, []); // makes the folder of its own, if it needs one
        const [first, ...others] = roots.map((root) => join(dir, root));
        for (const folder of [dir, join(dir, "home"), first]) {
          writeFileSync(join(folder, "cube.obj"), CUBE);
          writeFileSync(join(folder, "lib.alchemesh"), FOLDER["inside/lib.alchemesh"]);
        }
        symlinkSync(dir, join(first, "link"));
        symlinkSync(join(dir, "not-yet.glb"), join(first, "dangling.glb"));

        const inside = ["a.glb", "sub/b.glb", ...[first, ...others].map((root) => join(root, "c.glb"))];
        const outside = [
          "../d.glb", "link/e.glb", "dangling.glb", `${first}-evil/f.glb`, join(dir, "g.glb"), "/alchemesh-interfaces-h.glb",
          ...["start", "other", "third", "home"].filter((folder) => !roots.includes(folder)).map((folder) => join(dir, folder, "i.glb")),
        ];
        const reads = (folder) => [{ code: `m = load("${folder}cube.obj")` }, { code: `include("${folder}lib.alchemesh")\nm = cube(2)` }];
        const allowed = [...inside.map(save), ...reads(""), ...reads(first + "/")];
        const refused = [...outside.map(save), ...reads("../"), ...reads("link/"), ...reads(dir + "/")];

        const { errors, stderr } = await errorsOf(program, start, [...allowed, ...refused]);
        const limit = `is outside the allowed --root folder(s): ${[first, ...others].join(", ")}`;
        const wrong = [...allowed, ...refused]
          .filter((_, i) => (i < allowed.length ? errors[i] : !errors[i]?.includes(limit)))
          .map(({ code, out }) => out?.[0] ?? code);
        const onDisk = (path) => existsSync(resolve(first, path));
        assert.deepEqual(
          { wrong, missing: inside.filter((path) => !onDisk(path)), escaped: outside.filter(onDisk) },
          { wrong: [], missing: [], escaped: [] },
          `in ${dir}`
        );
        if (told) assert.ok(stderr.includes(`'${first}'`) && stderr.includes("--root <folder>"), `stderr does not say where: ${stderr}`);
        else assert.equal(stderr, "");
      })
    )
  )
);

/** A home folder where nothing can be made, as in many containers. */
for (const [who, program] of Object.entries(MCP_SERVERS)) {
  await check("a private folder in the temporary one, when the home folder has no place", who, async (tmp) => {
    const dir = realpathSync(tmp);
    const env = limitFolders(dir);
    writeFileSync(join(dir, "home/alchemesh-workspace"), "a file of the person");
    const { errors, stderr } = await errorsOf(program, { cwd: "/", env }, [save("a.glb"), save("../b.glb"), save(join(dir, "home/c.glb"))]);
    const [own, ...more] = readdirSync(join(dir, "tmp")).filter((entry) => entry.startsWith("alchemesh-workspace-"));
    assert.ok(own && more.length === 0, `one folder in the temporary one, got: ${[own, ...more]}`);
    assert.deepEqual(errors.map(Boolean), [false, true, true]);
    assert.ok(existsSync(join(dir, "tmp", own, "a.glb")) && stderr.includes(own));
    assert.equal(statSync(join(dir, "tmp", own)).mode & 0o077, 0, "nobody else can open it");
    assert.equal(readFileSync(join(dir, "home/alchemesh-workspace"), "utf8"), "a file of the person");
  });
}

/** What an MCP client reads about the server before it asks for anything. */
const LISTS = ["tools/list", "prompts/list", "resources/list"];
for (const method of LISTS) {
  const answers = await Promise.all(
    Object.values(MCP_SERVERS).map(async ([command, ...args]) => {
      const { stdout } = await run(command, args, { cwd: REPO, input: JSON.stringify({ id: 1, method }) + "\n" });
      return JSON.parse(stdout).result;
    })
  );
  await check(`${method} is the same in both servers`, Object.keys(MCP_SERVERS).join(" and "), () => {
    assert.ok(Object.values(answers[0])[0].length > 0);
    // The npm server alone can go into the open page of a person, with the code from it.
    for (const { name, inputSchema } of answers[0].tools ?? []) if (name === "inspect") delete inputSchema.properties.editor;
    assert.deepEqual(answers[0], answers.at(-1));
  });
}

/** The grammar is a text inside every program. An old `wasm/alchemesh.wasm` gives an old grammar. */
const GRAMMAR = readFileSync(join(REPO, "grammar/alchemesh_pipe.gbnf"), "utf8").trimEnd();
await Promise.all(
  Object.entries(COMMAND_LINES).map(([who, [command, ...first]]) =>
    check("spec --gbnf is grammar/alchemesh_pipe.gbnf", who, async (cwd) => {
      const { stdout } = await run(command, [...first, "spec", "--gbnf"], { cwd });
      assert.ok(stdout.trimEnd() === GRAMMAR, "it gives another grammar. Build it again: npm run build:wasm for npm, cargo build for the others");
    })
  )
);

if (failures > 0) {
  console.error(`${failures} answers differ`);
  process.exit(1);
}
const rows = [REQUESTS, REFUSED_OPTIONS, COMMANDS, CONVERSIONS, STARTS, CALLS, LIMITS, LISTS].map((table) => Object.keys(table).length);
console.log(`OK ${rows.reduce((a, b) => a + b)} rows agree on ${Object.keys(INTERFACES).length} interfaces: ${Object.keys(INTERFACES).join(", ")}`);
