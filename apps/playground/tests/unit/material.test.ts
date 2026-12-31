/** The choice of a material: what the list has, and what each choice writes. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Vec3 } from "../../src/engine/types.ts";
import { edit } from "../../src/language/change.ts";
import { KINDS, materialNamed } from "../../src/language/material.ts";

const GRAY: Vec3 = [0.5, 0.5, 0.5];
const choose = (script: string, name: string | null, color = GRAY, on?: { faces: string; step?: number }) => edit(script, "a", { kind: "color", color, name, ...(on && { on }) } as never);

test("the list has each material that the engine knows, once, by all of its names", () => {
  const source = readFileSync(new URL("../../../../crates/alchemesh-core/src/look.rs", import.meta.url), "utf8");
  const known = [...source.matchAll(/^ {4}Known\(&\[([^\]]+)\]/gm)].map(([, names]) => [...names.matchAll(/"([^"]+)"/g)].map(([, name]) => name));
  assert.ok(known.length > 20);
  const listed = Object.values(KINDS).flat();
  assert.equal(listed.length, known.length);
  for (const names of known) assert.equal(new Set(names.map(materialNamed)).size, 1, names.join());
  assert.deepEqual(new Set(known.map(([name]) => materialNamed(name))), new Set(listed.map(([name]) => name)));
});

test("a name is known as the engine reads it, and a label is not", () => {
  assert.equal(materialNamed("Brushed_Steel"), "Brushed steel");
  assert.equal(materialNamed("wood"), "Oak");
  for (const label of ["seat", "rgb_0.10_0.20_0.30", "", "oak table"]) assert.equal(materialNamed(label), null);
});

test("a choice takes the place of the material of the whole part, with all that was written there", () => {
  assert.equal(choose("a = box(1, 1, 1)", "oak"), 'a = box(1, 1, 1) | mat("oak")');
  assert.equal(choose('a = box(1, 1, 1) | mat("oak", color=(1, 0, 0), roughness=0.3) | move(1, 0, 0)', "marble"), 'a = box(1, 1, 1) | mat("marble") | move(1, 0, 0)');
  assert.equal(choose("a = box(1, 1, 1)\n  | color(1, 0, 0)  # red\n", "brushed steel"), 'a = box(1, 1, 1)\n  | mat("brushed steel")  # red\n');
});

test("no material leaves the color that the part shows", () => {
  assert.equal(choose('a = box(1, 1, 1) | mat("oak")', null, [0.796, 0.592, 0.373]), "a = box(1, 1, 1) | color(0.796, 0.592, 0.373)");
});

test("a side gets a material as it gets a color, and the rest keeps its own", () => {
  const script = 'a = box(1, 1, 1) | mat("oak") | color(1, 0, 0, faces=top)';
  assert.equal(choose(script, "marble"), 'a = box(1, 1, 1) | mat("marble") | color(1, 0, 0, faces=top)');
  assert.equal(choose(script, "marble", GRAY, { faces: "top" }), 'a = box(1, 1, 1) | mat("oak") | mat("marble", faces=top)');
  assert.equal(choose(script, "marble", GRAY, { faces: "top", step: 2 }), 'a = box(1, 1, 1) | mat("oak") | mat("marble", faces=top)');
  assert.equal(choose('a = box(1, 1, 1) | mat("oak")', null, GRAY, { faces: "top" }), 'a = box(1, 1, 1) | mat("oak") | color(0.5, 0.5, 0.5, faces=top)');
  assert.equal(choose('a = box(1, 1, 1) | color(1, 0, 0, tag="lid")', "oak", GRAY, { faces: '"lid"', step: 1 }), 'a = box(1, 1, 1) | mat("oak", tag="lid")');
});
