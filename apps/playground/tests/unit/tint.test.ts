/** What a colour changes in a scene, which the engine says once so that the view can paint every tone by itself. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Material, Vec3 } from "../../src/engine/types.ts";
import { toShow } from "../../src/studio/materials.ts";
import { Materials } from "../../src/viewer/materials.ts";

const engine = await loadAlchemesh();
const MAGENTA: Vec3 = [1, 0, 1];
const open = (script: string) => {
  const session = new Session(engine as never);
  const scene = session.run(script);
  assert.ok(scene.ok);
  return { session, scene };
};

test("the trial of a colour says which parts change, and the scene of the script is still there after it", () => {
  const script = 'units("mm")\nrod = cyl(5, 20) | color(0.2, 0.2, 0.2)\nrow = rod | move(30, 0, 0)\nfoot = box(4, 4, 4)\n';
  const { session } = open(script);
  const before = session.export("glb");
  const tint = session.tint(script.replace("0.2, 0.2, 0.2", "1, 0, 1"));
  assert.ok(tint !== "scene");
  assert.deepEqual(tint.parts.map(({ name }) => name).toSorted(), ["rod", "row"]);
  for (const { geometry } of tint.parts) assert.deepEqual(tint.geometries.find(({ id }) => id === geometry)!.materials.map(({ color }) => color), [MAGENTA]);
  assert.deepEqual(session.export("glb"), before);
  assert.match(session.check("rod"), /rod/);
});

test("wood and brick are one material each in the panel, in the colour that the person gave", () => {
  for (const [step, name] of [['mat("oak", color=(1, 0, 1))', "oak"], ['mat("brick", color=(1, 0, 1))', "brick"]]) {
    const { scene } = open(`p = box(2, 1, 1) | ${step}`);
    const [{ materials }] = scene.geometries;
    assert.deepEqual(toShow(materials).map(({ name, color }) => ({ name, color })), [{ name, color: MAGENTA }]);
  }
});

test("another tone of a wood needs no new scene, because its image has no colour", () => {
  const script = 'p = box(2, 1, 1) | mat("oak", color=(0.5, 0.4, 0.3))';
  const { session } = open(script);
  const tint = session.tint(script.replace("0.5, 0.4, 0.3", "1, 0, 1"));
  assert.ok(tint !== "scene");
  assert.deepEqual(toShow(tint.geometries[0].materials).map(({ color }) => color), [MAGENTA]);
});

test("a script that makes other parts, or does not run, is no trial of a colour", () => {
  const script = 'units("mm")\nrod = cyl(5, 20)\n';
  const { session } = open(script);
  const before = session.export("glb");
  assert.equal(session.tint(`${script}foot = box(1, 1, 1)\n`), "scene");
  assert.equal(session.tint(`${script}foot = nothing(1)\n`), "scene");
  assert.deepEqual(session.export("glb"), before);
});

test("a material that no scene has any more is given back", () => {
  const materials = new Materials(() => {});
  const tone = (i: number): Material => ({ name: "paint", color: [i / 100, 0, 0], opacity: 1, blends: false, cutoff: null, metallic: 0, roughness: 0.5, emissive: [0, 0, 0], transmission: 0, ior: 1.5, doubleSided: false, image: null, glow: null });
  const given = new Set<number>();
  for (let i = 0; i < 30; i++) {
    const material = materials.get(tone(i), "material", false);
    material.addEventListener("dispose", () => given.add(i));
    materials.take([], [tone(i)]);
  }
  // The last scene, and the one before it, which an undo brings back.
  assert.deepEqual([...given], Array.from({ length: 28 }, (_, i) => i));
});
