/** The file for a 3D printer with the parts in place is the one of before: nothing is laid flat for it, and what the page says about it can fail alone. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AlchemeshSession, loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";

const SCRIPT = 'units("mm")\nboard = box(180, 90, 4) | rot(90, 0, 0)\npost = box(10, 10, 300)\n';

async function scene(): Promise<Session> {
  const session = new Session((await loadAlchemesh()) as never);
  assert.ok(session.run(SCRIPT).ok);
  return session;
}

/** Takes a word away from the engine while something runs. */
function without<T>(word: "laidFlat" | "largerThanBed" | "facetedInStep", run: () => T): T {
  const kept = AlchemeshSession.prototype[word];
  AlchemeshSession.prototype[word] = () => {
    throw new RangeError(`no memory for ${word}`);
  };
  try {
    return run();
  } finally {
    AlchemeshSession.prototype[word] = kept as never;
  }
}

test("the parts in place need no scene that is laid flat, and the sentence about the large one is there", async () => {
  const session = await scene();
  const before = session.export("3mf");

  const { bytes, warning } = without("laidFlat", () => session.print([], false));

  assert.deepEqual(bytes, before);
  assert.equal(warning, "post is larger than a common bed (220 x 220 mm)");
  assert.equal(without("laidFlat", () => session.print(["post"], false)).warning, null);
});

test("a problem with the sentence takes neither file away", async () => {
  const session = await scene();
  const whole = [true, false].map((isFlat) => session.print([], isFlat).bytes);

  const files = [true, false].map((isFlat) => without("largerThanBed", () => session.print([], isFlat)));

  assert.deepEqual(files.map(({ bytes }) => bytes), whole);
  assert.deepEqual(files.map(({ warning }) => warning), [null, null]);
});

test("the file for CAD comes with the names of the parts that are flat facets in it", async () => {
  const session = new Session((await loadAlchemesh()) as never);
  assert.ok(session.run('units("mm")\nbody = box(20, 20, 20) | bevel(all, 2, segs=8)\npin = cyl(5, 20, at=(40, 0, 0))\n').ok);

  const { bytes, warning } = session.step([]);

  assert.deepEqual(bytes, session.export("step"));
  assert.equal(warning, "The STEP file has flat facets in place of round faces of body");
  assert.equal(session.step(["body"]).warning, null);
  const untold = without("facetedInStep", () => session.step([]));
  assert.deepEqual([untold.bytes, untold.warning], [bytes, null]);
});

test("both 3MF placements say which visible finish is lost, alongside the bed size", async () => {
  const session = new Session((await loadAlchemesh()) as never);
  assert.ok(session.run(SCRIPT + 'sign = box(20,10,5) | mat("red", metallic=1, roughness=0.2, emissive=(1,0,0))').ok);
  for (const flat of [true, false]) {
    const { warning } = session.print([], flat);
    assert.match(warning!, /post is larger/);
    assert.match(warning!, /3MF omits metal, roughness and glow for sign/);
    assert.equal(session.print(["post", "sign"], flat).warning, null);
    assert.match(session.print(["post"], flat).warning!, /^3MF omits/);
  }
});

test("roughness alone needs no note when printing, even beside a metal part", async () => {
  const session = new Session((await loadAlchemesh()) as never);
  assert.ok(session.run('units("mm")\ncard = box(20,10,1) | mat("paper")\npin = cyl(1,5,at=(15,0,0)) | mat("brass")').ok);
  assert.equal(session.print(["pin"], false).warning, null);
  assert.equal(session.print([], true).warning, session.print(["card"], true).warning);
  assert.match(session.print([], true).warning!, /metal.*pin/);
});
