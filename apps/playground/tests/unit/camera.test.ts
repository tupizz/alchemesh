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

const solid = (...points: number[][]): Solid => ({ positions: new Float32Array(points.flat()), matrices: [new Matrix4().toArray()], box: new Box3().setFromPoints(points.map((at) => new Vector3(...at))) });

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

/** The columns of a view that a scene goes from and to, and how far away the camera is. */
function columns(corners: number[][], view: { width: number; height: number }, free?: { left: number; right: number }, isFlat = false) {
  const camera = new TurntableCamera();
  camera.isOrthographic = isFlat;
  camera.resize(view.width / view.height, free);
  camera.frame([solid(...corners)], false);
  assert.ok(camera.holds([solid(...corners)]));
  camera.update(0);
  camera.active.updateMatrixWorld();
  const across = corners.map((at) => ((new Vector3(...at).project(camera.active).x + 1) / 2) * view.width);
  return { left: Math.min(...across), right: Math.max(...across), distance: camera.distance };
}

const corners = (x: number, y: number, z: number) => [-x, x].flatMap((a) => [-y, y].flatMap((b) => [-z, z].map((c) => [a, b, c])));

for (const isFlat of [false, true])
  for (const width of [354, 384])
    test(`a wide scene ends before the buttons at its right, and stays as large, in a ${isFlat ? "flat " : ""}view of ${width}`, () => {
      const view = { width, height: 382 };
      const [before, after] = [undefined, { left: 10 / width, right: 44 / width }].map((free) => columns(corners(0.65, 0.3, 0.4), view, free, isFlat));
      assert.ok(before.right > width - 39, `the buttons were over ${before.right}`);
      assert.ok(after.right <= width - 44 + 0.01, `${after.right}`);
      assert.ok(after.left > 8, `${after.left}`);
      assert.ok(after.distance < before.distance * 1.06, `${after.distance / before.distance}`);
    });

test("a scene that ends before the buttons stays in the middle and as large", () => {
  const view = { width: 384, height: 382 };
  const tall = corners(0.2, 0.2, 1);
  assert.deepEqual(columns(tall, view, { left: 10 / 384, right: 44 / 384 }), columns(tall, view));
});

test("a scene that goes aside does not get larger, because its feet would come under the switch below it", () => {
  // The back of a bench at the top, the seat, and the feet.
  const bench = [...corners(0.65, 0.015, 0.175).map(([x, y, z]) => [x, y + 0.3, z + 0.62]), ...corners(0.65, 0.2, 0.015).map(([x, y, z]) => [x, y - 0.05, z + 0.4]), ...corners(0.55, 0.3, 0.41).map(([x, y, z]) => [x, y + 0.04, z + 0.41])];
  const view = { width: 384, height: 382 };
  const [before, after] = [undefined, { left: 10 / 384, right: 44 / 384 }].map((free) => columns(bench, view, free));
  assert.ok(before.right > 384 - 39 && after.right <= 384 - 44 + 0.01, `${before.right} to ${after.right}`);
  assert.ok(after.distance >= before.distance, `${after.distance / before.distance}`);
});
