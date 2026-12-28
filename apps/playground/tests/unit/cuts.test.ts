/** Two keys that are close together are a cut: no frame shows a place between them. A fast move is still smooth. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { DEMOS } from "../../src/demo/demos.ts";
import { cardScript } from "../../src/demo/steps.ts";
import { at, type ScriptCamera } from "../../src/engine/cameras.ts";
import type { Moving } from "../../src/engine/types.ts";
import { Movement } from "../../src/engine/movement.ts";
import { Session } from "../../src/engine/session.ts";

type Point = [x: number, y: number, z: number];
const engine = await loadAlchemesh();
const people = await loadPeople();
const HERE: Point = [0, -9, 1];
const THERE: Point = [6, 5, 3];
/** The frames that a screen and a video can ask for. */
const RATES = [24, 30, 60, 144];

function filmed(eye: string, target = "(0, 0, 0)"): ScriptCamera {
  const session = new Session(engine as never);
  const result = session.run(`units("m")\nball = sphere(0.5)\ncamera(eye=${eye}, target=${target})\n`);
  assert.ok(result.ok, JSON.stringify(result));
  return session.cameras()[0];
}

const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(...Array.from(a, (value, i) => value - b[i]));
const written = (point: Point) => `(${point.join(", ")})`;
const framesOf = (seconds: number) => RATES.flatMap((rate) => Array.from({ length: Math.round(seconds * rate) }, (_, frame) => frame / rate));

for (const [first, second] of [[1.37, 1.38], [1.395, 1.405], [1.4, 1.41], [1.399, 1.4], [1.3995, 1.4005], [1.4, 1.4333], [1.401, 1.434], [1.3668, 1.4001], [1.3995, 1.41], [1.39, 1.4005]])
  test(`a cut from ${first} to ${second} s shows one place or the other in every frame`, () => {
    const camera = filmed(`animate(keys=[(0, ${written(HERE)}), (${first}, ${written(HERE)}), (${second}, ${written(THERE)}), (3, ${written(THERE)})])`);
    for (const time of framesOf(3)) {
      const { eye, turn } = at(camera, time);
      const [here, there] = [apart(eye, HERE), apart(eye, THERE)];
      assert.ok(Math.min(here, there) < 1e-4, `${eye} at ${time} s`);
      // The turn is the one of the same shot.
      assert.ok(apart(turn, at(camera, here < there ? 0 : 3).turn) < 1e-5, `the turn at ${time} s`);
      // A picture of the video is never more than two moments of the engine away from the keys.
      if (time <= first - 1 / 30) assert.ok(here < 1e-4, `too early at ${time} s`);
      if (time >= second + 1 / 30) assert.ok(there < 1e-4, `too late at ${time} s`);
    }
  });

for (const [name, keys] of [
  ["two keys that are close together", `(0, ${written(HERE)}), (1.3769, ${written(HERE)}), (1.3869, ${written(THERE)}), (3, ${written(THERE)})`],
  ["a value that holds", `(0, ${written(HERE)}), (1.3869, ${written(THERE)}), (3, ${written(THERE)})`],
] as const)
  for (const target of ["(0, 0, 0)", "(animate(0, 1, seconds=3), 0, 0)"])
    test(`${name}: the camera cuts at its key, while it looks at ${target}`, () => {
      const camera = filmed(`animate(keys=[${keys}]${name.includes("holds") ? ', ease="hold"' : ""})`, target);
      for (const [time, place] of [[1.3667, HERE], [1.3868, HERE], [1.387, THERE], [1.4, THERE]] as const) assert.ok(apart(at(camera, time).eye, place) < 1e-4, `${at(camera, time).eye} at ${time} s`);
      const turns = [1.3868, 1.387].map((time) => at(camera, time).turn);
      assert.ok(apart(turns[0], turns[1]) > 0.1, "the turn cuts too");
      assert.ok(apart(turns[0], at(camera, 1.38).turn) < 0.01 && apart(turns[1], at(camera, 1.39).turn) < 0.01);
    });

test("a camera that moves in a twentieth of a second moves, wherever it starts", () => {
  for (let step = 0; step < 20; step++) {
    const start = 1 + step / 600;
    const camera = filmed(`animate(keys=[(0, ${written(HERE)}), (${start}, ${written(HERE)}), (${start + 0.05}, ${written(THERE)}), (3, ${written(THERE)})])`);
    const seen = Array.from({ length: 144 }, (_, frame) => at(camera, 1 + frame / 1440).eye[0]).filter((x) => x > 0.5 && x < 5.5);
    assert.ok(seen.length > 30, `it jumps when it starts at ${start} s`);
  }
});

test("a cut where the camera only turns is a cut too", () => {
  const camera = filmed("(0, -9, 1)", "animate(keys=[(0, (-4, 0, 1)), (1.37, (-4, 0, 1)), (1.38, (4, 0, 1)), (3, (4, 0, 1))])");
  const [before, after] = [at(camera, 0).turn, at(camera, 3).turn];
  for (const time of framesOf(3)) assert.ok(Math.min(apart(at(camera, time).turn, before), apart(at(camera, time).turn, after)) < 1e-5, `${time} s`);
});

test("a cut between two shots that move keeps both moves smooth", () => {
  const camera = filmed("animate(keys=[(0, (0, -9, 1)), (1.37, (0.8, -9, 1)), (1.38, (6, 5, 3)), (3, (6, 4, 3))])");
  for (const time of framesOf(3)) {
    const [x, y] = at(camera, time).eye;
    const isFirst = Math.abs(y + 9) < 1e-4 && x > -1e-4 && x < 0.8001;
    const isSecond = Math.abs(x - 6) < 1e-4 && y > 3.9999 && y < 5.0001;
    assert.ok(isFirst || isSecond, `${x}, ${y} at ${time} s`);
    // Away from the cut the move goes on between two moments of the engine.
    if (time < 1.36) assert.ok(Math.abs(x - (0.8 * time) / 1.37) < 1e-4, `${x} at ${time} s`);
  }
});

for (const [first, second] of [[1.37, 1.38], [1.395, 1.405], [1.3995, 1.41], [1.39, 1.4005], [1.4, 1.41]])
  test(`a camera and a part that jump together from ${first} to ${second} s are in the same shot in every frame`, () => {
    // The camera also moves within its shots, and the part waits.
    const jump = `animate(keys=[(0, 0), (${first}, 0), (${second}, 6), (3, 6)])`;
    const { scene, cameras } = played(`units("m")\nx = ${jump}\nslow = animate(0, 0.3, seconds=3)\nball = sphere(0.5) | move(x, 0, 0)\ncamera(eye=(x + slow, -9, 1), target=(x + slow, 0, 0))\n`);
    const movement = new Movement(scene.moving!);
    for (const time of framesOf(3)) {
      const [{ matrix }] = movement.at(time);
      const [part, camera] = [matrix[12], at(cameras[0], time).eye[0]];
      assert.ok(Math.min(Math.abs(part), Math.abs(part - 6)) < 1e-5, `the part is at ${part} at ${time} s`);
      assert.ok(Math.abs(camera - part) < 0.31, `the camera is at ${camera} and the part at ${part} at ${time} s`);
    }
  });

test("a move of a tenth of a second or more is smooth, wherever it starts and with every ease", () => {
  for (const seconds of [0.1, 0.12, 0.15, 0.2, 0.3])
    for (const ease of ["linear", "in", "out", "in_out"])
      for (let phase = 0; phase < 1; phase += 0.125) {
        // It starts and ends still, which is what a cut looks like.
        const start = 1 + phase / 30;
        const t = `animate(keys=[(0, 0), (${start}, 0), (${start + seconds}, 1), (2, 1)])`;
        const part = { linear: t, in: `${t} * ${t}`, out: `${t} * (2 - ${t})`, in_out: `${t} * ${t} * (3 - 2 * ${t})` }[ease];
        const camera = filmed(`(6 * (${part}), -9, 1)`);
        const { seconds: moments, eyes } = camera;
        for (let i = 1; i < moments.length; i++) {
          const half = at(camera, (moments[i - 1] + moments[i]) / 2).eye[0];
          assert.ok(Math.abs(half - (eyes[3 * i - 3] + eyes[3 * i]) / 2) < 1e-4, `${ease} in ${seconds} s from ${start} s, at ${moments[i]} s`);
        }
      }
});

test("a camera that goes along with its target does not stop when a number of the file is rounded", () => {
  const camera = filmed("(-5 + animate(0, 7.3, seconds=3), -9.1, 1.7)", "(animate(0, 7.3, seconds=3) + 0.3, 0.2, 0.4)");
  for (const time of framesOf(3)) assert.ok(Math.abs(at(camera, time).eye[0] - (-5 + (7.3 * time) / 3)) < 1e-4, `${time} s`);
});

test("places that are far apart in time are no cut", () => {
  const camera: ScriptCamera = { name: "a", fov: 50, near: 0.1, far: null, seconds: [0, 1, 2, 3], eyes: [0, 0, 0, 0, 0, 0, 8, 0, 0, 8, 0, 0], turns: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] };
  assert.ok(Math.abs(at(camera, 1.5).eye[0] - 4) < 1e-9);
});

/** The seconds of the moments where a camera on these places would not go straight to the next one. */
function jumpsIn({ seconds, eyes, turns }: Pick<ScriptCamera, "seconds" | "eyes" | "turns">): number[] {
  const camera = { name: "a", fov: 50, near: 0.1, far: null, seconds, eyes, turns };
  return Array.from(seconds).slice(1).filter((second, i) => {
    const [half, before, after] = [(seconds[i] + second) / 2, at(camera, seconds[i]), at(camera, second)].map((place) => (typeof place === "number" ? at(camera, place) : place));
    const sign = before.turn.reduce((sum, value, k) => sum + value * after.turn[k], 0) < 0 ? -1 : 1;
    const sum = before.turn.map((value, k) => value + sign * after.turn[k]);
    const size = Math.hypot(...sum);
    return apart(half.eye, before.eye.map((value, k) => (value + after.eye[k]) / 2)) > 1e-6 || Math.min(apart(half.turn, sum.map((value) => value / size)), apart(half.turn, sum.map((value) => -value / size))) > 1e-6;
  });
}

/** Each part that moves and the whole of each person, as a camera that rides on it. A single bone can be as sudden as a cut, such as a foot that comes down, and its skin has its own player without this rule. */
function* riders({ data }: Moving): Generator<[name: string, rider: Pick<ScriptCamera, "seconds" | "eyes" | "turns">]> {
  const track = (numbers: ArrayLike<number>, moments: number, width: number, first: number, place: number, turn: number) => {
    const read = (from: number, count: number) => Array.from({ length: moments * count }, (_, i) => numbers[first + width * Math.floor(i / count) + from + (i % count)]);
    return { seconds: Array.from({ length: moments }, (_, moment) => moment / 30), eyes: read(place, 3), turns: read(turn, 4) };
  };
  const length = data.places.length / data.nodes.length;
  for (const [node, name] of data.nodes.entries()) yield [name, track(data.places, (length - 3) / 10, 10, node * length + 3, 0, 3)];
  for (const { mesh, bones, numbers } of data.people ?? []) {
    const [first, width] = [12 + 4 * bones, 3 + 4 * bones];
    yield [mesh, track(numbers, (numbers.length - first) / width, width, first, 0, 3)];
  }
}

function played(script: string, files: Record<string, string> = {}) {
  const session = new Session(engine as never);
  session.people = people;
  for (const [name, text] of Object.entries(files)) session.give(name, new TextEncoder().encode(text));
  const scene = session.run(script);
  assert.ok(scene.ok, JSON.stringify(scene).slice(0, 300));
  return { scene, cameras: session.cameras() };
}

test("only the demo that is filmed in shots has cuts, and nothing that moves in the others is taken for one", async () => {
  let watched = 0;
  for (const { id, load } of DEMOS) {
    const { demo } = await load();
    const { scene, cameras } = played(cardScript(demo), demo.files);
    // The conversation is filmed in three shots, and comes back to the first one.
    const cuts = id === "filmed-talk" ? [4.668, 7.502, 10.835] : undefined;
    assert.deepEqual(scene.moving?.data.cuts?.seconds, cuts, id);
    if (!cuts) for (const camera of cameras) assert.deepEqual(jumpsIn(camera), [], `${id}: ${camera.name}`);
    for (const [name, rider] of scene.moving ? riders(scene.moving) : []) {
      watched++;
      assert.deepEqual(jumpsIn(rider), [], `${id}: ${name}`);
    }
  }
  assert.ok(watched > 10, `only ${watched} things move`);
});

const POSES = ["cheer", "crouch", "kneel", "point", "run", "sit", "stand", "talk", "think"].map((pose) => `("${pose}", 0.4)`).join(", ");
for (const [name, moves] of [
  ["walks, turns and stops", '("walk", (2, -1, 0)), ("turn", 90), ("walk", (0, 0, 0)), ("turn", -170), ("stop", 0.5)'],
  ["looks, reaches, waves, talks and listens", '("look", (1, -3, 1.6)), ("reach", (0.3, -0.4, 1.1)), ("wave", 1.5), ("talk", 2), ("listen", 2)'],
  ["takes every pose", POSES],
] as const)
  test(`someone who ${name} is never taken for a cut`, () => {
    const { scene } = played(`units("m")\nana = person(moves=[${moves}])\n`);
    assert.equal("cuts" in scene.moving!.data, false);
    const all = [...riders(scene.moving!)];
    assert.ok(all.length > 0);
    for (const [name, rider] of all) assert.deepEqual(jumpsIn(rider), [], name);
  });
