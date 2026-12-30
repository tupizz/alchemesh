/** The points that the page draws of a file that moves, against the same file in three.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AnimationMixer, Box3, BufferGeometry, type Mesh, type Object3D, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { openPerson } from "../../../../lib/motion.mjs";
import { grows, kinds, KINDS, poses } from "../../../../tests/clip_files.mjs";
import { Session } from "../../src/engine/session.ts";
import { clipIn, edit } from "../../src/language/change.ts";
import { Skin } from "../../src/viewer/skin.ts";

const session = new Session((await loadAlchemesh()) as never);
const open = (file: Buffer) => new GLTFLoader().parseAsync(new Uint8Array(file).buffer, "");

/** Every point of the original, in the axes of a script. */
function original(scene: Object3D, second: number, mixer: AnimationMixer): Vector3[] {
  mixer.setTime(second);
  scene.updateMatrixWorld(true);
  const points: Vector3[] = [];
  scene.traverse((node) => {
    const mesh = node as Mesh;
    if (!mesh.isMesh) return;
    for (let i = 0; i < mesh.geometry.getAttribute("position").count; i++) {
      const { x, y, z } = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
      points.push(new Vector3(x, -z, y));
    }
  });
  return points;
}

const pointsOf = (all: Float32Array) => Array.from({ length: all.length / 3 }, (_, i) => new Vector3().fromArray(all, 3 * i));
/** How far the point of `a` that is furthest from all of `b` is from them. */
const apart = (a: Vector3[], b: Vector3[]) => Math.max(...a.map((one) => Math.min(...b.map((other) => one.distanceTo(other)))));

const CLIPS = ["Jumps", "Bends", "clip 2", "Walk", "Walk (2)"];

for (const [file, clips, index, takes] of [
  ...CLIPS.map((_, i) => [kinds, CLIPS, i, KINDS.seconds[i]] as const),
  // It has no size when it starts, so the page knows it from a moment after that.
  [grows, ["Grow"], 0, 2] as const,
]) {
  test(`"${clips[index]}" is on the page where three.js has it`, async () => {
    session.give("hero.glb", new Uint8Array(file()));
    const { scene, animations } = await open(file());
    const result = session.run(`hero = load("hero.glb", clip="${clips[index]}")`);
    assert.ok(result.ok, "message" in result ? result.message : "");
    const [source] = result.geometries;
    const { seconds, people } = result.moving!.data;
    const [data] = people!;
    assert.ok(Math.abs(seconds - takes) < 1e-6);
    assert.deepEqual(data.recorded!.clips, clips);
    const person = openPerson(data, source);
    const skin = new Skin(data, source, new BufferGeometry());
    const mixer = new AnimationMixer(scene);
    mixer.clipAction(animations[index]).play();
    let [worst, way, box] = [0, 0, 0];
    // Not right on a jump: two players can take the one before it or the one after.
    for (let step = 0; step < 40; step++) {
      const second = ((step + 0.37) * seconds) / 40;
      person.at(second);
      skin.bend(second);
      const [is, was] = [pointsOf(person.positions), original(scene, second, mixer)];
      worst = Math.max(worst, apart(is, was), apart(was, is));
      way = Math.max(way, apart(is, pointsOf(source.positions)));
      const exact = new Box3().setFromPoints(is);
      box = Math.max(box, ...[exact.min.sub(skin.box.min), exact.max.sub(skin.box.max)].flatMap((side) => side.toArray().map(Math.abs)));
    }
    assert.ok(way > 0.02, "it has to move, or this measures nothing");
    assert.ok(worst < 1e-3, `a point is ${1000 * worst} mm from where it should be`);
    assert.ok(box < 0.02, `the box is off by ${1000 * box} mm`);
  });
}

test("a pose takes no time, and stays where it is while the scene goes on", () => {
  session.give("hero.glb", new Uint8Array(poses(3)));
  const result = session.run('t = animate(0, 1, seconds=2)\npost = box(1, 1, 1) | move(t, 0, 0)\nhero = load("hero.glb", clip="Pose 0")');
  assert.ok(result.ok);
  const [data] = result.moving!.data.people!;
  const person = openPerson(data, result.geometries.find(({ id }) => id === data.mesh)!);
  person.at(1.3);
  assert.ok(Math.abs(Math.min(...pointsOf(person.positions).map(({ z }) => z)) - 0.5) < 1e-5);
});

test("a file that moves comes in with its first clip, and one that the engine cannot play comes in still, as before", () => {
  assert.equal(session.measure("a.glb", new Uint8Array(kinds())).clip, "Jumps");
  const long = session.measure("a.glb", new Uint8Array(grows(300)));
  assert.equal(long.clip, undefined);
  assert.ok(Math.abs(long.max[2] - long.min[2] - 1.7) < 1e-5);
});

test("the clip of a part changes in its line, and only there", () => {
  const script = 'units("m")\nhero = load("a.glb", yup=true, clip="Walk") | move(1, 0, 0)\nother = load("a.glb", clip="Walk")\n';
  assert.equal(clipIn(script, "hero"), "Walk");
  assert.equal(edit(script, "hero", { kind: "clip", clip: "Don't run" }), script.replace('clip="Walk") | move', 'clip="Don\'t run") | move'));
  assert.equal(clipIn('hero = load("a.glb")\n', "hero"), null);
  assert.equal(clipIn('hero = box(1, 1, 1)\n', "hero"), null);
});
