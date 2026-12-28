/** The skin of someone who moves, before the graphics card draws it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Box3, BufferGeometry, Vector3 } from "three";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { openPerson } from "../../../../lib/motion.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Scene } from "../../src/engine/types.ts";
import { Skin } from "../../src/viewer/skin.ts";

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
      const box = mesh.boundingBox!;
      const sides = [exact.min.clone().sub(mesh.boundingBox!.min), exact.max.clone().sub(mesh.boundingBox!.max)];
      const beside = Math.max(...sides.flatMap((side) => side.toArray().map(Math.abs)));
      worst = Math.max(worst, beside / exact.getSize(new Vector3()).z);
    }
    // A centimetre for someone of 1.7 m
    assert.ok(worst < 0.006, `${worst} of their height beside it`);
    skin.bend(0);
    assert.deepEqual(mesh.boundingBox, new Box3().setFromArray(source.positions), "at the start it is exact");
  });
}
