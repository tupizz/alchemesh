// People in a scene of the npm package: the engine asks for a body, and the small module makes it.
import assert from "node:assert/strict";
import { loadAlchemesh } from "alchemesh";
import { openPerson } from "alchemesh/motion";
import { loadPeople, personIn } from "alchemesh/person";

const [engine, people] = await Promise.all([loadAlchemesh(), loadPeople()]);
const session = engine.createSession();
const run = (script) => people.during(session, () => session.run(script));

// Without the module the engine says what it needs and where to get it.
{
  const alone = engine.createSession();
  assert.throws(() => alone.run('ana = person(pose="sit")'), (error) => personIn(error) === "person:height=1.7;pose=sit" && /alchemesh\/person/.test(error.message));
  alone.free();
}

// Two people and a bench, and the bodies are where the script says.
{
  const { parts, nodes } = run('bench = box(1.6, 0.4, 0.42, z0=0)\nana = person(pose="sit", at=(-0.4, 0, 0))\nleo = person(pose="wave", height=1.85, smile=0.7, at=(1.5, 0, 0))');
  assert.deepEqual(nodes.map(({ name }) => name), ["ana", "bench", "leo"]);
  assert.ok(Math.abs(parts.leo.bbox_max[2] - 1.85) < 0.45 && parts.ana.bbox_max[2] < 1.4);
  assert.equal(parts.ana.watertight, true);
  assert.deepEqual([...session.exportSceneBytes("glb").subarray(0, 4)], [...Buffer.from("glTF")]);
}

// A slider makes many people, and only the bytes of the last ones stay.
{
  for (let i = 0; i <= 30; i++) run(`ana = person(smile=${i / 30})`);
  assert.match(session.eval("ana = person(smile=1)").text, /ana/);
}

// Someone who walks to a point of the scene is there at the end, and stands on the floor all the way.
{
  const { motion, nodes } = run('units("m")\nana = person(at=(1, 0, 0), turn=90, moves=[("walk", (1, -2, 0)), ("wave", 1)])\nleo = person()');
  assert.equal(motion.people.length, 1);
  const [data] = motion.people;
  assert.equal(nodes.find(({ mesh }) => mesh === data.mesh).name, "ana");
  const person = openPerson(data, session.mesh(data.mesh));
  const { matrix } = nodes.find(({ name }) => name === "ana");
  for (const [second, x, y] of [[0, 1, 0], [motion.seconds, 1, -2]]) {
    person.at(second);
    const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (let i = 0; i < person.positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const value = matrix[k] * person.positions[i] + matrix[k + 4] * person.positions[i + 1] + matrix[k + 8] * person.positions[i + 2] + matrix[k + 12];
        [min[k], max[k]] = [Math.min(min[k], value), Math.max(max[k], value)];
      }
    }
    assert.ok(Math.abs((min[0] + max[0]) / 2 - x) < 0.12 && Math.abs((min[1] + max[1]) / 2 - y) < 0.12, `${second}: ${min} ${max}`);
    assert.ok(Math.abs(min[2]) < 0.005 && Math.abs(max[2] - 1.7) < 0.02, `${second}: ${min} ${max}`);
  }
}

// A page drags a hand of someone who stands elsewhere: the place is of the scene, and the script gets it from the person.
{
  const script = 'units("cm")\nana = person(turn=90, at=(100, 0, 0))';
  const points = (text) => people.during(session, () => session.points(text, "ana"));
  const drag = (text, at) => people.during(session, () => session.edit(text, "ana", { point: "left_hand", at }));
  // At rest their left hand is to their left, which is now the far side.
  assert.ok(points(script).left_hand[1] > 15 && Object.keys(points(script)).length === 6);
  const near = drag(script, [140, 30, 110]);
  assert.match(near.script, /left_hand=\(0\.3, -0\.4, 1\.1\)/);
  assert.equal(near.far, undefined);
  points(near.script).left_hand.forEach((value, k) => assert.ok(Math.abs(value - [140, 30, 110][k]) < 1));
  const far = drag(near.script, [400, 30, 110]);
  assert.equal(far.far, true);
  assert.ok(points(far.script).left_hand[0] < 200);
  assert.throws(() => people.during(session, () => session.points("ana = box(1, 1, 1)", "ana")), /not a person/);
}

// A mistake is an error of the script, with its line.
assert.throws(() => run('\nana = person(pose="sitting")'), /line 2: .*'sitting'.*stand, sit/);
await assert.rejects(loadPeople({ body: new Uint8Array(100) }), /person/);
session.free();
console.log("OK: people");
