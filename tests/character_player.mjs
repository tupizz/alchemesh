#!/usr/bin/env node
/**
 * Plays the characters of `alchemesh-edit` in three.js, and measures them there.
 *
 * The checks inside the program read a file with the code that wrote it. These have another reader and
 * another player. Two examples are the ones of the README of `alchemesh-edit`: a puppet that a script and
 * a rig make, and a hand on a handle that an edit moves. The others are the characters of `examples/characters`.
 *
 * node tests/character_player.mjs target/ci      (needs `npm ci`, for three.js)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AnimationMixer, Raycaster, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const [PROGRAM, ENGINE] = ["alchemesh-edit", "alchemesh"].map((name) => resolve(process.argv[2] ?? "target/debug", name));
const README = readFileSync(new URL("../crates/alchemesh-edit/README.md", import.meta.url), "utf8");
const EXAMPLE = README.match(/```json\n(\{\s*"motion"[^]*?)```/)[1];
const RIG = README.match(/```json\n(\{\s*"bends"[^]*?)```/)[1];
const PUPPET = README.match(/```text\n(units[^]*?)```/)[1];

/** How low the hands and feet of Tuck are in the script, and how low the pad under them is. */
const PAD_BOTTOM = [0, -0.0075];

const CLIP = "Open the gate";
/** The first point of each mesh is the one to measure: the palm, and the middle of the handle. */
const [PALM, HANDLE] = ["Arm", "handle"];

/** An arm of three bones and a gate that turns by 40 degrees, with the handle 1.1 m above the ground. */
function character() {
  const chunks = [], bufferViews = [], accessors = [];
  let length = 0;
  const put = (values, type, width, Kind = Float32Array) => {
    const bytes = Buffer.from(new Kind(values).buffer);
    const padded = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    const rows = Array.from({ length: values.length / width }, (_, i) => values.slice(i * width, (i + 1) * width));
    const ends = [Math.min, Math.max].map((pick) => rows[0].map((_, k) => Math.fround(pick(...rows.map((row) => row[k])))));
    accessors.push({ bufferView: bufferViews.length - 1, componentType: Kind === Float32Array ? 5126 : 5121, count: rows.length, type, min: ends[0], max: ends[1] });
    chunks.push(padded);
    length += padded.length;
    return accessors.length - 1;
  };
  const turn = (degrees, axis) => {
    const half = (degrees * Math.PI) / 360;
    return [...[0, 1, 2].map((k) => (k === axis ? Math.sin(half) : 0)), Math.cos(half)];
  };
  const back = (x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -1.4, 0, 1];
  // The palm is 8 cm in front of the wrist. The other two points are at the shoulder and at the elbow.
  const arm = put([0.66, 1.4, 0, 0, 1.4, 0.03, 0.3, 1.4, 0.03], "VEC3", 3);
  const joints = put([2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0], "VEC4", 4, Uint8Array);
  const weights = put([1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0], "VEC4", 4);
  const inverse = put([back(0), back(0.3), back(0.58)].flat(), "MAT4", 16);
  const grip = put([0, 0, 0, 0.05, 0, 0, 0, 0.02, 0], "VEC3", 3);
  const times = put([0, 1, 2, 3], "SCALAR", 1);
  const gate = put([0, 0, -40, -40].flatMap((degrees) => turn(degrees, 1)), "VEC4", 4);
  const sway = put([-60, -55, -60, -50].flatMap((degrees) => turn(degrees, 2)), "VEC4", 4);
  const sampler = (output) => ({ input: times, output, interpolation: "LINEAR" });
  const gltf = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 3, 5] }],
    nodes: [
      { name: "upper_arm", translation: [0, 1.4, 0], children: [1] },
      { name: "forearm", translation: [0.3, 0, 0], children: [2] },
      { name: "hand", translation: [0.28, 0, 0] },
      { name: "gate", translation: [0.75, 0, 0.25], children: [4] },
      { name: HANDLE, translation: [-0.3, 1.1, 0.03], mesh: 1 },
      { name: PALM, mesh: 0, skin: 0 },
    ],
    skins: [{ joints: [0, 1, 2], inverseBindMatrices: inverse }],
    meshes: [
      { primitives: [{ attributes: { POSITION: arm, JOINTS_0: joints, WEIGHTS_0: weights } }] },
      { primitives: [{ attributes: { POSITION: grip } }] },
    ],
    animations: [{
      name: CLIP,
      samplers: [sampler(gate), sampler(sway)],
      channels: [{ sampler: 0, target: { node: 3, path: "rotation" } }, { sampler: 1, target: { node: 0, path: "rotation" } }],
    }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  };
  const text = Buffer.from(JSON.stringify(gltf));
  const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, " ")]);
  const words = (...all) => Buffer.from(new Uint32Array(all).buffer);
  return Buffer.concat([Buffer.from("glTF"), words(2, 28 + json.length + length, json.length), Buffer.from("JSON"), json, words(length), Buffer.from("BIN\0"), ...chunks]);
}

/** Opens a file in three.js, and gives the points of a mesh at any time of a clip. Without a clip it stays at rest. */
async function player(file, name) {
  const { scene, animations } = await new GLTFLoader().parseAsync(new Uint8Array(file).buffer, "");
  const mixer = new AnimationMixer(scene);
  // It loops, because an action that is over stays at its end when the time goes back.
  if (name) mixer.clipAction(animations.find((clip) => clip.name === name)).play();
  return (time, node, count) => {
    mixer.setTime(time);
    scene.updateMatrixWorld(true);
    const mesh = scene.getObjectByName(node);
    const all = Array.from({ length: count ?? mesh.geometry.attributes.position.count }, (_, i) => i);
    return all.map((i) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld));
  };
}

/** A script and a rig make a puppet that waves, and every point of it goes where a calculation from the still scene says. */
async function puppet(folder) {
  const [script, scene, rig, output] = ["puppet.alchemesh", "puppet.glb", "puppet.json", "puppet-moves.glb"].map((name) => join(folder, name));
  writeFileSync(script, PUPPET);
  writeFileSync(rig, RIG);
  execFileSync(ENGINE, ["eval", "--scene", "--out", scene, script], { stdio: ["ignore", "ignore", "inherit"] });
  execFileSync(PROGRAM, ["--input", scene, "--rig", rig, "--output", output], { stdio: ["ignore", "ignore", "inherit"] });
  const [still, moving] = [await player(readFileSync(scene)), await player(readFileSync(output), "Wave")];

  // These numbers are written again from the example, and nothing here comes from the file that is measured.
  const elbow = new Vector3(0.3, 1, 0), middle = new Vector3(0.62, 1, 0);
  const ease = (t) => t * t * (3 - 2 * t);
  const between = (keys, time) => {
    const next = keys.findIndex(([at]) => at > time);
    if (next <= 0) return keys.at(next).at(1);
    const [[from, a], [to, b]] = [keys[next - 1], keys[next]];
    // Each key of the example is where the direction changes, so the speed there is zero.
    return a.map((v, k) => v + (b[k] - v) * ease((time - from) / (to - from)));
  };
  const turn = (p, time) => {
    const [y, z] = between([[0, [0, 0]], [0.6, [0, 80]], [1, [20, 50]], [1.4, [0, 80]], [2, [0, 0]]], time).map((degrees) => (degrees * Math.PI) / 180);
    return p.clone().sub(elbow).applyAxisAngle(new Vector3(0, 1, 0), y).applyAxisAngle(new Vector3(0, 0, 1), z).add(elbow);
  };
  const squeeze = (p, time) => {
    const scale = between([[0.6, [1, 1, 1]], [1, [1.2, 0.9, 1]], [1.4, [1, 1, 1]]], time);
    return p.clone().sub(middle).multiply(new Vector3(...scale)).add(middle);
  };
  const goal = {
    sleeve: (p, time) => p.clone().lerp(turn(p, time), ease(Math.min(1, Math.max(0, (p.x - 0.22) / 0.16)))),
    hand: (p, time) => turn(squeeze(p, time), time),
    body: (p) => p,
  };
  const times = Array.from({ length: 101 }, (_, i) => i / 50);
  for (const [node, to] of Object.entries(goal)) {
    const rest = still(0, node);
    const far = (time) => { const now = moving(time, node); return 1000 * Math.max(...rest.map((p, i) => to(p, time).distanceTo(now[i]))); };
    const [at_keys, worst] = [[0, 0.6, 1, 1.4, 2], times].map((all) => Math.max(...all.map(far)));
    const way = 1000 * Math.max(...rest.map((p) => p.distanceTo(to(p, 0.6))));
    console.log(`${node} of the puppet in three.js, ${rest.length} points: goes up to ${way.toFixed(0)} mm, off by ${at_keys.toFixed(4)} mm at the keys and ${worst.toFixed(3)} mm in ${times.length} moments`);
    assert(node === "body" || way > 100, `the ${node} has to move, or this measures nothing`);
    assert(at_keys < 0.01 && worst < 0.5, `the ${node} is off by ${worst} mm`);
  }
}

const own = (name, file) => fileURLToPath(new URL(`../examples/characters/${name}/${name}${file}`, import.meta.url));

/** Makes a character with the three commands of its README. */
function example(folder, name) {
  const [scene, moves, holds] = ["", "-moves", "-holds"].map((step) => join(folder, `${name}${step}.glb`));
  const quiet = { stdio: ["ignore", "ignore", "inherit"] };
  execFileSync(ENGINE, ["eval", "--scene", "--out", scene, own(name, ".alchemesh")], quiet);
  execFileSync(PROGRAM, ["--input", scene, "--rig", own(name, ".rig.json"), "--output", moves], quiet);
  execFileSync(PROGRAM, ["--input", moves, "--motion", own(name, ".motion.json"), "--output", holds], quiet);
  return holds;
}

/** Whoever looks at Tuck sees the pupil in an open eye and only clay in a closed one, and its feet are on the pad. */
async function tuck(folder) {
  const holds = example(folder, "tuck");
  const { scene: frog, animations } = await new GLTFLoader().parseAsync(new Uint8Array(readFileSync(holds)).buffer, "");

  // Open, and closed. The times are when a blink of the clip is at its end.
  const looks = { "Jump to the far pad": [[1, 3.5], [0.33, 1.68, 2.71, 4.27]], Croak: [[1, 3.5], [0.39, 2.49, 2.71]], "Wave from the pad": [[1.5, 3.6], [0.51, 2.96]] };
  const head = frog.getObjectByName("head"), ray = new Raycaster();
  for (const [name, [open, closed]] of Object.entries(looks)) {
    const mixer = new AnimationMixer(frog);
    mixer.clipAction(animations.find((clip) => clip.name === name)).play();
    for (const time of [...open, ...closed]) {
      mixer.setTime(time);
      frog.updateMatrixWorld(true);
      for (const side of ["r", "l"]) {
        const middle = frog.getObjectByName(`lid_${side}`).getWorldPosition(new Vector3());
        // What somebody sees who looks at the eye from here, in degrees from the front and up.
        const seen = (around, up) => {
          const [a, b] = [around, up].map((degrees) => (degrees * Math.PI) / 180);
          const from = new Vector3(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)).transformDirection(head.matrixWorld);
          ray.set(middle.clone().addScaledVector(from, 0.3), from.negate());
          return ray.intersectObject(head, true)[0].object.name;
        };
        if (open.includes(time)) assert.match(seen(side === "r" ? -17 : 17, 3), /^(pupil|glint)_/, `${name} at ${time} s: the open eye has no pupil`);
        else for (let around = -90; around <= 90; around += 10) for (const up of [-10, 0, 15, 30, 60]) assert.doesNotMatch(seen(around, up), /^(eye|pupil|glint)_/, `${name} at ${time} s: the closed eye shows from ${around} degrees`);
      }
    }
    mixer.uncacheRoot(frog);
  }

  const points = await player(readFileSync(holds), "Croak");
  const low = (time, node) => Math.min(...points(time, node).map((p) => p.y));
  for (const time of [0, 0.8, 2, 3.3]) for (const part of ["palm", "toe_tips"]) for (const side of ["r", "l"]) {
    // Both lie on the pad at rest, so they go down as far as it does.
    const [foot, pad] = [`${part}_${side}`, "far_pad"].map((node) => low(time, node) - PAD_BOTTOM[node.startsWith("far") ? 1 : 0]);
    assert(Math.abs(foot - pad) < 5e-4, `${part}_${side} is ${1000 * (foot - pad)} mm from the pad at ${time} s`);
  }
  console.log("Tuck in three.js: nine blinks close both eyes, and the hands and feet stay on the pad");
}

/** The pieces that Fig is cut into, each with the one that comes after it. */
const CUTS = [["rump", "waist"], ["waist", "ribs"], ["ribs", "nape"], ["nape", "neck_top"], ["tail_a", "tail_b"], ["tail_b", "tail_c"], ["tail_c", "tail_d"], ["tail_d", "tail_tip"], ...["l", "r"].flatMap((side) => [["ear_top", "ear_mid"], ["ear_mid", "ear_tip"], ["arm", "wrist"], ["haunch", "heel"]].map((pair) => pair.map((name) => `${name}_${side}`)))];

/** The points that two pieces have in common at a cut, while the character is still. */
async function pairs(file, cuts) {
  const still = await player(file), key = (p) => p.toArray().map((v) => v.toFixed(5)).join();
  return cuts.map(([one, other]) => {
    const places = new Map(still(0, other).map((p, i) => [key(p), i]));
    const both = still(0, one).map((p, i) => [i, places.get(key(p))]).filter(([, there]) => there !== undefined);
    assert(both.length >= 12, `${one} and ${other} have no cut in common`);
    return [one, other, both];
  });
}

/** How far these points are from each other at the widest, in millimetres. */
const gap = (points, cuts, times) => Math.max(...times.flatMap((time) => cuts.flatMap(([one, other, both]) => {
  const [now, next] = [points(time, one), points(time, other)];
  return both.map(([i, j]) => now[i].distanceTo(next[j]) * 1000);
})));

/** The body of Fig is smooth lumps in pieces, and no cut opens. The paws that stand are on the ground, or on the step. */
async function fig(folder) {
  const file = readFileSync(example(folder, "fig"));
  const { motion: { clips } } = JSON.parse(readFileSync(own("fig", ".motion.json"), "utf8"));
  const cuts = await pairs(file, CUTS);
  let [widest, stands] = [0, 0];
  for (const { clip, contacts } of clips) {
    const points = await player(file, clip);
    const seconds = clip === "Over the step" ? 5.4 : 1.5;
    const times = Array.from({ length: 28 }, (_, i) => (i * seconds) / 28);
    widest = Math.max(widest, gap(points, cuts, times));
    for (const { name, keys } of contacts) {
      const [side, which] = name.split(" ");
      keys.forEach(({ time, hold, lift }, i) => {
        if (lift !== undefined) return;
        const until = keys[i + 1]?.time ?? time + 0.4;
        const low = Math.min(...points((time + until) / 2, `foot_${which}_${side[0]}`).map((p) => p.y));
        const top = hold.on === "step" ? 0.06 : 0;
        stands++;
        assert(Math.abs(low - top) < 5e-4, `the ${name} is ${1000 * (low - top)} mm over what it stands on after ${time} s of ${clip}`);
      });
    }
  }
  console.log(`Fig in three.js: ${CUTS.length} cuts open by at most ${widest.toFixed(4)} mm in three clips, and the paws stand where they should ${stands} times`);
  assert(widest < 0.05, `a cut opens by ${widest} mm`);
}

/** Moss takes the crate by its bars and carries it. Its hands stay on the bars, its boots stay on the ground, and no cut opens. */
async function moss(folder) {
  const file = readFileSync(example(folder, "moss")), rest = await player(file);
  const cuts = await pairs(file, [["throat", "nape"], ["trouser_l", "knee_l"], ["trouser_r", "knee_r"]]);
  // A bar is 23 mm thick, and its axis goes through the middle of its two halves. The left one has x over zero.
  const bars = rest(0, "bars"), middle = (points, list) => list.reduce((sum, i) => sum.add(points[i]), new Vector3()).divideScalar(list.length);
  const half = (side, up) => bars.flatMap((p, i) => (p.x > 0 === (side === "l") && p.y > 0.185 === up ? [i] : []));
  const soles = Object.fromEntries(["l", "r"].map((side) => [side, rest(0, `sole_${side}`).flatMap((p, i) => (p.y < 1e-5 ? [i] : []))]));
  let [widest, sunk, off, slid, rises] = [0, 0, 0, 0, 0];
  for (const [clip, seconds, held] of [["Lift the pears", 5.6, 1.5], ["Catch a breath", 4.4, 0]]) {
    const points = await player(file, clip), times = Array.from({ length: 28 }, (_, i) => (i * seconds) / 28);
    widest = Math.max(widest, gap(points, cuts, times));
    for (const side of ["l", "r"]) {
      const start = points(0, `sole_${side}`);
      for (const time of times) {
        const sole = points(time, `sole_${side}`);
        slid = Math.max(slid, ...soles[side].map((i) => Math.max(sole[i].distanceTo(start[i]), Math.abs(sole[i].y)) * 1000));
        if (time < held) continue;
        const now = points(time, "bars"), [low, high] = [false, true].map((up) => middle(now, half(side, up)));
        const [center, axis] = [low.clone().add(high).divideScalar(2), high.clone().sub(low).normalize()];
        rises = Math.max(rises, center.y - 0.185);
        const near = points(time, `palm_${side}`).map((p) => p.sub(center)).filter((p) => Math.abs(p.dot(axis)) < 0.05).map((p) => p.addScaledVector(axis, -p.dot(axis)).length() * 1000 - 11.5);
        [sunk, off] = [Math.max(sunk, -Math.min(...near)), Math.max(off, Math.min(...near))];
      }
    }
  }
  console.log(`Moss in three.js: the crate goes up ${(rises * 1000).toFixed(0)} mm, with the palms between ${sunk.toFixed(2)} mm in and ${off.toFixed(2)} mm off the bars, the soles slide ${slid.toFixed(3)} mm, and 3 cuts open by at most ${widest.toFixed(4)} mm`);
  assert(rises > 0.3, "the crate has to go up, or this measures nothing");
  assert(off < 2 && sunk < 1, "the palms do not stay on the bars");
  assert(slid < 0.1, `a sole slides by ${slid} mm`);
  assert(widest < 0.05, `a cut opens by ${widest} mm`);
}

const folder = mkdtempSync(join(tmpdir(), "alchemesh-character-"));
try {
  await puppet(folder);
  await tuck(folder);
  await fig(folder);
  await moss(folder);

  const [input, motion, output] = ["gate.glb", "gate.json", "gate-2.glb"].map((name) => join(folder, name));
  writeFileSync(input, character());
  writeFileSync(motion, EXAMPLE);
  execFileSync(PROGRAM, ["--input", input, "--motion", motion, "--output", output], { stdio: ["ignore", "ignore", "inherit"] });
  const [before, after] = await Promise.all([input, output].map(async (path) => {
    const points = await player(readFileSync(path), CLIP);
    return (time) => [PALM, HANDLE].map((name) => points(time, name, 1)[0]);
  }));

  const { motion: { clips: [{ contacts: [{ keys }] }] }, edits: [{ move: { by } }] } = JSON.parse(EXAMPLE);
  const [first, last] = [keys.find((key) => key.hold).time, keys.findLast((key) => key.hold).time];
  // 30 keys a second and 500 moments that do not fall on them.
  const times = Array.from({ length: 501 }, (_, i) => first + ((last - first) * i) / 500);
  const apart = (pose) => Math.max(...times.map((time) => { const [palm, handle] = pose(time); return palm.distanceTo(handle); })) * 1000;

  const [loose, held] = [apart(before), apart(after)];
  console.log(`palm to handle in three.js, from ${first} to ${last} s, at ${times.length} moments: ${loose.toFixed(1)} mm in the original, ${held.toFixed(3)} mm after the edit`);
  assert(loose > 100, "the original has to need the edit, or this measures nothing");
  assert(held < 1, `the hand leaves the handle by ${held} mm`);
  for (const time of times) {
    const [[, was], [, is]] = [before(time), after(time)];
    assert(is.distanceTo(was.add(new Vector3(...by))) < 1e-5, `the handle did not move by ${by} at ${time} s`);
  }
  // Before the hand goes to the handle and after it has let go, the clip is as it was.
  for (const time of [keys[0].time, keys.at(-1).time]) {
    assert(before(time)[0].distanceTo(after(time)[0]) < 1e-4, `the free hand moved at ${time} s`);
  }
} finally {
  rmSync(folder, { recursive: true });
}

// The same characters through a script, with `load(..., clip=)`.
await import("./recorded_clips.mjs");
