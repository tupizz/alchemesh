/** The skin of someone who moves, before the graphics card draws it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Box3, BufferGeometry, Matrix4, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { openPerson } from "../../../../lib/motion.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Scene } from "../../src/engine/types.ts";
import { Skin, SkinMesh } from "../../src/viewer/skin.ts";

const session = new Session((await loadAlchemesh()) as never);
session.people = await loadPeople();

function run(script: string): Scene {
  const result = session.run(script);
  assert.ok(result.ok, "message" in result ? result.message : "");
  return result;
}

for (const [what, script] of [
  ["walks and waves", 'ana = person(moves=[("walk", (1.2, 0.4, 0)), ("turn", 60), ("wave", 1)])'],
  ["sits down", 'ana = person(build=1, chest=1, moves=[("sit", 1)])'],
  ["is in centimetres", 'units("cm")\nana = person(height=1.95, moves=[("walk", (90, 0, 0))])'],
] as const) {
  test(`the box of someone who ${what} is that of all their points at each second`, () => {
    const scene = run(script);
    const [source] = scene.geometries;
    const [data] = scene.moving!.data.people!;
    const mesh = new BufferGeometry();
    const skin = new Skin(data, source, mesh);
    const person = openPerson(data, source);
    const { seconds } = scene.moving!.data;
    let worst = 0;
    for (let step = 0; step <= 24; step++) {
      const second = (seconds * step) / 24;
      person.at(second);
      skin.bend(second);
      const exact = new Box3().setFromArray(person.positions);
      const sides = [exact.min.clone().sub(skin.box.min), exact.max.clone().sub(skin.box.max)];
      const beside = Math.max(...sides.flatMap((side) => side.toArray().map(Math.abs)));
      worst = Math.max(worst, beside / exact.getSize(new Vector3()).z);
    }
    // A centimetre for someone of 1.7 m
    assert.ok(worst < 0.006, `${worst} of their height beside it`);
    skin.bend(0);
    assert.deepEqual(skin.box, new Box3().setFromArray(source.positions), "at the start it is exact");
  });
}

/** Someone of another height each time, because the engine sends a shape only once. */
const walk = (height: number) => `ana = person(height=${height}, turn=30, moves=[("walk", (1.2, 0.4, 0)), ("turn", 60), ("wave", 1)])`;

/** Someone, and their skin in the view. */
function someone(script: string) {
  const { geometries: [source], moving } = run(script);
  const [data] = moving!.data.people!;
  const skin = new Skin(data, source, new BufferGeometry());
  return { source, skin, body: new SkinMesh(skin, new MeshBasicMaterial()), person: openPerson(data, source), seconds: moving!.data.seconds };
}

/** Where the vertex shader of three.js puts each point, or where it turns each normal, from what the graphics card has. */
function shaded({ geometry, skeleton }: SkinMesh, name: "position" | "normal"): Float32Array {
  const [from, numbers, parts] = [name, "skinIndex", "skinWeight"].map((key) => geometry.getAttribute(key));
  const all = new Float32Array(3 * from.count);
  const matrices = Array.from({ length: skeleton.boneMatrices!.length / 16 }, (_, bone) => new Matrix4().fromArray(skeleton.boneMatrices!, 16 * bone));
  const [point, turned] = [new Vector3(), new Vector3()];
  for (let vertex = 0; vertex < from.count; vertex++) {
    const sum = new Vector3();
    for (let i = 0; i < 4; i++) {
      const { elements } = matrices[numbers.getComponent(vertex, i)];
      point.fromBufferAttribute(from, vertex);
      const [x, y, z] = point.toArray();
      turned.set(elements[0] * x + elements[4] * y + elements[8] * z, elements[1] * x + elements[5] * y + elements[9] * z, elements[2] * x + elements[6] * y + elements[10] * z);
      if (name === "position") turned.add(new Vector3(elements[12], elements[13], elements[14]));
      sum.addScaledVector(turned, parts.getComponent(vertex, i));
    }
    sum.toArray(all, 3 * vertex);
  }
  return all;
}
const furthest = (a: Float32Array, b: Float32Array) => a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0);

test("the graphics card puts the skin where the person is, at any second and in any order", () => {
  const { skin, body, person, seconds } = someone(walk(1.7));
  for (const second of [0, 0.7, seconds, 1.9, 0]) {
    skin.bend(second);
    body.skeleton.update();
    person.at(second);
    assert.ok(furthest(shaded(body, "position"), person.positions) < 1e-5, `places at ${second}`);
    assert.ok(furthest(shaded(body, "normal"), person.normals) < 1e-4, `normals at ${second}`);
  }
});

for (const [what, turn] of [["talk", 10], ["listen", 20]] as const) {
  test(`the graphics card moves the whole face of someone while they ${what}`, () => {
    const { source, skin, body, person, seconds } = someone(`ana = person(smile=0.6, turn=${turn}, moves=[("${what}", 1.5)])`);
    let moved = 0;
    for (let step = 0; step <= 12; step++) {
      const second = (seconds * step) / 12;
      skin.bend(second);
      body.skeleton.update();
      person.at(second);
      assert.ok(furthest(shaded(body, "position"), person.positions) < 1e-5, `at ${second}`);
      moved = Math.max(moved, furthest(person.positions, source.positions));
    }
    assert.ok(moved > 0.003, "the face moves");
  });
}

test("a card that cannot do it gets the points of each second, in the same mesh", () => {
  const { skin, body, person } = someone(walk(1.8));
  skin.bend(0.7);
  skin.isOnCard = false;
  skin.bend(0.7);
  body.updateMatrixWorld();
  person.at(0.7);
  assert.equal(body.isSkinnedMesh, false);
  assert.deepEqual(body.geometry.getAttribute("position").array, person.positions);
  assert.deepEqual(body.geometry.getAttribute("normal").array, person.normals);
  skin.isOnCard = true;
  body.updateMatrixWorld();
  assert.equal(body.isSkinnedMesh, true);
  body.skeleton.update();
  assert.ok(furthest(shaded(body, "position"), person.positions) < 1e-5);
});

test("a ray meets the raised hand where it is now, and not where it was", () => {
  const { source, skin, body, person, seconds } = someone('ana = person(moves=[("wave", 2)])');
  body.updateMatrixWorld();
  person.at(seconds / 2);
  const corners = Array.from(source.indices, (index) => new Vector3().fromArray(person.positions, 3 * index));
  /** The highest triangle, which is of the hand */
  let top = 0;
  for (let i = 0; i < corners.length; i += 3) if (corners[i].z > corners[top].z) top = i;
  const [a, b, c] = corners.slice(top, top + 3);
  const hand = a.clone().add(b).add(c).divideScalar(3);
  assert.ok(hand.z > skin.box.max.z + 0.02, "the hand is above the head");
  const away = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  const ray = new Raycaster(hand.clone().addScaledVector(away, 0.02), away.clone().negate(), 0, 0.03);
  assert.equal(ray.intersectObject(body).length, 0, "before the wave");
  skin.bend(seconds / 2);
  const [hit] = ray.intersectObject(body);
  assert.ok(hit && hit.point.distanceTo(hand) < 0.02, "during the wave");
});
