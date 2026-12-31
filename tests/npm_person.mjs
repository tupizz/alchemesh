// People in a scene of the npm package: the engine asks for a body, and the small module makes it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { crc32 } from "node:zlib";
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

// Somebody without a body, a face or hair of their own is the same to the last bit as before people had them.
// These sums are of the module, which counts the same on every computer. A native build does not.
for (const [asked, size, sum] of [
  ["height=1.7;pose=stand", 1_053_682, 0xb66f1c09],
  ["height=1.7;pose=crouch", 1_053_682, 0xcfd53ef5],
  ["height=1.7;pose=kneel", 1_053_682, 0x29ff778b],
  ["height=1.7;pose=wave", 1_053_682, 0x6db159cf],
  ["height=1.7;pose=point", 1_053_682, 0x06620d27],
  ["height=1.7;pose=think", 1_053_682, 0xa9e104e1],
  ["height=1.7;pose=cheer", 1_053_682, 0x788e44f8],
  ["height=1.7;pose=walk", 1_053_682, 0x9b7a66d4],
  ["height=1.7;pose=run", 1_053_682, 0x6a68b5c6],
  // The palms of who sits came down to the thighs after that.
  ["height=1.85;pose=sit;frown=0.6", 1_053_682, 0x663cf6d8],
  ["height=1.6;pose=stand;left_hand=0.3 -0.4 1.1", 1_053_682, 0x00abf4d3],
  ["height=1.7;pose=stand;moves=walk 1 -1,wave 1", 1_530_189, 0x1f813998],
  ["height=1.7;pose=stand;moves=turn 200,talk 1,listen 1", 1_605_482, 0x5faee0ce],
  ["height=1.7;pose=stand;moves=reach 0.25 -0.4 1.15,wave 1,reach -0.2 -2 1.4", 1_473_362, 0xbf441f54],
  ["height=1.7;pose=stand;moves=take -0.2 -0.34 0.95 0.04 cup,walk 0 -1,put -0.2 -1.34 0.95 0.04", 1_587_133, 0xe65e04b3],
]) {
  const answer = people.make(`person:${asked}`);
  assert.deepEqual([answer.length, crc32(answer)], [size, sum], asked);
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
  const points = (text) => people.during(session, () => session.points(text, "ana").points);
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

// Someone who sits down is as high at the end as someone who only sits, over a seat behind their feet.
{
  const { motion } = run('ana = person(moves=[("stop", 0.2), ("sit", 0.5)])');
  const [data] = motion.people;
  const person = openPerson(data, session.mesh(data.mesh));
  const top = (second) => (person.at(second), person.positions.reduce((most, value, i) => (i % 3 === 2 ? Math.max(most, value) : most), 0));
  const still = run('ana = person(pose="sit")').parts.ana;
  assert.ok(Math.abs(top(0) - 1.7) < 0.02 && Math.abs(top(motion.seconds) - still.bbox_max[2]) < 0.002, `${top(0)} ${top(motion.seconds)}`);
}

// The module has a memory of its own making. After many people of all sizes it is as small as after a few, and
// the first one is the same to the last bit.
{
  const files = ["../wasm/alchemesh-person.wasm", "../assets/person/person.bin"].map((file) => readFile(new URL(file, import.meta.url)));
  const [module, pack] = await Promise.all(files);
  const { person_question, person_make, person_answer, person_answer_len, person_open, memory } = (await WebAssembly.instantiate(module)).instance.exports;
  const send = (bytes) => {
    const start = person_question(bytes.length);
    new Uint8Array(memory.buffer, start, bytes.length).set(bytes);
  };
  const make = (asked) => (send(Buffer.from(asked)), person_make(), crc32(new Uint8Array(memory.buffer, person_answer(), person_answer_len())));
  send(pack);
  assert.equal(person_open(), 1);
  const first = make("height=1.7;pose=stand");
  for (let i = 0; i < 40; i++) make(`height=${1.45 + (i % 9) * 0.06};pose=stand${i % 3 ? `;moves=walk ${1 + (i % 7)} -1,turn 1.2,wave 2` : ""}`);
  assert.equal(make("height=1.7;pose=stand"), first);
  assert.ok(memory.buffer.byteLength < 32 * 2 ** 20, `${memory.buffer.byteLength} bytes`);
}

// A mistake is an error of the script, with its line.
assert.throws(() => run('\nana = person(pose="sitting")'), /line 2: .*'sitting'.*stand, sit/);
assert.throws(() => run('\nana = person(moves=("sitting", 1))'), /line 2: .*'sitting'.*sit.*turn/);
await assert.rejects(loadPeople({ body: new Uint8Array(100) }), /person/);
session.free();
console.log("OK: people");
