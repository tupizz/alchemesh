/** The second that a hand shows while it drags a key is what the whole motion has there. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { at } from "../../src/engine/cameras.ts";
import type { Placed } from "../../src/engine/joints.ts";
import { Movement } from "../../src/engine/movement.ts";
import { Session } from "../../src/engine/session.ts";
import type { Scene } from "../../src/engine/types.ts";

const engine = await loadAlchemesh();
const people = await loadPeople();

function show(script: string): { session: Session; scene: Scene; movement: Movement } {
  const session = new Session(engine as never);
  session.people = people;
  const scene = session.run(script);
  assert.ok(scene.ok, "message" in scene ? scene.message : "");
  return { session, scene, movement: new Movement(scene.moving!) };
}
const matrices = (scene: Scene, placed: Placed[]): Map<string, number[]> => {
  const all = new Map(scene.parts.flatMap(({ name, matrices }) => matrices.map((matrix, copy): [string, number[]] => [`${name} ${copy}`, matrix])));
  for (const { part, copy, matrix } of placed) all.set(`${part} ${copy}`, Array.from(matrix));
  return all;
};
function assertSame(seen: Map<string, number[]>, right: Map<string, number[]>, when: string): void {
  assert.deepEqual([...seen.keys()].sort(), [...right.keys()].sort());
  for (const [name, matrix] of right) matrix.forEach((value, i) => assert.ok(Math.abs(value - seen.get(name)![i]) < 2e-5, `${name} has ${seen.get(name)} and not ${matrix} ${when}`));
}

const arm = (key: number, still = "2") => `units("m")
turn = animate(keys=[(0, 0), (${key}, 70), (4, 10)])
arm = box(3, 0.4, 0.4, at=(1.5, 0, 2)) | rot(0, 0, turn)
lamp = sphere(0.2) | move(${still}, 0, turn / 30)
_leaf = box(0.2, 0.1, 1)
inst(_leaf, at=[(i, 3, 0) for i in range(4)], name="leaf") | rot(0, 0, turn / 7)
floor = box(9, 9, 0.1, at=(0, 0, -0.1))
camera(eye=(0, -9 + turn / 20, 2), target=(turn / 40, 0, 1), fov=40)`;

test("a key in the hand shows every part where the whole motion has it", () => {
  const { session, scene, movement } = show(arm(1));
  for (const second of [0, 0.51, 1, 1.987, 2.5, 4]) {
    const instant = session.instant(arm(2), second, arm(1));
    movement.hold(instant);
    const other = show(arm(2));
    assertSame(matrices(scene, movement.at(second)), matrices(other.scene, other.movement.at(second)), `at ${second} s`);

    // Another second is still the one of the scene that the page has.
    const plain = show(arm(1));
    const elsewhere = second === 3 ? 1 : 3;
    assertSame(matrices(scene, movement.at(elsewhere)), matrices(plain.scene, plain.movement.at(elsewhere)), "after the hand");
  }
});

const STANDS = "a = box(1, 1, 1) | move(animate(0, 4, seconds=4), 0, 0)\nb = box(1, 1, 1) | move(0, 5, 0)";

test("a part that moved only in the hand goes back", () => {
  const { session, scene, movement } = show(STANDS);
  const moving = "t = animate(0, 4, seconds=4)\na = box(1, 1, 1) | move(t, 0, 0)\nb = box(1, 1, 1) | move(0, 5 + t, 0)";
  // The mesh is five units away already, and the hand takes it two more.
  assert.deepEqual(matrices(scene, movement.at(2)).get("b 0")!.slice(12, 15), [0, 0, 0]);
  movement.hold(session.instant(moving, 2, STANDS));
  assert.deepEqual(matrices(scene, movement.at(2)).get("b 0")!.slice(12, 15), [0, 2, 0]);
  movement.hold(null);
  assert.deepEqual(matrices(scene, movement.at(2)).get("b 0")!.slice(12, 15), [0, 0, 0]);
});

test("each copy has one place, the one of the hand, so whoever draws it sees whether it is new", () => {
  const { session, movement } = show(STANDS);
  const moving = "a = box(1, 1, 1) | move(animate(0, 4, seconds=4), 0, 0)\nb = box(1, 1, 1) | move(0, animate(5, 9, seconds=4), 0)";
  movement.hold(session.instant(moving, 2, STANDS));
  for (const second of [2, 3]) {
    const placed = movement.at(second).map(({ part, copy }) => `${part} ${copy}`);
    assert.deepEqual(placed.sort(), ["a 0", "b 0"], `at ${second} s`);
  }
});

test("the camera of the script goes along", () => {
  const { session } = show(arm(1));
  const [seen] = session.instant(arm(2), 0.5, arm(1)).cameras;
  const other = show(arm(2));
  const [camera] = other.session.cameras();
  const right = at(camera, 0.5);
  assert.equal(seen.name, camera.name);
  assert.ok(Math.abs(seen.fov - camera.fov) < 1e-4);
  seen.eye.forEach((value, i) => assert.ok(Math.abs(value - right.eye[i]) < 1e-5));
  const alike = Math.abs(seen.turn.reduce((sum, value, i) => sum + value * right.turn[i], 0));
  assert.ok(alike > 1 - 1e-9, `${seen.turn} is not ${right.turn}`);
});

test("people, and what they hold, keep the motion that they have", () => {
  const script = (key: number) => `units("m")
ana = person(moves=[("wave", 2)], at=(3, 0, 0))
door = box(1, 0.1, 2) | rot(0, 0, animate(keys=[(0, 0), (${key}, 90), (3, 0)]))`;
  const { session, movement } = show(script(1));
  const before = movement.at(1.5).filter(({ part }) => part === "ana").map(({ matrix }) => Array.from(matrix));
  movement.hold(session.instant(script(2), 1.5, script(1)));
  assert.deepEqual(movement.at(1.5).filter(({ part }) => part === "ana").map(({ matrix }) => Array.from(matrix)), before);
});

test("the file of the scene is the same after a hand looked at other seconds", () => {
  const { session } = show(arm(1));
  const before = session.export("glb");
  for (let frame = 1; frame < 20; frame++) session.instant(arm(1 + frame / 30), 1.5, arm(1));
  assert.deepEqual(session.export("glb"), before);
});

test("what only the whole scene can show is refused, and so is a page that shows another scene", () => {
  const refuses = (script: (keys: string) => string, why: RegExp) => {
    const { session } = show(script("(0, 0.2), (1, 0.8), (4, 0.4)"));
    assert.throws(() => session.instant(script("(1, 0.8), (4, 0.4)"), 1, script("(0, 0.2), (1, 0.8), (4, 0.4)")), why);
  };
  refuses((keys) => `t = animate(keys=[${keys}])\na = box(1, 1, 1) | color(t, 0, 0) | move(t, 0, 0)`, /looks different/);
  // The words of the moves are the ones of the start.
  refuses((keys) => `t = animate(keys=[${keys}], ease="hold")\na = box(1, 1, 1) | move(5, t, 0)\nana = person(moves=[("walk", (0, 1 + t, 0))])`, /looks different/);
  const { session } = show(arm(1));
  assert.throws(() => session.instant(arm(2), 1, arm(3)), /another scene/);
});

test("a cup in a hand is refused when the one who holds it goes elsewhere", () => {
  const script = (key: number) => `units("m")
table = box(0.7, 0.5, 0.9, at=(0, 0, 0), z0=0)
cup = cyl(0.04, 0.1, at=(-0.15, 0.17, 0), z0=0.9)
go = animate(keys=[(0, 0), (3, 0), (${key}, 1), (9, 1)])
ana = person(at=(0, 1.6, 0), moves=[("walk", (0, 0.5, 0)), ("take", "cup"), ("walk", (2.2, 0.5, 0))]) | move(0, 0, go)`;
  const { session } = show(script(5));
  assert.throws(() => session.instant(script(6), 5, script(5)), /hand of someone/);
});
