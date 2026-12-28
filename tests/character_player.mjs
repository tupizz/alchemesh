#!/usr/bin/env node
/**
 * Plays a character that `alchemesh-edit --motion` saved in three.js, and measures the hand on the handle.
 *
 * The check inside the program reads the file with the code that wrote it. This one has another reader and
 * another player. The motion and its edit are the example of the README of `alchemesh-edit`.
 *
 * node tests/character_player.mjs target/ci      (needs `npm ci`, for three.js)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AnimationMixer, LoopOnce, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const PROGRAM = resolve(process.argv[2] ?? "target/debug", "alchemesh-edit");
const README = readFileSync(new URL("../crates/alchemesh-edit/README.md", import.meta.url), "utf8");
const EXAMPLE = README.match(/```json\n(\{\s*"motion"[^]*?)```/)[1];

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

/** Opens a file in three.js, and gives where the palm and the handle are at any time of the clip. */
async function player(file) {
  const { scene, animations } = await new GLTFLoader().parseAsync(new Uint8Array(file).buffer, "");
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(animations.find((clip) => clip.name === CLIP));
  action.clampWhenFinished = true;
  action.setLoop(LoopOnce, 1).play();
  return (time) => {
    mixer.setTime(time);
    scene.updateMatrixWorld(true);
    return [PALM, HANDLE].map((name) => {
      const mesh = scene.getObjectByName(name);
      return mesh.getVertexPosition(0, new Vector3()).applyMatrix4(mesh.matrixWorld);
    });
  };
}

const folder = mkdtempSync(join(tmpdir(), "alchemesh-character-"));
try {
  const [input, motion, output] = ["gate.glb", "gate.json", "gate-2.glb"].map((name) => join(folder, name));
  writeFileSync(input, character());
  writeFileSync(motion, EXAMPLE);
  execFileSync(PROGRAM, ["--input", input, "--motion", motion, "--output", output], { stdio: ["ignore", "ignore", "inherit"] });
  const [before, after] = await Promise.all([input, output].map((path) => player(readFileSync(path))));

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
