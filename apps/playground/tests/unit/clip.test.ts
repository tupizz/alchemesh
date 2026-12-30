/** The points that the page draws of a file that moves, against the same file in three.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AnimationMixer, Box3, BufferGeometry, type Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { openPerson } from "../../../../lib/motion.mjs";
import { kinds, KINDS } from "../../../../tests/clip_files.mjs";
import { Session } from "../../src/engine/session.ts";
import { clipIn, edit } from "../../src/language/change.ts";
import { Skin } from "../../src/viewer/skin.ts";

const FILE = kinds();
const session = new Session((await loadAlchemesh()) as never);
session.give("hero.glb", new Uint8Array(FILE));
const { scene, animations } = await new GLTFLoader().parseAsync(new Uint8Array(FILE).buffer, "");

/** Every point of the original, in the axes of a script. */
function original(second: number, mixer: AnimationMixer): Vector3[] {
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

for (const [index, name] of ["Jumps", "Bends", "clip 2", "Walk", "Walk (2)"].entries()) {
  test(`"${name}" is on the page where three.js has it`, () => {
    const result = session.run(`hero = load("hero.glb", clip="${name}")`);
    assert.ok(result.ok, "message" in result ? result.message : "");
    const [source] = result.geometries;
    const { seconds, people } = result.moving!.data;
    const [data] = people!;
    assert.ok(Math.abs(seconds - KINDS.seconds[index]) < 1e-6);
    assert.deepEqual(data.recorded!.clips, ["Jumps", "Bends", "clip 2", "Walk", "Walk (2)"]);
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
      const [is, was] = [pointsOf(person.positions), original(second, mixer)];
      worst = Math.max(worst, apart(is, was), apart(was, is));
      way = Math.max(way, apart(is, pointsOf(source.positions)));
      const exact = new Box3().setFromPoints(is);
      box = Math.max(box, ...[exact.min.sub(skin.box.min), exact.max.sub(skin.box.max)].flatMap((side) => side.toArray().map(Math.abs)));
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(scene);
    assert.ok(way > 0.02, "it has to move, or this measures nothing");
    assert.ok(worst < 1e-3, `a point is ${1000 * worst} mm from where it should be`);
    assert.ok(box < 0.02, `the box is off by ${1000 * box} mm`);
  });
}

test("the clip of a part changes in its line, and only there", () => {
  const script = 'units("m")\nhero = load("a.glb", yup=true, clip="Walk") | move(1, 0, 0)\nother = load("a.glb", clip="Walk")\n';
  assert.equal(clipIn(script, "hero"), "Walk");
  assert.equal(edit(script, "hero", { kind: "clip", clip: "Don't run" }), script.replace('clip="Walk") | move', 'clip="Don\'t run") | move'));
  assert.equal(clipIn('hero = load("a.glb")\n', "hero"), null);
  assert.equal(clipIn('hero = box(1, 1, 1)\n', "hero"), null);
});
