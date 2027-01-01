/** An image on a part is a few words in its statement. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";
import { edit } from "../../src/language/change.ts";
import { copiedFrom, imageOn, paintImage } from "../../src/language/image.ts";

const BRICK = { file: "brick.png", size: [3.6, 3.6] } as const;
const put = (script: string, part = "wall", image: Parameters<typeof paintImage>[2] = BRICK) => paintImage(script, part, image);

test("a part without a material gets the size of the image and a material with its name", () => {
  assert.equal(put("wall = box(3.6, 0.12, 2.7)\n"), 'wall = box(3.6, 0.12, 2.7) | box_uv(size=3.6) | mat("brick", texture="brick.png", roughness=0.9)\n');
  // An image that is not square keeps its proportion.
  assert.match(put("wall = box(2, 1, 1)", "wall", { file: "Meu rótulo.png", size: [2, 1.5] })!, /\| box_uv\(size=\(2, 1\.5\)\) \| mat\("Meu rótulo", texture="Meu rótulo\.png"/);
});

test("the material of the part keeps its name and its numbers, and loses the colour that would tint the image", () => {
  assert.equal(
    put('wall = box(1, 1, 1) | mat("old", color=(1, 0, 0), roughness=0.2)'),
    'wall = box(1, 1, 1) | box_uv(size=3.6) | mat("old", texture="brick.png", roughness=0.2)',
  );
  assert.equal(put('wall = box(1, 1, 1) | mat("old", (1, 0, 0), 0.5, 0.2)'), 'wall = box(1, 1, 1) | box_uv(size=3.6) | mat("old", (1, 1, 1), 0.5, 0.2, texture="brick.png")');
  assert.equal(put('wall = box(1, 1, 1) | mat("old", roughness=0.2)'), 'wall = box(1, 1, 1) | box_uv(size=3.6) | mat("old", roughness=0.2, texture="brick.png")');
  // The colour can be a variable, and this one has the name of the argument.
  for (const color of ["color=color", "color = color", "color=(color, 0, 0)", "color=color * 0.5"]) {
    assert.equal(put(`wall = box(1, 1, 1) | mat("old", ${color}, roughness=0.2)`), 'wall = box(1, 1, 1) | box_uv(size=3.6) | mat("old", texture="brick.png", roughness=0.2)');
  }
  // `color` has no place for an image.
  assert.equal(put("wall = box(1, 1, 1) | color(1, 0, 0)"), 'wall = box(1, 1, 1) | box_uv(size=3.6) | mat("brick", texture="brick.png", roughness=0.9)');
});

test("the steps after the material still come before the size, so that it is a size in the scene", () => {
  assert.equal(
    put('wall = box(1, 1, 1)\n  | mat("old", color=(1, 0, 0))\n  | scale(2)\n'),
    'wall = box(1, 1, 1)\n  | mat("old", texture="brick.png")\n  | scale(2)\n  | box_uv(size=3.6)\n',
  );
});

test("another image takes the place of the one before", () => {
  const first = put("wall = box(3.6, 0.12, 2.7)")!;
  const second = put(first, "wall", { file: "oak.jpg", size: [3.6, 1.8] })!;
  assert.equal(second, 'wall = box(3.6, 0.12, 2.7) | box_uv(size=(3.6, 1.8)) | mat("brick", texture="oak.jpg", roughness=0.9)');
});

test("coordinates that somebody chose stay", () => {
  assert.equal(put("wall = cyl(1, 2) | unwrap()"), 'wall = cyl(1, 2) | unwrap() | mat("brick", texture="brick.png", roughness=0.9)');
  assert.equal(put("wall = box(1, 1, 1) | box_uv(scale=2)"), 'wall = box(1, 1, 1) | box_uv(size=3.6) | mat("brick", texture="brick.png", roughness=0.9)');
});

const LABEL = { file: "label.png", size: [2, 1], label: true } as const;
// One green pixel and a clear one with magenta underneath.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGNg+M/w/z/DfwYAEfcD/UKIBg0AAAAASUVORK5CYII=", "base64");
const engine = await loadAlchemesh();
function surface(script: string) {
  const session = new Session(engine as never);
  session.give(LABEL.file, PNG);
  const scene = session.run(script);
  assert.ok(scene.ok, script);
  const [{ materials, groups }] = scene.geometries;
  return { ...materials[groups[0].material], pixels: scene.images[0]?.bytes };
}

for (const material of ['mat("glass")', 'mat("old", color=(1,0,0), alpha=0.5, transmission=0.9)', 'mat("film", opacity=0.4)', 'mat("film", (1,0,0,0.5))']) {
  test(`a clear label keeps the transparency of ${material}`, () => {
    const start = `wall = box(2, 0.2, 1) | ${material}`;
    const before = surface(start);
    const after = surface(put(start, "wall", LABEL)!);
    assert.equal(after.opacity, before.opacity);
    assert.equal(after.transmission, before.transmission);
    if (before.transmission) assert.equal(after.roughness, before.roughness);
    assert.deepEqual(Buffer.from(after.pixels), PNG);
  });
}

test("a glowing sign still glows under a clear label", () => {
  const start = 'wall = box(2, 0.2, 1) | mat("sign", color=(0.2,0.2,0.2), emissive=(1,0,0), double_sided=true)';
  const before = surface(start);
  const after = surface(put(start, "wall", LABEL)!);
  assert.ok(before.emissive.some((channel) => channel > 0));
  assert.deepEqual(after.emissive, before.emissive);
  assert.equal(after.doubleSided, before.doubleSided);
});

test("a label over paint keeps the chosen unwrap or resizes the existing box projection", () => {
  const start = 'wall = cyl(1,2) | mat("paint", color=(1,0,0))';
  const label = 'mat("label", texture="label.png", roughness=0.9)';
  assert.equal(put(`${start} | unwrap()`, "wall", LABEL), `${start} | ${label} | unwrap()`);
  assert.equal(put(`${start} | box_uv(size=3)`, "wall", LABEL), `${start} | ${label} | box_uv(size=(2, 1))`);
  assert.equal(put('wall = cyl(1,2) | mat("brick") | unwrap()', "wall", LABEL), `wall = cyl(1,2) | mat("brick") | ${label} | unwrap()`);
  assert.equal(put('kind = "brick"\nwall = box(1,1,1) | mat(kind)', "wall", LABEL), `kind = "brick"\nwall = box(1,1,1) | mat(kind) | ${label} | box_uv(size=(2, 1))`);
  assert.equal(put(`${start} | color(0,0,1, faces=top) | move(1,0,0)`, "wall", LABEL), `${start} | ${label} | color(0,0,1, faces=top) | move(1,0,0) | box_uv(size=(2, 1))`);
  const red = put("wall = cyl(1,2) | color(1,0,0) | unwrap()", "wall", LABEL)!;
  assert.deepEqual(surface(put(`${start} | unwrap()`, "wall", LABEL)!).pixels, surface(red).pixels);
});

test("an image on one face leaves the rest of the part, and the next one on that face takes its place", () => {
  const label = { file: "label.png", size: [1, 1], faces: "front" } as const;
  const start = 'wall = box(1, 1, 1) | mat("old", color=(1, 0, 0))';
  const once = put(start, "wall", label)!;
  assert.equal(once, `${start} | box_uv(rect=(0, 0, 1, 1), faces="front") | mat("label", texture="label.png", roughness=0.9, faces="front")`);
  assert.equal(put(once, "wall", { ...label, file: "other.png" }), once.replace("label.png", "other.png"));
  // The whole part gets one later, and the label is still on top.
  assert.equal(put(once), 'wall = box(1, 1, 1) | box_uv(size=3.6) | mat("old", texture="brick.png") | box_uv(rect=(0, 0, 1, 1), faces="front") | mat("label", texture="label.png", roughness=0.9, faces="front")');
});

test("the panel knows the image of the part and its width, and one number changes both sides", () => {
  const script = put("wall = box(2, 1, 1)", "wall", { file: "label.png", size: [2, 1.5] })!;
  assert.deepEqual(imageOn(script, "wall"), { file: "label.png", width: 2 });
  assert.match(edit(script, "wall", { kind: "image", width: 1 })!, /box_uv\(size=\(1, 0\.75\)\)/);
  assert.match(edit(put("wall = box(2, 1, 1)")!, "wall", { kind: "image", width: 0.9 })!, /box_uv\(size=0\.9\)/);
  // Nobody can say how wide it is when the script calculates it.
  assert.deepEqual(imageOn('wall = box(1, 1, 1) | box_uv(size=w) | mat("a", texture="a.png")', "wall"), { file: "a.png", width: null });
  assert.equal(imageOn("wall = box(1, 1, 1)", "wall"), null);
});

test("a part that no statement makes says so", () => {
  assert.equal(put("wall = box(1, 1, 1)", "post"), null);
});

test("copies get the image from the part that they are made from", () => {
  assert.equal(copiedFrom('_leg = box(1, 1, 1)\ninst(_leg, at=[(0, 0, 0), (2, 0, 0)])', "leg"), "_leg");
  assert.equal(copiedFrom('leg = box(1, 1, 1)\n# inst(_other)\nfeet = inst(leg, at=[(3, 0, 0)], name="foot")', "foot"), "leg");
  // What the call paints comes after the image, and would hide it.
  assert.equal(copiedFrom('_leg = box(1, 1, 1)\ninst(_leg | color(1, 0, 0), at=[(0, 0, 0)], name="leg")', "leg"), null);
  assert.equal(copiedFrom("leg = box(1, 1, 1)", "leg"), null);
});
