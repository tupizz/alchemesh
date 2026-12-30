#!/usr/bin/env node
/**
 * A file that moves goes through a script and comes out, and three.js plays both.
 *
 * Where each point has to be comes from the original in three.js and from a calculation here of what the script
 * asks for. Nothing comes from our own answer.
 *
 * What could fail, and where it is tested:
 * - a clip, a skeleton, a weight or a shape does not come out, or is another one: `follows`, for every clip
 * - two skins, an uneven scale in the skeleton, a jump, a spline, a node without a skin: the file `kinds`
 * - something that has no size when its clip starts: the file `grows`
 * - metres and millimetres, Y up and Z up, a turn after an uneven scale, a mirror: the list PLACES
 * - the first animation is another one than the page plays, or lasts another time: `plays_first`
 * - the same character twice has its bytes twice: `twice`
 * - a colour of the script stays out of the file, or takes the colours that nobody changed: `colours`
 * - a clip that is not there, that has no name, or the name of another one: `names`
 * - something that cannot be kept goes away without a word: `says`
 * - a file that does not move comes out in another way than before: `stays`
 *
 * node tests/recorded_clips.mjs target/ci      (needs `npm ci`, for three.js)
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AnimationMixer, Matrix4, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { grows, kinds, KINDS, poses } from "../apps/playground/tests/clip_files.mjs";

const [ENGINE, EDIT, MCP] = ["alchemesh", "alchemesh-edit", "alchemesh-mcp"].map((name) => resolve(process.argv[2] ?? "target/debug", name));
/** A tenth of a millimetre, for somebody of 1.7 m. */
const NEAR = 1e-4;

const folder = mkdtempSync(join(tmpdir(), "alchemesh-clips-"));
const at = (name) => join(folder, name);

/** Runs a script and gives the file. Strict, because nothing is lost. */
function run(script, out = "out.glb", ...more) {
  // Only what never ends takes this long.
  const { status, stdout, stderr } = spawnSync(ENGINE, ["eval", "--scene", "--out", at(out), ...more, "-"], { cwd: folder, input: script, encoding: "utf8", timeout: 60_000 });
  return { ok: status === 0, said: stdout + stderr, file: status === 0 ? readFileSync(at(out)) : null };
}
function made(script, ...more) {
  const { ok, said, file } = run(script, ...more);
  assert(ok, `${script}\n${said}`);
  return { said, file, json: jsonOf(file) };
}
const jsonOf = (file) => JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)));

/** A file in three.js. `points` gives every point of the meshes under a node, in the order of the file. */
async function open(file) {
  const { scene, animations } = await new GLTFLoader().parseAsync(new Uint8Array(file).buffer, "");
  let mixer = null;
  return {
    scene, animations,
    play(index) {
      mixer?.stopAllAction();
      mixer = new AnimationMixer(scene);
      if (index !== null) mixer.clipAction(animations[index]).play();
    },
    points(second, under = scene) {
      mixer.setTime(second);
      scene.updateMatrixWorld(true);
      const all = [];
      under.traverse((mesh) => {
        if (!mesh.isMesh) return;
        for (let i = 0; i < mesh.geometry.attributes.position.count; i++) all.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
      });
      return all;
    },
  };
}

const turned = (axis, degrees) => new Matrix4()[`makeRotation${axis}`]((degrees * Math.PI) / 180);
/** What the steps do to a point of the script, the first one first. */
const steps = (...all) => all.reduce((whole, step) => step.clone().multiply(whole), new Matrix4());
const [scaled, moved] = [(...by) => new Matrix4().makeScale(...by), (...by) => new Matrix4().makeTranslation(...by)];
/** From the axes of a file to the ones of a script. */
const UP = new Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);

/** What a script does to a character, and the same as a matrix in metres. */
const PLACES = {
  "nothing": ["m", "", steps()],
  "a move, a turn and a size": ["m", " | scale(1.3) | rotate(10, 20, 30) | move(0.3, -0.4, 0.5)", steps(scaled(1.3, 1.3, 1.3), turned("X", 10), turned("Y", 20), turned("Z", 30), moved(0.3, -0.4, 0.5))],
  "millimetres": ["mm", " | rotate(0, 0, 90) | move(1000, 0, 250)", steps(turned("Z", 90), moved(1, 0, 0.25))],
  "a turn after an uneven scale": ["m", " | scale(1, 1.4, 0.8) | rotate(35, 0, 20)", steps(scaled(1, 1.4, 0.8), turned("X", 35), turned("Z", 20))],
};

/** Every clip of the file that comes out has every point where the original has it, after what the script asked for. */
async function follows(name, clips, places = Object.keys(PLACES)) {
  const source = await open(readFileSync(at(`${name}.glb`)));
  // three.js gives a clip without a name one of its own.
  const own = jsonOf(readFileSync(at(`${name}.glb`))).animations;
  for (const place of places) {
    const [unit, does, matrix] = PLACES[place];
    for (const [first, clip] of clips.entries()) {
      // One clip is enough for the way that the others go to the file.
      if (first > 0 && place !== "nothing") break;
      const { file, json } = made(`units("${unit}")\nhero = load("${name}.glb", clip="${clip}")${does}\n`);
      const result = await open(file);
      const whole = UP.clone().invert().multiply(matrix).multiply(UP);
      // The one that plays comes first, and the others keep their order.
      const order = [first, ...clips.keys()].filter((one, i, all) => all.indexOf(one) === i);
      assert.deepEqual(json.animations.map(({ name }) => name), order.map((one) => own[one].name), `the clips of ${name}`);
      let [worst, way] = [0, 0];
      for (const [index, original] of order.entries()) {
        const { duration } = source.animations[original];
        source.play(original);
        result.play(index);
        assert(Math.abs(result.animations[index].duration - duration) < 1e-6, "a clip takes another time");
        const rest = source.points(0).map((p) => p.clone().applyMatrix4(whole));
        for (const part of [0, 0.21, 0.5, 0.77, 0.999]) {
          const [is, was] = [result, source].map((one) => one.points(part * duration));
          assert.equal(is.length, was.length, "it has another number of points");
          was.forEach((p, i) => {
            p.applyMatrix4(whole);
            worst = Math.max(worst, p.distanceTo(is[i]));
            way = Math.max(way, p.distanceTo(rest[i]));
          });
        }
      }
      if (first === 0) console.log(`${name}, ${place}: ${order.length} clips at five moments, points go up to ${(1000 * way).toFixed(0)} mm and are off by at most ${(1000 * worst).toFixed(5)} mm`);
      assert(way > 0.05, `${name} has to move, or this measures nothing`);
      assert(worst < NEAR, `${name}, ${place}, ${clip}: a point is ${1000 * worst} mm from where it should be`);
    }
  }
}

/** The first animation of the file is all that the page plays. */
async function plays_first() {
  const source = await open(readFileSync(at("kinds.glb")));
  // A post moves for 4 s, and the clip takes 1.5 s: it starts again.
  const { file, json } = made('units("m")\nt = animate(0, 1, seconds=4)\npost = box(0.1, 0.1, 1) | move(2 + t, 0, 0)\nhero = load("kinds.glb", clip="Jumps")\n');
  const all = await open(file);
  assert.deepEqual(json.animations.map(({ name }) => name), ["motion", "Jumps", "Bends", undefined, "Walk", "Walk"]);
  assert(Math.abs(all.animations[0].duration - 4) < 1e-5, `the first animation takes ${all.animations[0].duration} s`);
  source.play(0);
  all.play(0);
  let worst = 0;
  // Not on a jump: two players can take the one before it or the one after.
  for (const second of [0, 0.3, 1.1, 1.45, 1.6, 2.2, 2.95, 3.3, 3.95]) {
    const [is, was] = [all.points(second, all.scene.getObjectByName("hero")), source.points(second % 1.5)];
    was.forEach((p, i) => (worst = Math.max(worst, p.distanceTo(is[i]))));
    const post = all.points(second, all.scene.getObjectByName("post"));
    assert(Math.abs(post.reduce((sum, p) => sum + p.x, 0) / post.length - (2 + second / 4)) < 1e-4, "the post is somewhere else");
  }
  console.log(`beside a post that moves for 4 s, a clip of 1.5 s starts again, off by at most ${(1000 * worst).toFixed(4)} mm`);
  assert(worst < NEAR, `the clip in the first animation is off by ${1000 * worst} mm`);
}

/** Two of the same are one set of bytes, and each has its own place and clip. */
async function twice() {
  const alone = made('units("m")\nhero = load("kinds.glb", clip="Jumps")\n').file.length;
  const source = await open(readFileSync(at("kinds.glb")));
  const scripts = {
    copies: 'units("m")\n_hero = load("kinds.glb", clip="Jumps")\nhero = inst(_hero, at=[(0, 0, 0), (2, 0, 0)])\n',
    lines: 'units("m")\nhero_0 = load("kinds.glb", clip="Jumps")\nhero_1 = load("kinds.glb", clip="Bends") | move(2, 0, 0)\n',
  };
  for (const [name, script] of Object.entries(scripts)) {
    const { file, json } = made(script);
    assert.equal(json.meshes.length, 4, "the meshes are there twice");
    const binary = file.readUInt32LE(20 + file.readUInt32LE(12));
    assert(file.length < 1.7 * alone, `two in ${name} take ${file.length} bytes, and one takes ${alone}`);
    const all = await open(file);
    let worst = 0;
    for (const [index, clip, seconds] of [[0, 0, 1.5], [1, name === "lines" ? 1 : 0, name === "lines" ? 2 : 1.5]]) {
      source.play(clip);
      all.play(0);
      const is = all.points(0.6, all.scene.getObjectByName(`hero_${index}`)), was = source.points(0.6 % seconds);
      was.forEach((p, i) => (worst = Math.max(worst, p.add(new Vector3(2 * index, 0, 0)).distanceTo(is[i]))));
    }
    console.log(`two in ${name}: ${file.length} bytes with ${binary} of numbers, and one alone has ${alone}. Off by at most ${(1000 * worst).toFixed(4)} mm`);
    assert(worst < NEAR, `two in ${name} are off by ${1000 * worst} mm`);
  }
}

/** A colour of the script is in the file, and one that nobody changed is as it was. */
function colours() {
  const original = jsonOf(readFileSync(at("kinds.glb"))).materials;
  const used = ({ meshes, materials }) => meshes.map(({ primitives: [{ material }] }) => materials[material]);
  assert.deepEqual(used(made('hero = load("kinds.glb", clip="Jumps")\n').json), [0, 1, 0, 1].map((at) => original[at]));
  for (const { pbrMetallicRoughness } of used(made('hero = load("kinds.glb", clip="Jumps") | color(1, 0, 0)\n').json)) assert.deepEqual(pbrMetallicRoughness.baseColorFactor, [1, 0, 0, 1]);
}

/** What the script calls the clips. */
function names() {
  const wrong = run('hero = load("kinds.glb", clip="Run")\n');
  assert(!wrong.ok);
  for (const name of ['"Jumps"', '"Bends"', '"clip 2"', '"Walk"', '"Walk (2)"']) assert(wrong.said.includes(name), `the error does not say ${name}: ${wrong.said}`);
  assert.equal(made('hero = load("kinds.glb", clip="Walk (2)")\n').json.animations[0].channels[0].target.path, "rotation");
  assert(!run('hero = load("still.glb", clip="Run")\n').ok, "a file without clips has none to play");
  assert.match(run('hero = load("still.glb", clip="Run")\n').said, /no clips/);
  assert.match(run('hero = load("part.stl", clip="Run")\n').said, /\.glb/);
  // Without a clip it stands still, and the answer says what to write.
  assert.match(run('hero = load("kinds.glb")\n', "plain.glb", "--no-strict").said, /clip="Jumps"/);
}

/** What goes away has one sentence that names it. */
function says() {
  const { said, json } = made('hero = load("kinds.glb", clip="Jumps")\n');
  assert(!/not kept|invalid solid|overlapping/.test(said), said);
  assert.equal(json.skins.length, 2);
  const cut = made('hero = load("kinds.glb", clip="Jumps") | cut(box(1, 1, 1))\n', "cut.glb", "--no-strict");
  assert.match(cut.said, /'hero' has another shape than the file that moves, so it stands still, without the skeleton and the clips/);
  // Also when a step makes a new mesh, and when the file goes into another part. What it only cuts has no movement to lose.
  for (const line of ['hero = load("kinds.glb", clip="Jumps") | subsurf(1)', '_h = load("kinds.glb", clip="Jumps")\nhero = box(1, 1, 1) | add(_h)', '_h = load("kinds.glb", clip="Jumps")\nhero = union([box(1, 1, 1), _h])']) assert.match(made(`${line}\n`, "still.glb", "--no-strict").said, /'hero' has another shape than the file that moves/, line);
  assert.doesNotMatch(made('_h = load("kinds.glb", clip="Jumps")\nhole = box(1, 1, 1) | cut(_h)\n', "still.glb", "--no-strict").said, /file that moves/);
  assert.equal(cut.json.skins, undefined);
  // In strict mode it is refused, and the reason is not the cutter.
  for (const step of ["cut(box(1, 1, 1))", "add(box(1, 1, 1))", "subsurf(1)"]) assert.match(run(`hero = load("kinds.glb", clip="Jumps") | ${step}\n`).said, /ERR.*'hero'.*gives a file that moves another shape, which has no skeleton and no clips/s, step);
  // The file has one colour for each piece, and its own place for an image.
  for (const paint of ['mat("red", color=(1, 0, 0), faces="top")', "vcolor(color=(1, 0, 0))", "box_uv(size=0.2)"]) assert.match(run(`hero = load("kinds.glb", clip="Jumps") | ${paint}\n`).said, /'hero' has colors or a place for an image that its file does not have/, paint);
  assert.doesNotMatch(run('hero = load("kinds.glb", clip="Jumps") | color(1, 0, 0)\n').said, /WARN/);
  // The answer says it before there is a file, so it is also there when the file has no place for a movement.
  assert.match(run('hero = load("kinds.glb", clip="Jumps")\n', "still.stl").said, /hero plays "Jumps", which only a \.glb or a \.gltf keeps/);
}

/** What stands beside it, or is done to it, neither stops the program nor moves it. */
async function beside() {
  // A pose takes no time, and the scene goes on for 2 s.
  const { file, json } = made('units("m")\nt = animate(0, 1, seconds=2)\npost = box(0.1, 0.1, 1) | move(2 + t, 0, 0)\nhero = load("poses.glb", clip="Pose 0")\n');
  assert.equal(json.animations.length, 61);
  const all = await open(file);
  all.play(0);
  for (const second of [0, 1.3, 1.99]) assert(Math.abs(Math.min(...all.points(second, all.scene.getObjectByName("hero")).map((p) => p.y)) - 0.5) < 1e-6, "the pose is somewhere else");
  // A part that has nothing left has no node in the file.
  const empty = made('gone = box(1, 1, 1) | cut(box(2, 2, 2))\nhero = load("kinds.glb", clip="Jumps")\nzero = box(1, 1, 1)\n', "empty.glb", "--no-strict").json;
  assert(empty.nodes.find(({ name }) => name === "hero").children.length > 0, "the skeleton hangs from another part");
  // The points stay, and there are fewer faces.
  for (const step of ["repair()", "decimate(0.9)"]) assert.match(run(`hero = load("kinds.glb", clip="Jumps") | ${step}\n`, "less.glb", "--no-strict").said, /^OK/, step);
  // Nobody reads sixty names in every answer.
  const { said } = run('hero = load("poses.glb")\n');
  assert.match(said, /It also has "Pose 1".*and \d+ more/);
  assert(!said.includes("Pose 20"), said);
  assert.match(run('hero = load("poses.glb", clip="Run")\n').said, /"Pose 0".*"Pose 39", and 20 more/);
}

/** What the server for assistants says, without `strict: false`. */
function server() {
  const ask = (id, method, params) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
  const answer = execFileSync(MCP, ["--root", folder], { encoding: "utf8", input: `${ask(1, "initialize", {})}\n${ask(2, "tools/call", { name: "eval", arguments: { code: 'hero = load("kinds.glb", clip="Bends")', strict: true, out: ["mcp.glb"] } })}\n` });
  const { result } = answer.trim().split("\n").map((line) => JSON.parse(line)).find(({ id }) => id === 2);
  assert(!result.isError, result.content[0].text);
  assert.equal(jsonOf(readFileSync(at("mcp.glb"))).skins.length, 2, "the file of the server has no skeleton");
}

/** A file that does not move comes out as it did before there were clips. The version of the program is not in this. */
function stays() {
  const { file, json } = made('units("m")\npart = load("still.glb") | move(1, 2, 3)\npost = box(1, 1, 1)\n');
  const { asset, ...rest } = json;
  assert(asset);
  assert.equal(createHash("sha256").update(JSON.stringify(rest)).update(file.subarray(20 + file.readUInt32LE(12))).digest("hex"), STILL);
}
const STILL = "b794cf7f27e9ca2893d89948ecd36935197d160733c96a037d1b7bdfd8d967bb";

/** Makes a character with the commands of its README. */
function example(name) {
  const own = (file) => fileURLToPath(new URL(`../examples/characters/${name}/${name}${file}`, import.meta.url));
  const quiet = { stdio: ["ignore", "ignore", "inherit"] };
  execFileSync(ENGINE, ["eval", "--scene", "--out", at(`${name}-still.glb`), own(".alchemesh")], quiet);
  execFileSync(EDIT, ["--input", at(`${name}-still.glb`), "--rig", own(".rig.json"), "--output", at(`${name}-moves.glb`)], quiet);
  execFileSync(EDIT, ["--input", at(`${name}-moves.glb`), "--motion", own(".motion.json"), "--output", at(`${name}.glb`)], quiet);
}

const CHARACTERS = { fig: ["Over the step", "Play bow", "Shake"], moss: ["Lift the pears", "Catch a breath"], tuck: ["Jump to the far pad", "Croak", "Wave from the pad"] };

const TESTS = {
  stays, names, says, beside, server, colours, plays_first, twice,
  kinds: () => follows("kinds", KINDS.clips.map((name, i) => (name === undefined ? `clip ${i}` : i === 4 ? "Walk (2)" : name))),
  grows: () => follows("grows", ["Grow"]),
  ...Object.fromEntries(Object.entries(CHARACTERS).map(([name, clips]) => [name, () => (example(name), follows(name, clips))])),
};

try {
  writeFileSync(at("kinds.glb"), kinds());
  writeFileSync(at("grows.glb"), grows());
  writeFileSync(at("poses.glb"), poses());
  writeFileSync(at("still.glb"), execFileSync(ENGINE, ["eval", "--out", at("still.glb"), "-"], { input: 'part = box(1, 1, 1) | cut(cyl(0.2, 2)) | mat("clay", color=(0.7, 0.4, 0.3))\n' }) && readFileSync(at("still.glb")));
  execFileSync(ENGINE, ["eval", "--out", at("part.stl"), "-"], { input: "part = box(1, 1, 1)\n" });
  const asked = process.argv.slice(3);
  const failed = [];
  for (const [name, test] of Object.entries(TESTS)) {
    if (asked.length && !asked.includes(name)) continue;
    try {
      await test();
      console.log(`ok ${name}`);
    } catch (error) {
      failed.push(name);
      console.log(`FAILED ${name}: ${error.message.slice(0, 900)}`);
    }
  }
  if (failed.length) process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true });
}
