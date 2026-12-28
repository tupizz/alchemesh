/** Someone who moves on the page and in the file that they download, which three.js plays here. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AlchemeshPerson } from "../../../../lib/motion";
import { AnimationMixer, Box3, Matrix4, type SkinnedMesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { openMotion, openPerson } from "../../../../lib/motion.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Scene } from "../../src/engine/types.ts";

const engine = await loadAlchemesh();
const session = new Session(engine as never);
session.people = await loadPeople();

function run(script: string): Scene {
  const result = session.run(script);
  assert.ok(result.ok, "message" in result ? result.message : "");
  return result;
}

/** Each corner of each triangle of a part at a second, as the page draws it, in the space of the file. */
function drawn(scene: Scene, name: string, second: number, metres: number): Vector3[] {
  const part = scene.parts.find((part) => part.name === name)!;
  const source = scene.geometries.find(({ id }) => id === part.geometry)!;
  const { data, nodes } = scene.moving!;
  const person: AlchemeshPerson = openPerson(data.people!.find(({ mesh }) => mesh === part.geometry)!, source);
  person.at(second);
  const motion = openMotion(data, nodes);
  motion.at(second);
  const at = motion.nodes.indexOf(name);
  const matrix = new Matrix4().fromArray(at < 0 ? part.matrices[0] : motion.matrices, at < 0 ? 0 : 16 * at);
  return Array.from(source.indices, (index) => {
    const { x, y, z } = new Vector3().fromArray(person.positions, 3 * index).applyMatrix4(matrix).multiplyScalar(metres);
    return new Vector3(x, z, -y);
  });
}

/** The same from the bytes of the GLB. */
async function played(name: string, second: number): Promise<Vector3[]> {
  const bytes = session.export("glb");
  const { scene, animations } = await new GLTFLoader().parseAsync(bytes.buffer, "");
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(animations[0]).play();
  mixer.setTime(second);
  scene.updateMatrixWorld(true);
  const root = scene.getObjectByName(name)!;
  const skins: SkinnedMesh[] = [];
  root.traverse((child) => (child as SkinnedMesh).isSkinnedMesh && skins.push(child as SkinnedMesh));
  return skins.flatMap((mesh) => {
    mesh.skeleton.update();
    return Array.from(mesh.geometry.index!.array, (index) => mesh.getVertexPosition(index, new Vector3()).applyMatrix4(mesh.matrixWorld));
  });
}

const WALK = 'moves=[("walk", (1.2, 0.4, 0)), ("turn", 60), ("wave", 1)]';

for (const [what, script, metres] of [
  ["who walks, turns and waves", `ana = person(at=(1, 2, 0), turn=90, ${WALK})`, 1],
  ["who sits down and gets up for a walk", 'ana = person(moves=[("sit", 0.1), ("walk", (1, 0, 0))])', 1],
  ["who talks with a smile and then listens", 'ana = person(smile=0.6, turn=30, moves=[("talk", 1), ("listen", 0.8)])', 1],
  ["who sits, looks to a side and talks", 'ana = person(turn=30, moves=[("sit", 0.1), ("look", (1, 0.4, 1.2)), ("talk", 0.4)])', 1],
  ["who reaches with one hand and waves with the other", 'ana = person(turn=30, moves=[("reach", (0.05, -0.45, 1.1)), ("wave", 1)])', 1],
  ["who is also carried, in centimetres", `units("cm")\nana = person(moves=[("walk", (90, 0, 0))]) | scale(1.2) | move(animate(0, 40, seconds=2), 5, 0)`, 0.01],
] as const) {
  test(`the page and three.js show the same of someone ${what}`, async () => {
    const scene = run(script);
    for (const second of [0, 0.75, 1.61]) {
      const [ours, theirs] = [drawn(scene, "ana", second, metres), await played("ana", second)];
      assert.equal(ours.length, theirs.length);
      // Two triangles make a face of four corners, and the file can have the other diagonal of it.
      const near = (p: Vector3, i: number) => Math.min(...theirs.slice(i - (i % 6), i - (i % 6) + 6).map((q) => p.distanceTo(q)));
      const far = ours.reduce((most, p, i) => Math.max(most, near(p, i)), 0);
      assert.ok(far < 1e-4, `second ${second}: ${far} m apart`);
    }
  });
}

test("a cup is in the same place on the page and in three.js while someone carries it, and stands where they put it", async () => {
  const scene = run('cup = cyl(0.04, 0.1, at=(-0.2, -0.34, 0), z0=0.9)\nana = person(moves=[("take", "cup"), ("walk", (0, -1, 0)), ("put", (-0.2, -1.34, 1)), ("stop", 0.5)])');
  const { data, nodes } = scene.moving!;
  const motion = openMotion(data, nodes);
  const at = motion.nodes.indexOf("cup");
  const cup = scene.parts.find(({ name }) => name === "cup")!;
  const { positions } = scene.geometries.find(({ id }) => id === cup.geometry)!;
  const middle = (matrix: Matrix4, points: ArrayLike<number>) => {
    const all = Array.from({ length: points.length / 3 }, (_, i) => new Vector3().fromArray(points, 3 * i).applyMatrix4(matrix));
    return all.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(all.length);
  };
  const file = await new GLTFLoader().parseAsync(session.export("glb").buffer, "");
  const mixer = new AnimationMixer(file.scene);
  mixer.clipAction(file.animations[0]).play();
  const seen: Vector3[] = [];
  for (const second of [0, 0.8, 1.23, 2.5, data.seconds - 0.01]) {
    motion.at(second);
    mixer.setTime(second);
    file.scene.updateMatrixWorld(true);
    const { x, y, z } = middle(new Matrix4().fromArray(motion.matrices, 16 * at), positions);
    const ours = new Vector3(x, z, -y);
    const box = new Box3().setFromObject(file.scene.getObjectByName("cup")!);
    const theirs = box.getCenter(new Vector3());
    assert.ok(ours.distanceTo(theirs) < 1e-3, `second ${second}: ${ours.distanceTo(theirs)} m apart`);
    assert.ok(Math.abs(box.max.y - box.min.y - 0.1) < 1e-4, `second ${second}: it leans`);
    seen.push(theirs);
  }
  // Up is y in the file, and ahead of the person is z.
  assert.ok(seen[0].distanceTo(new Vector3(-0.2, 0.95, 0.34)) < 1e-3 && seen.at(-1)!.distanceTo(new Vector3(-0.2, 1.05, 1.34)) < 3e-3, JSON.stringify(seen));
});

test("the mouth of who talks opens on the page as in the file, and closes to the smile that it had", async () => {
  const scene = run('ana = person(smile=0.6, moves=[("talk", 2)])');
  const [start, during] = [drawn(scene, "ana", 0, 1), drawn(scene, "ana", 1, 1)];
  // Up is y in the file. The chin is the point of the head that goes the furthest from its top.
  const top = start.reduce((most, p, i) => (p.y > start[most].y ? i : most), 0);
  const gone = (i: number) => during[i].distanceTo(during[top]) - start[i].distanceTo(start[top]);
  const chin = start.reduce((most, p, i) => (p.y > 1.45 && gone(i) > gone(most) ? i : most), top);
  const open = (points: Vector3[]) => points[chin].distanceTo(points[top]) - start[chin].distanceTo(start[top]);
  const seconds = [0.5, 0.7, 0.8, 0.9, 1, 1.1, 1.3, 2];
  const page = seconds.map((second) => open(drawn(scene, "ana", second, 1)));
  const file = await Promise.all(seconds.map(async (second) => open(await played("ana", second))));
  for (const [at, second] of seconds.entries()) assert.ok(Math.abs(page[at] - file[at]) < 1e-4, `second ${second}: ${page[at]} and ${file[at]}`);
  assert.ok(Math.max(...page) > 0.004, `${page}`);
  assert.ok(Math.abs(page.at(-1)!) < 1e-5);
});

test("a person at the start is the mesh of the scene, and a wrong second changes nothing for good", () => {
  const scene = run(`ana = person(${WALK})`);
  const [source] = scene.geometries;
  const person: AlchemeshPerson = openPerson(scene.moving!.data.people![0], source);
  person.at(1);
  assert.ok(person.positions.some((value, i) => Math.abs(value - source.positions[i]) > 0.1));
  for (const second of [0, -3]) {
    person.at(second);
    assert.ok(person.positions.every((value, i) => Math.abs(value - source.positions[i]) < 1e-5));
    assert.ok(person.normals.every((value, i) => Math.abs(value - source.normals[i]) < 1e-3));
  }
});

for (const [what, script] of [
  ["who walks, turns and waves", `ana = person(at=(1, 2, 0), turn=90, ${WALK})`],
  ["who sits down and gets up", 'ana = person(moves=[("sit", 0.6), ("walk", (1, 0, 0))])'],
  ["with another body, in centimetres", `units("cm")\nana = person(height=1.92, build=1, chest=1, arms=1, moves=[("wave", 1), ("turn", -170)])`],
] as const) {
  test(`the bones take each point of someone ${what} to where the skin has it`, () => {
    const scene = run(script);
    const [source] = scene.geometries;
    const person = openPerson(scene.moving!.data.people![0], source);
    const size = source.positions.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
    for (const second of [0, 0.37, 1.02, 1.61, scene.moving!.data.seconds, -1, 99]) {
      person.at(second);
      const [positions, normals] = [person.positions.slice(), person.normals.slice()];
      person.at(0.5);
      person.pose(second);
      let [far, bent] = [0, 0];
      for (let vertex = 0; vertex < positions.length / 3; vertex++) {
        const [point, side] = [new Vector3(), new Vector3()];
        for (let i = 0; i < 4; i++) {
          const bone = new Matrix4().fromArray(person.bones, 16 * source.follows![8 * vertex + i]);
          const part = source.follows![8 * vertex + 4 + i] / 255;
          point.addScaledVector(new Vector3().fromArray(person.rest.positions, 3 * vertex).applyMatrix4(bone), part);
          const from = new Vector3().fromArray(person.rest.normals, 3 * vertex).applyMatrix4(bone);
          side.addScaledVector(from.sub(new Vector3().setFromMatrixPosition(bone)), part);
        }
        far = Math.max(far, point.distanceTo(new Vector3().fromArray(positions, 3 * vertex)));
        bent = Math.max(bent, side.distanceTo(new Vector3().fromArray(normals, 3 * vertex)));
      }
      assert.ok(far < 1e-6 * size, `second ${second}: a point is ${far} away`);
      assert.ok(bent < 1e-5, `second ${second}: a normal is ${bent} away`);
    }
  });
}

test("two people who move in other ways are two geometries, also when they start alike", () => {
  const scene = run('ana = person(moves=("wave", 1))\nleo = person(moves=("stop", 1))\nmia = person()');
  assert.equal(new Set(scene.parts.map(({ geometry }) => geometry)).size, 3);
  assert.equal(scene.moving!.data.people!.length, 2);
  assert.equal(scene.geometries.filter(({ follows }) => follows).length, 2);
});
