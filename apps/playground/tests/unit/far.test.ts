/** What is far away gets fewer triangles. The shapes are from the engine, and the worker of the last tests is simulated. */
import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { Box3, Matrix4, OrthographicCamera, PerspectiveCamera, Triangle, Vector3 } from "three";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { openPerson } from "../../../../lib/motion.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Geometry, Scene } from "../../src/engine/types.ts";
import { Far, isFar } from "../../src/viewer/far/far.ts";
import { type Few, fewer } from "../../src/viewer/far/fewer.ts";

const MM = 0.001;
const session = new Session((await loadAlchemesh()) as never);
session.people = await loadPeople();
await MeshoptSimplifier.ready;

function run(script: string): Scene {
  const result = session.run(script);
  assert.ok(result.ok, "message" in result ? result.message : "");
  return result;
}
const shapeOf = (script: string): Geometry => run(script).geometries[0];
const less = (shape: Geometry): Few => {
  const few = fewer(MeshoptSimplifier, shape, MM);
  assert.ok(few, "fewer triangles are worth it");
  return few;
};

/** Corners with the same place are one corner here, as they are for the eye. */
function placesOf({ positions }: Geometry): number[] {
  const ids = new Map<string, number>();
  return Array.from({ length: positions.length / 3 }, (_, i) => {
    const key = `${positions[3 * i]} ${positions[3 * i + 1]} ${positions[3 * i + 2]}`;
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key)!;
  });
}

/** The lines where the triangles of a list end without a neighbour from the same list. */
function rim(places: number[], indices: ArrayLike<number>, start = 0, count = indices.length): string[] {
  const sides = new Map<string, number>();
  for (let i = start; i < start + count; i += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [places[indices[i + k]], places[indices[i + ((k + 1) % 3)]]];
      if (a === b) continue;
      const [side, by] = a < b ? [`${a} ${b}`, 1] : [`${b} ${a}`, -1];
      sides.set(side, (sides.get(side) ?? 0) + by);
    }
  }
  return [...sides].filter(([, sum]) => sum).map(([side, sum]) => `${side} ${sum}`).sort();
}

/** Points over a list of triangles, each with its nearest point on another list. Always the same ones. */
function* compared(points: ArrayLike<number>, from: ArrayLike<number>, to: ArrayLike<number>, samples = 200) {
  const corner = (list: ArrayLike<number>, at: number) => new Vector3().fromArray(points as number[], 3 * list[at]);
  const others = Array.from({ length: to.length / 3 }, (_, i) => new Triangle(corner(to, 3 * i), corner(to, 3 * i + 1), corner(to, 3 * i + 2)));
  const boxes = others.map(({ a, b, c }) => new Box3().setFromPoints([a, b, c]));
  const near = new Vector3();
  for (let i = 0; i < samples; i++) {
    const at = 3 * Math.floor((((i * 0.618034) % 1) * from.length) / 3);
    const point = corner(from, at).add(corner(from, at + 1)).add(corner(from, at + 2)).divideScalar(3);
    let [distance, triangle] = [Infinity, 0];
    others.forEach((other, k) => {
      if (boxes[k].distanceToPoint(point) >= distance) return;
      const reach = other.closestPointToPoint(point, near).distanceTo(point);
      if (reach < distance) [distance, triangle] = [reach, k];
    });
    yield { point, at, distance, triangle: others[triangle], of: 3 * triangle };
  }
}
const worst = (...lists: Parameters<typeof compared>) => Math.max(...[...compared(...lists)].map(({ distance }) => distance));

/** A plate with sharp corners, round holes in two colours, and a dome. */
const SHARP = `units("m")
plate = box(2, 1, 0.2) | cut(cyl(0.3, 1, segs=720), at=[(-0.5, 0, 0)]) | cut(cyl(0.2, 1, segs=720), at=[(0.5, 0, 0)]) | color(0.8, 0.2, 0.1) | color(0.1, 0.3, 0.8, faces="top")
`;
/** An image that goes around something round. */
const PICTURE = 'units("m")\nvase = sphere(0.5, segs=256) | box_uv(size=1) | mat("tile", texture="tile.png")\n';
const PERSON = 'units("m")\nana = person(pose="stand", hair=(0.2, 0.13, 0.08), haircut="bob", moves=[("walk", (1, 0, 0)), ("wave", 1)])\n';

const SHAPES: [name: string, script: string, share: number][] = [
  ["a part with sharp corners and two colours", SHARP, 0.7],
  ["a part with an image", PICTURE, 0.7],
  ["a person", PERSON, 0.35],
];

describe("fewer triangles", () => {
  for (const [name, script, share] of SHAPES) {
    test(`${name} keeps its form, its borders and its colours`, () => {
      const shape = shapeOf(script);
      const few = less(shape);
      assert.ok(few.indices.length < shape.indices.length * share, `${few.indices.length / 3} of ${shape.indices.length / 3} triangles`);
      const places = placesOf(shape);
      assert.deepEqual(rim(places, few.indices), rim(places, shape.indices), "no crack that was not there");
      assert.deepEqual(few.groups.map(({ material }) => material), shape.groups.map(({ material }) => material));
      few.groups.forEach(({ start, count }, i) => {
        const whole = shape.groups[i];
        assert.deepEqual(rim(places, few.indices, start, count), rim(places, shape.indices, whole.start, whole.count), "each colour ends where it did");
      });
      assert.ok(worst(shape.positions, few.indices, shape.indices) < 1.5 * MM);
      assert.ok(worst(shape.positions, shape.indices, few.indices) < 1.5 * MM);
    });
  }

  test("a sharp corner stays sharp", () => {
    const shape = shapeOf(SHARP);
    const { indices } = less(shape);
    const corner = (at: number) => new Vector3().fromArray(shape.positions, 3 * indices[at]);
    for (let i = 0; i < indices.length; i += 3) {
      const flat = new Triangle(corner(i), corner(i + 1), corner(i + 2));
      if (flat.getArea() < 1e-7) continue;
      const facing = flat.getNormal(new Vector3());
      for (let k = 0; k < 3; k++) assert.ok(facing.dot(new Vector3().fromArray(shape.normals, 3 * indices[i + k])) > 0.95, "the light of a face is that of the face beside it");
    }
  });

  test("an image stays where it is", () => {
    const shape = shapeOf(PICTURE);
    const uvs = shape.uvs!;
    const at = (list: ArrayLike<number>, from: number, triangle: Triangle, point: Vector3) => {
      const share = triangle.getBarycoord(point, new Vector3())!.toArray();
      return [0, 1].map((side) => share.reduce((sum, part, k) => sum + part * uvs[2 * list[from + k] + side], 0));
    };
    const few = less(shape);
    const corner = (i: number) => new Vector3().fromArray(shape.positions, 3 * few.indices[i]);
    const nearest = new Vector3();
    for (const { point, at: from, triangle, of } of compared(shape.positions, few.indices, shape.indices)) {
      const here = at(few.indices, from, new Triangle(corner(from), corner(from + 1), corner(from + 2)), point);
      const there = at(shape.indices, of, triangle, triangle.closestPointToPoint(point, nearest));
      // The image is a metre wide.
      assert.ok(Math.hypot(here[0] - there[0], here[1] - there[1]) < 3 * MM, `${here} and ${there}`);
    }
  });

  test("a pattern that a file paints on the corners of something flat stays", () => {
    const side = 100;
    const across = Array.from({ length: (side + 1) ** 2 }, (_, i) => [(i % (side + 1)) / side, Math.floor(i / (side + 1)) / side]);
    const paint = (x: number) => (x < 0.5 ? 0.1 : 0.9);
    const quads = Array.from({ length: side ** 2 }, (_, i) => i + Math.floor(i / side));
    const shape = {
      positions: Float32Array.from(across.flatMap(([x, y]) => [x, y, 0])),
      normals: Float32Array.from(across.flatMap(() => [0, 0, 1])),
      colors: Float32Array.from(across.flatMap(([x, y]) => [paint(x), paint(y), 0.5, 1])),
      uvs: null,
      indices: Uint32Array.from(quads.flatMap((i) => [i, i + 1, i + side + 2, i, i + side + 2, i + side + 1])),
      groups: [{ start: 0, count: 6 * side ** 2, material: 0 }],
    };
    const { indices } = less(shape as unknown as Geometry);
    for (let i = 0; i < indices.length; i += 3) {
      const corners = [0, 1, 2].map((k) => across[indices[i + k]]);
      for (const axis of [0, 1]) {
        const places = corners.map((corner) => corner[axis]);
        // One step of the pattern is as wide as it was.
        if (new Set(places.map(paint)).size > 1) assert.ok(Math.max(...places) - Math.min(...places) < 1.5 / side, `${places}`);
      }
    }
  });

  test("someone who walks and waves keeps their skin", () => {
    const { moving, geometries } = run(PERSON);
    const [shape] = geometries;
    const person = openPerson(moving!.data.people![0], shape);
    const few = less(shape);
    for (const second of [0.4, 1.6, 2]) {
      person.at(second);
      assert.ok(worst(person.positions, few.indices, shape.indices) < 2.5 * MM, `at ${second}`);
    }
  });

  test("a shape that has only what it needs stays as it is", () => {
    assert.equal(fewer(MeshoptSimplifier, shapeOf("a = box(1, 1, 1)\n"), MM), null);
  });
});

describe("what is far", () => {
  const box = new Box3(new Vector3(-0.3, -0.2, 0), new Vector3(0.3, 0.2, 1.8));
  const one = [new Matrix4()];
  const from = (distance: number, fov = 32) => {
    const camera = new PerspectiveCamera(fov, 1.6);
    camera.up.set(0, 0, 1);
    camera.position.set(0, -distance - 0.2, 0.9);
    camera.lookAt(0, 0, 0.9);
    camera.updateMatrixWorld();
    return camera;
  };

  test("a millimetre is less than half a point from three metres on, and later on a finer screen or with a long lens", () => {
    // 900 points show 2 × 3.14 × tan(16°) = 1.8 m.
    assert.equal(isFar(from(3), 900, box, one, MM, false), false);
    assert.equal(isFar(from(3.3), 900, box, one, MM, false), true);
    assert.equal(isFar(from(6), 1800, box, one, MM, false), false);
    assert.equal(isFar(from(6.5), 1800, box, one, MM, false), true);
    assert.equal(isFar(from(3.3, 16), 900, box, one, MM, false), false);
  });

  test("it comes back a little nearer than where it went", () => {
    assert.equal(isFar(from(3), 900, box, one, MM, true), true);
    assert.equal(isFar(from(2.7), 900, box, one, MM, true), false);
  });

  test("a view without perspective has the same size everywhere", () => {
    const flat = (height: number) => {
      const camera = new OrthographicCamera(-height, height, height / 2, -height / 2, 0.1, 100);
      camera.position.set(0, -1, 0);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      return camera;
    };
    assert.equal(isFar(flat(1.7), 900, box, one, MM, false), false);
    assert.equal(isFar(flat(1.9), 900, box, one, MM, false), true);
  });

  test("a copy that is larger shows the difference from further away, and what goes past the eye is near", () => {
    assert.equal(isFar(from(4), 900, box, [new Matrix4(), new Matrix4().makeScale(2, 2, 2)], MM, false), false);
    const floor = new Box3(new Vector3(-50, -50, -1), new Vector3(50, 50, 0));
    assert.equal(isFar(from(10), 900, floor, one, MM, false), false);
  });
});

describe("the work for it", () => {
  const shape = shapeOf("a = box(1, 1, 1)\n");
  const few: Few = { indices: new Uint32Array(3), groups: [] };

  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { preventDefault(): void }) => void) | null = null;
    asked: string[] = [];
    isGone = false;
    postMessage({ id }: { id: string }): void {
      this.asked.push(id);
    }
    terminate(): void {
      this.isGone = true;
    }
    answer(id: string, result: Few | null = few): void {
      this.onmessage!({ data: { id, few: result } });
    }
  }

  function begin() {
    mock.timers.reset();
    mock.timers.enable({ apis: ["setTimeout"] });
    const workers: FakeWorker[] = [];
    const came: string[] = [];
    const far = new Far(
      () => workers[workers.push(new FakeWorker()) - 1] as never,
      (id) => came.push(id),
    );
    return { far, workers, came, asked: () => workers.flatMap(({ asked }) => asked) };
  }

  test("it waits until the scene is still, also when the scene changes again and again", () => {
    const { far, asked } = begin();
    for (let i = 0; i < 20; i++) {
      far.keep(new Set([`${i}`]));
      far.want(`${i}`, shape, MM);
      mock.timers.tick(100);
    }
    assert.deepEqual(asked(), []);
    mock.timers.tick(1000);
    assert.deepEqual(asked(), ["19"]);
  });

  test("a shape is worked out once, one after the other", () => {
    const { far, workers, came, asked } = begin();
    far.keep(new Set(["a", "b"]));
    for (let frame = 0; frame < 3; frame++) for (const id of ["a", "a", "b"]) far.want(id, shape, MM);
    mock.timers.tick(1000);
    assert.deepEqual(asked(), ["a"]);
    workers[0].answer("a");
    assert.deepEqual(asked(), ["a", "b"]);
    assert.equal(workers[0].isGone, false);
    workers[0].answer("b", null);
    assert.equal(workers[0].isGone, true, "it keeps no memory after the last one");
    for (const id of ["a", "b"]) far.want(id, shape, MM);
    mock.timers.tick(1000);
    assert.deepEqual(asked(), ["a", "b"]);
    // Nobody has to draw again for a shape that stays whole.
    assert.deepEqual(came, ["a"]);
  });

  test("what is gone is stopped, and what stays goes on", () => {
    const { far, workers, came } = begin();
    far.keep(new Set(["a", "b"]));
    far.want("a", shape, MM);
    far.want("b", shape, MM);
    mock.timers.tick(1000);
    far.keep(new Set(["a", "b", "c"]));
    assert.equal(workers[0].isGone, false);
    far.keep(new Set(["b"]));
    assert.equal(workers[0].isGone, true);
    mock.timers.tick(1000);
    assert.deepEqual(workers[1].asked, ["b"]);
    workers[1].answer("b");
    assert.deepEqual(came, ["b"]);
  });

  test("a hand that moves something keeps it waiting", () => {
    const { far, asked } = begin();
    far.keep(new Set(["a"]));
    far.want("a", shape, MM);
    for (let i = 0; i < 20; i++) {
      far.wait();
      mock.timers.tick(100);
    }
    assert.deepEqual(asked(), []);
  });

  test("a worker that breaks leaves everything whole, and the next shape tries again", () => {
    const { far, workers, came } = begin();
    far.keep(new Set(["a", "b"]));
    far.want("a", shape, MM);
    far.want("b", shape, MM);
    mock.timers.tick(1000);
    const preventDefault = mock.fn();
    workers[0].onerror!({ preventDefault });
    assert.equal(preventDefault.mock.callCount(), 1);
    for (let frame = 0; frame < 5; frame++) for (const id of ["a", "b"]) far.want(id, shape, MM);
    mock.timers.tick(10_000);
    assert.equal(workers.length, 1);
    assert.deepEqual(came, []);
    far.keep(new Set(["a", "b", "c"]));
    far.want("c", shape, MM);
    mock.timers.tick(1000);
    assert.deepEqual(workers[1].asked, ["c"]);
  });

  test("nothing starts after the end", () => {
    const { far, workers } = begin();
    far.keep(new Set(["a"]));
    far.want("a", shape, MM);
    far.dispose();
    mock.timers.tick(10_000);
    assert.equal(workers.length, 0);
  });
});
