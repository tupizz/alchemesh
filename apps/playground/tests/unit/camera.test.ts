/** The camera of the view starts where the camera of the script is, so a person who takes it sees no jump. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Box3, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "three";
import type { Turn } from "../../src/engine/cameras.ts";
import { TurntableCamera } from "../../src/viewer/camera.ts";
import type { Solid } from "../../src/viewer/reach.ts";
import { frameIn } from "../../src/viewer/shot.ts";

const VIEWS = [{ width: 1040, height: 760 }, { width: 384, height: 380 }];
const LENSES = [20, 35, 60];
const POINTS = [[0, 0, 0], [0.6, 0, 0.3], [-0.5, 0.4, -0.2], [0.1, -0.3, 0.4]].map((at) => new Vector3(...at));
const EYES = [new Vector3(0, -6, 2), new Vector3(4, 3, 1), new Vector3(-2, 1, -3)];

/** Where a point is in the view, in its points. */
function onScreen(point: Vector3, camera: PerspectiveCamera, frame: { left: number; top: number; width: number; height: number }): [number, number] {
  const { x, y } = point.clone().project(camera);
  return [frame.left + ((x + 1) / 2) * frame.width, frame.top + ((1 - y) / 2) * frame.height];
}

for (const view of VIEWS)
  for (const fov of LENSES)
    test(`what a lens of ${fov} degrees shows stays where it is in a view of ${view.width} by ${view.height}`, () => {
      const frame = frameIn(view, 16 / 9);
      for (const eye of EYES) {
        const theirs = new PerspectiveCamera(fov, 16 / 9, 0.1, 100);
        theirs.position.copy(eye);
        theirs.quaternion.setFromRotationMatrix(new Matrix4().lookAt(eye, new Vector3(), new Vector3(0, 0, 1)));
        theirs.updateMatrixWorld();
        const mine = new TurntableCamera();
        mine.resize(view.width / view.height);
        mine.takeFrom({ eye: eye.toArray(), turn: theirs.quaternion.toArray() as Turn, fov, frame, view }, eye.length());
        mine.update(0);
        for (const point of POINTS) {
          const [before, after] = [onScreen(point, theirs, frame), onScreen(point, mine.perspective, { left: 0, top: 0, ...view })];
          assert.ok(Math.hypot(before[0] - after[0], before[1] - after[1]) < 1, `${before} went to ${after}`);
        }
      }
    });

test("a turn goes around what was in the middle, and the whole scene has the usual lens again", () => {
  const camera = new TurntableCamera();
  const turn = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(new Vector3(0, -6, 0), new Vector3(), new Vector3(0, 0, 1))).toArray() as Turn;
  const view = { width: 900, height: 900 };
  camera.resize(1);
  camera.takeFrom({ eye: [0, -6, 0], turn, fov: 50, frame: { left: 0, top: 0, ...view }, view }, 6);
  camera.orbit(300, 40);
  camera.update(0);
  const { x, y } = new Vector3().project(camera.perspective);
  assert.ok(Math.hypot(x, y) < 1e-6);
  assert.ok(Math.abs(camera.perspective.fov - 50) < 1e-6);
  camera.look("front", false);
  camera.update(0);
  assert.equal(camera.perspective.fov, new TurntableCamera().perspective.fov);
});

test("the camera knows when a new shape is out of its view, also in the box that the others already fill", () => {
  const solid = (...points: number[][]): Solid => ({ positions: new Float32Array(points.flat()), matrices: [new Matrix4().toArray()], box: new Box3().setFromPoints(points.map((at) => new Vector3(...at))) });
  // From the front: a tall pole in the middle, a wide plank far behind, and then a plank as wide at the front.
  const scene = [solid([0, -1, -1], [0, -1, 1]), solid([-2, 1, 0], [2, 1, 0])];
  const near = solid([-2, -1, 0], [2, -1, 0]);
  const box = (solids: Solid[]) => solids.reduce((all, one) => all.union(one.box), new Box3());
  assert.ok(box(scene).equals(box([...scene, near])));

  const camera = new TurntableCamera();
  camera.look("front", false);
  camera.frame(scene, false);
  assert.ok(camera.holds(scene));
  assert.ok(!camera.holds([...scene, near]));
  // It is about where the camera goes, and not about where it is on the way.
  camera.frame([...scene, near], true);
  assert.ok(camera.holds([...scene, near]));
});
