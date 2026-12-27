// People in a scene of the npm package: the engine asks for a body, and the small module makes it.
import assert from "node:assert/strict";
import { loadAlchemesh } from "alchemesh";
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

// A mistake is an error of the script, with its line.
assert.throws(() => run('\nana = person(pose="sitting")'), /line 2: .*'sitting'.*stand, sit/);
await assert.rejects(loadPeople({ body: new Uint8Array(100) }), /person/);
session.free();
console.log("OK: people");
