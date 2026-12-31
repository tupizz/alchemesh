/** What the model is told: its examples run in the real engine, and it hears nothing about what the page does not have. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { loadLetters } from "../../../../lib/letters.mjs";
import { systemPrompt } from "../../src/agent/prompt.ts";
import { TOOLS } from "../../src/agent/tools.ts";
import { Session } from "../../src/engine/session.ts";
import { fields } from "../../src/language/change.ts";
import { numbersOf } from "../../src/language/numbers.ts";
import { describe, readRows } from "../../src/language/operations.ts";
import { toShow } from "../../src/studio/materials.ts";

const engine = (await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never;
const letters = new Map<string, Uint8Array>();
for (const name of ["letters:round", "letters:plain"] as const) letters.set(name, await loadLetters(name));
/** The page gets these files when a script names them. */
const open = () => Object.assign(new Session(engine), { letters });
const session = open();
const reference = session.reference();
const prompt = systemPrompt(reference);
const [guide] = prompt.split("# Language reference");
const run = (script: string) => {
  const result = session.run(script);
  assert.ok(result.ok, "message" in result ? `${result.message}\n${script}` : "");
  return result;
};
const example = (pattern: RegExp) => {
  const [found] = pattern.exec(guide) ?? [];
  assert.ok(found, `the text has no ${pattern}`);
  return found;
};

test("the holes of the example are 60 degrees apart", () => {
  const at = example(/at=\[\(r\*cos.*?range\(6\)\]/);
  const { geometries } = run(`units("mm")\nr = 35\ndisc = cyl(50, 10, z0=0) | cut(cyl(4, 30), ${at})`);
  const { positions } = geometries[0];
  const holes = new Set<number>();
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y] = [positions[i], positions[i + 1]];
    if (Math.hypot(x, y) > 45) continue;
    const angle = (Math.atan2(y, x) * 180) / Math.PI;
    const nearest = Math.round(angle / 60) * 60;
    // A hole of 4 mm at 35 mm from the middle is 6.6 degrees to each side.
    assert.ok(Math.abs(angle - nearest) < 7, `a hole at ${angle.toFixed(1)} degrees`);
    holes.add((nearest + 360) % 360);
  }
  assert.deepEqual([...holes].sort((a, b) => a - b), [0, 60, 120, 180, 240, 300]);
});

test("the material and the heights of the examples run as they are written", () => {
  run(`a = box(1, 1, 1) | ${example(/mat\("oak"\)/)}\nb = box(1, 1, 1) | ${example(/mat\("glaze".*?roughness=[\d.]+\)/)}`);
  run(`leg_h = 400\nframe_h = 40\n${example(/seat_z = leg_h \+ frame_h/)}\nseat = box(300, 300, 20, z0=seat_z)`);
});

test("a material for many parts works as the text writes it, and the engine refuses one in a variable", () => {
  const oak = example(/mat\("oak"\)/);
  const shared = example(/def oak\(m\) = .*?mat\("oak"\)/);
  const use = example(/\| oak\(\)/);
  const { geometries } = run(`${shared}\nchair = box(3, 3, 1) | add(box(3, 1, 4)) ${use}\nstool = box(3, 3, 2) ${use}`);
  assert.deepEqual(geometries.map(({ materials }) => toShow(materials).map(({ name }) => name)), [["oak"], ["oak"]]);
  assert.ok(!session.run(`oak = ${oak}\nseat = box(3, 3, 1) | oak`).ok);
});

test("every call that the text cites runs as it is written", async () => {
  const cited = new Set<string>();
  for (const { index } of guide.matchAll(/\b[a-z]\w*\(/g)) {
    let [end, depth] = [guide.indexOf("(", index), 0];
    do depth += { "(": 1, ")": -1 }[guide[end++]] ?? 0;
    while (depth && end < guide.length);
    const call = guide.slice(index, end);
    if (!call.includes("...")) cited.add(call);
  }
  for (const known of ['units("mm")', "align_z0(0)", "range(6)"]) assert.ok(cited.has(known), known);
  const before = "i = 1\nr = 35\nlift = 5\nm = box(1, 1, 1)\ndef oak(m) = m\n";
  const from = async (path: string) => new Uint8Array(await readFile(new URL(`../../../../${path}`, import.meta.url)));
  // The text says that the page has these three.
  const page = open();
  page.give("chair.glb", await from("assets/launch/01_steel_flange.glb"));
  page.give("Inter.ttf", await from("node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf"));
  page.give("sales.csv", new TextEncoder().encode("month,value\nJan,23\n"));
  for (const call of cited) {
    // As a line, as a value, and as a step.
    const places = [`${call}\n${before}`, `${before}x = ${call}`, `${before}a = box(1, 1, 1) | ${call}`];
    assert.ok(places.some((script) => page.run(script).ok), `${call} runs nowhere`);
  }
});

test("words need no file, and look the way the text says", () => {
  const [, call, high, deep] = /(text3d\("[A-Z]+", (\d+), (\d+)\))(?! *\|)/.exec(guide) ?? assert.fail("the text has no words without a file");
  const { size } = run(`units("mm")\na = ${call}`).parts[0].measures!;
  assert.ok(Math.abs(size[1] - +high) < 0.1 && Math.abs(size[2] - +deep) < 0.01, size.join());
  // Another scene each time, because the engine does not send again what it has.
  const shape = (words: string, font = "") => {
    const drawn = open().run(`a = text3d("${words}", 14, 3${font && `, ${font}`})`);
    assert.ok(drawn.ok, font);
    return drawn.geometries[0].positions;
  };
  const same = (one: string, other: string) => assert.deepEqual(shape(one), shape(other), `${one} ${other}`);
  assert.match(guide, /capitals without accents/);
  same("acao", "ACAO");
  same("AÇÃO", "ACAO");

  const fonts = [...new Set(guide.match(/font="\w+"/g))];
  assert.deepEqual(fonts, ['font="round"', 'font="plain"']);
  assert.match(guide, /font="plain"[^.]*small letters and accents/);
  for (const font of fonts) {
    assert.notDeepEqual(shape("acao", font), shape("ACAO", font), font);
    assert.notDeepEqual(shape("AÇÃO", font), shape("ACAO", font), font);
  }
});

test("a number that the script has as the text asks for it is under Numbers, with its comment", () => {
  const line = example(/\b\w+ = [\d.]+ # [\w ]+/);
  const [name, value, about] = line.split(/ = | # /);
  assert.deepEqual(numbersOf(`${line}\nlid = box(${name}, 1, 1)`).map((number) => [number.name, number.value, number.about]), [[name, +value, about]]);
  assert.match(guide, /under Numbers[^.]*no part selected/);
});

test("a number that the script has as the text asks for it is in Properties under its name, and one in a formula is not", async () => {
  const step = example(/\| move\(0, 0, lift\)/);
  const page = async (name: string) => readFile(new URL(`../../../../docs/reference/${name}.md`, import.meta.url), "utf8");
  const operations = describe(readRows(await page("operations"), await page("language-and-formats")), reference);
  const labels = (step: string) => fields(`lift = 0\nlid = box(40, 40, 3) ${step}`, "lid", operations).map(({ label }) => label);
  assert.ok(labels(step).includes("lift"), labels(step).join());
  assert.ok(!labels(step.replace("lift", "3 + lift")).includes("lift"));
});

test("a tilted leg, and three of them in a list, stand on the floor when they end as the text says", () => {
  const end = example(/align_z0\(0\)/);
  const lowest = (legs: string) => Math.min(...run(`units("mm")\nlegs = ${legs}`).geometries[0].positions.filter((_, i) => i % 3 === 2));
  const leg = "cyl(15, 430, z0=0) | rot(0, 12, 0) | move(100, 0, 0)";
  for (const legs of [leg, `[${leg} | rot(0, 0, 120*i) for i in range(3)]`]) {
    // Half the width of the leg, times the sine of 12 degrees.
    assert.ok(Math.abs(lowest(`${legs} | move(0, 0, 0)`) + 3.12) < 0.01, legs);
    assert.ok(Math.abs(lowest(`${legs} | ${end}`)) < 0.001, legs);
  }
});

test("the shapes that the text says stand around z=0 do, and the way to put them on it works for each", () => {
  const [, names, bottom] = /^- (.*) have their middle at z=0.*?(z0=0)/m.exec(guide) ?? assert.fail("the text does not say where a shape starts");
  const calls: Record<string, string> = { box: "box(4, 4, 6", cyl: "cyl(2, 6", cone: "cone(3, 2, 6" };
  assert.deepEqual(names.match(/\w+/g)!.filter((word) => word !== "and"), Object.keys(calls));
  const heights = (script: string) => run(script).geometries[0].positions.filter((_, i) => i % 3 === 2);
  for (const call of Object.values(calls)) {
    const middle = heights(`a = ${call})`);
    assert.deepEqual([Math.min(...middle), Math.max(...middle)], [-3, 3], call);
    assert.equal(Math.min(...heights(`a = ${call}, ${bottom})`)), 0, call);
  }
});

test("the comparisons that the text of the tool cites can be made as they are written", () => {
  const words = TOOLS.check.input.shape.expect.description!;
  const page = new Session(engine);
  assert.ok(page.run('units("mm")\nlid = box(40, 40, 3, z0=10)\nbox = box(40, 40, 9, z0=0)\nspots = [(0, 0, 1), (0, 0, 2)]').ok);
  const cited = /names of the script: (.*)\. Leave/.exec(words)![1].split(/, (?=\w+\()/);
  assert.deepEqual(page.check(undefined, cited).split("\n").map((line) => line.split(": ").at(-1)), ["yes", "yes", "yes"], cited.join(" | "));
});

test("the words that stop a plain object from being decorated come before the ones that ask for detail", () => {
  const [guard, detail] = [guide.indexOf("add nothing"), guide.indexOf("toy")];
  assert.ok(guard > 0 && detail > guard, `${guard} ${detail}`);
});

test("nothing is said about files and programs that the page does not have", () => {
  assert.doesNotMatch(prompt, /\bMCP\b|`load|include\(|"file\.|alchemesh-server|scene: true|--scene/);
  for (const script of ['a = load("chair.glb")', 'a = heightfield("land.asc")']) assert.ok(!session.run(script).ok, script);
  // Another program needs an option to show more than the last part. This page shows all of them.
  assert.deepEqual(run("a = box(1, 1, 1)\nb = box(1, 1, 1, at=(3, 0, 0))").parts.map(({ name }) => name), ["a", "b"]);
});

test("the model knows what a dropped file is in the script, and only the ways to use it that this page has", () => {
  assert.match(guide, /load\("[^"]+"\)/);
  assert.match(guide, /dropped/);
  assert.match(guide, /load_csv\("[^"]+"/);
  assert.doesNotMatch(prompt, /load_json|load_scene|include\(/);
});

test("each limit that is only said once is one of the engine", () => {
  const [, copies, places] = /, (\d+) at\/batch, \d+ macro depth, (\d+) array/.exec(prompt) ?? assert.fail("a limit is missing");
  const row = (count: number) => `a = box(1, 1, 1) | array(${count}, (2, 0, 0))`;
  const holes = (count: number) => `a = box(2000, 4, 1) | cut(box(1, 1, 2), at=[(3 * i - 900, 0, 0) for i in range(${count})])`;
  assert.deepEqual([row(+places), row(+places + 1), holes(+copies), holes(+copies + 1)].map((script) => session.run(script).ok), [true, false, true, false]);
});

test("what is left out of the reference leaves whole lines behind", () => {
  const open = (line: string) => [...line.replace(/"[^"]*"/g, "")].reduce((depth, letter) => depth + ({ "(": 1, ")": -1 }[letter] ?? 0), 0);
  const before = new Set(reference.split("\n").filter((line) => open(line)));
  const [, rest] = prompt.split("# Language reference");
  assert.deepEqual(rest.split("\n").filter((line) => open(line) && !before.has(line)), []);
  assert.doesNotMatch(rest, /Arc<|O\(1\)|WT=ok/);
});

test("every other operation of the reference stays, with the help for parts that people print", () => {
  const operations = new Set([...reference.matchAll(/[`|] ?(\w+)\(|^def (\w+)\(/gm)].map(([, name, macro]) => name ?? macro));
  assert.ok(operations.size > 100, String(operations.size));
  // The first line of the language names the common functions, without their brackets.
  const [math] = /^name = expr.*$/m.exec(prompt) ?? assert.fail("the first line is missing");
  const lost = [...operations].filter((name) => !new RegExp(`\\b${name}\\(`).test(prompt) && !new RegExp(`\\b${name}\\b`).test(math));
  // A decal only means something to the program that opens the file.
  assert.deepEqual(lost.sort(), ["decal_anchor", "include", "load_json", "load_scene", "load_solid"]);
  for (const macro of ["cbore_hole", "heatset_boss", "snap_hook", "gusset", "pip_hinge_leaf", "living_hinge_cuts", "d_shaft", "oring_groove"]) assert.match(prompt, new RegExp(`^def ${macro}\\(`, "m"));
});
