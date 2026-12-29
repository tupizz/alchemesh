/** Someone whose hand is dragged: the page gets their body without a new scene, and it is the one that the engine draws at the end. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Matrix3, Matrix4, Vector3 } from "three";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Limb, RunResult, Vec3 } from "../../src/engine/types.ts";

const session = new Session((await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never);
session.people = await loadPeople();

function run(script: string): Extract<RunResult, { ok: true }> {
  // Each result brings only the geometries that the last one had not, and here all of them are needed.
  session.run("nobody = box(1, 1, 1)");
  const result = session.run(script);
  assert.ok(result.ok, JSON.stringify(result));
  return result;
}

interface Drawn {
  positions: Vector3[];
  normals: Vector3[];
}

function drawn(scene: Extract<RunResult, { ok: true }>, name: string, other?: { positions: Float32Array; normals: Float32Array }): Drawn {
  const part = scene.parts.find((part) => part.name === name)!;
  const { positions, normals } = other ?? scene.geometries.find(({ id }) => id === part.geometry)!;
  const matrix = new Matrix4().fromArray(part.matrices[0]);
  const turned = new Matrix3().getNormalMatrix(matrix);
  const all = Array.from({ length: positions.length / 3 }, (_, i) => i);
  return { positions: all.map((i) => new Vector3().fromArray(positions, 3 * i).applyMatrix4(matrix)), normals: all.map((i) => new Vector3().fromArray(normals, 3 * i).applyMatrix3(turned).normalize()) };
}

/** For each point the one of the other body in the same place, with the normal that is closest. */
function compare(ours: Drawn, theirs: Drawn, metre: number): { lost: number; turned: number[] } {
  const cell = 5e-5 * metre;
  const key = (p: Vector3, x = 0, y = 0, z = 0) => `${Math.round(p.x / cell) + x},${Math.round(p.y / cell) + y},${Math.round(p.z / cell) + z}`;
  const places = new Map<string, number[]>();
  for (const [i, p] of ours.positions.entries()) (places.get(key(p)) ?? places.set(key(p), []).get(key(p))!).push(i);
  let lost = 0;
  const turned = theirs.positions.flatMap((p, i) => {
    const near = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].flatMap((z) => places.get(key(p, x, y, z)) ?? [])));
    if (!near.length) lost++;
    return near.length ? [Math.min(...near.map((k) => (ours.normals[k].angleTo(theirs.normals[i]) * 180) / Math.PI))] : [];
  });
  return { lost, turned: turned.sort((a, b) => a - b) };
}

for (const [who, script, metre] of [
  ["someone in the middle", 'units("m")\nana = person(smile=0.5, hair=(0.2, 0.1, 0.1), haircut="bob")', 1],
  ["someone who is turned and stands elsewhere", 'units("m")\nleo = person(height=1.9)\nana = person(turn=40, at=(0.4, -1.3, 0.2), build=0.6)', 1],
  ["someone in centimetres who already has a hand somewhere", 'units("cm")\nana = person(pose="sit", at=(150, -70, 0), left_hand=(0.3, -0.4, 0.9))', 100],
  ["someone who is larger than life", 'units("m")\nana = person() | scale(2) | rot(0, 0, 90) | move(1, 0, 0)', 2],
  ["someone who is stretched", 'units("m")\nana = person(turn=30) | scale(1, 1, 1.3)', 1],
] as const) {
  test(`${who} has the same body during a drag as after it`, () => {
    let before = run(script);
    const points = session.points(script, "ana")!.points;
    for (const [limb, by] of [["left_hand", [0.13, -0.2, 0.3]], ["right_hand", [-0.1, -0.2, 0.31]], ["left_foot", [0.07, -0.2, 0.1]], ["hips", [0, 0.03, -0.12]], ["head", [0.05, -0.1, -0.1]], ["left_hand", [3, 0, 1]], ["left_hand", [-0.25, 0.05, 0.45]], ["right_hand", [0.3, 0.1, 0.3]]] as [Limb, Vec3][]) {
      before = run(script);
      const at = points[limb].map((value, side) => value + by[side] * metre) as Vec3;
      const bent = session.bend(script, "ana", limb, at);
      assert.ok(bent, `${limb}: the page bends them`);
      assert.equal(bent.geometry, before.parts.find(({ name }) => name === "ana")!.geometry);
      const put = session.put(script, "ana", limb, at);
      assert.equal(bent.far, put.far === true);
      assert.ok(put.script.includes(`${limb}=(${bent.own.join(", ")})`), `${put.script} and ${bent.own}`);
      const { lost, turned } = compare(drawn(before, "ana", bent), drawn(run(put.script), "ana"), metre);
      assert.equal(lost, 0, `${limb}: points that are somewhere else`);
      // The engine joins the lips at the two ends of the mouth.
      const others = turned.filter((degrees) => degrees > 2);
      assert.ok(others.length < 10, `${limb}: the light on ${others.length} corners is another one`);
      const after = session.points(put.script, "ana")!.points;
      for (const [name, place] of Object.entries(after)) assert.ok(new Vector3(...bent.points[name as Limb]).distanceTo(new Vector3(...place)) < 1e-4 * metre, `${limb}: the handle ${name}`);
    }
  });
}

test("a hand that is dragged into the chest stops before it, and says that it is not under the pointer", () => {
  const script = 'units("m")\nana = person()';
  run(script);
  const { far, own } = session.bend(script, "ana", "left_hand", [0.05, -0.05, 1.3])!;
  assert.ok(far);
  assert.ok(own[1] < -0.12, `the hand is at ${own}`);
});

for (const [who, script] of [
  ["is cut", "ana = person() | cut(box(0.3, 1, 0.3, z0=1))"],
  ["is one part with something else", "ana = person() | add(box(0.3, 0.3, 0.3, at=(0.6, 0, 0)))"],
  ["has creases", "ana = person() | smooth(20)"],
  ["is flat", "ana = person() | flat()"],
  ["moves", 'ana = person(moves=[("wave", 1)])'],
  ["is in a mirror", "ana = person(turn=20) | mirror(x)"],
  ["shares the mesh with someone in the same place", "ana = person()\nleo = person()"],
  ["has a copy", "ana = person()\nleo = ana | move(1, 0, 0)"],
  ["carries something that the script measures from them", "ana = person()\nhat = cyl(0.2, 0.1, z0=size_z(ana))"],
] as const) {
  test(`the page does not bend someone who ${who}`, () => {
    run(script);
    assert.ok(!session.bend(script, "ana", "left_hand", [0.4, -0.3, 1.2]));
  });
}
