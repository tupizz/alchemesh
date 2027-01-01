/** An image on a part is a few words in its statement. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Picture } from "../e2e/picture.ts";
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
// The same image at 64 by 64, to sample away from the transition and repeating edge.
const HALF = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAZUlEQVR4nO3QAQkAAAjAsPcvrTFEGA9wWM1tx/sCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/gMsQ4jh0pheIrEAAAAASUVORK5CYII=", "base64");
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
    if (before.transmission) {
      assert.equal(after.roughness, before.roughness);
      const picture = Picture.read(Buffer.from(after.pixels));
      assert.deepEqual(picture.point(0, 0), [0, 255, 0, 255]);
      assert.deepEqual(picture.point(1, 0), material === 'mat("glass")' ? [238, 246, 244, 255] : [255, 0, 0, 255]);
    } else {
      assert.deepEqual(Buffer.from(after.pixels), PNG);
    }
  });
}

for (const step of ["color(1,0,0,0.5)", 'mat("film",color="#ff000080")', 'mat("film",color=paint)', 'mat(kind)']) {
  test(`a label uses the evaluated finish of ${step}`, () => {
    const start = `kind = "glass"\npaint = (1,0,0,0.5)\nwall = box(2,1,1) | ${step}`;
    const before = surface(start);
    const labeled = put(start, "wall", LABEL)!;
    for (const script of [labeled, edit(labeled, "wall", { kind: "color", color: [0, 0, 1] })!]) {
      const after = surface(script);
      assert.equal(after.opacity, before.opacity, script);
      assert.equal(after.transmission, before.transmission, script);
      if (before.transmission) {
        const picture = Picture.read(Buffer.from(after.pixels));
        assert.deepEqual(picture.point(1, 0), script === labeled ? [238, 246, 244, 255] : [0, 0, 255, 255]);
      } else {
        assert.deepEqual(Buffer.from(after.pixels), PNG);
      }
    }
  });
}

function labeledFace(script: string) {
  const session = new Session(engine as never);
  session.give(LABEL.file, PNG);
  session.give("old.png", PNG);
  const scene = session.run(put(script, "wall", { ...LABEL, faces: "front" })!);
  assert.ok(scene.ok, script);
  const bytes = Buffer.from(session.export("glb"));
  const end = 20 + bytes.readUInt32LE(12);
  const { meshes, materials, textures, images, bufferViews, accessors } = JSON.parse(bytes.toString("utf8", 20, end));
  const front = meshes[0].primitives.find(({ indices }: { indices: number }) => accessors[indices].count === 6);
  assert.ok(front && front.attributes.TEXCOORD_0 !== undefined, script);
  const mat = materials[front.material];
  const picture = (texture: { index: number }) => {
    const image = images[textures[texture.index].source];
    const { byteOffset, byteLength } = bufferViews[image.bufferView];
    return Picture.read(bytes.subarray(end + 8 + byteOffset, end + 8 + byteOffset + byteLength));
  };
  return { mat, pixels: picture(mat.pbrMetallicRoughness.baseColorTexture), picture };
}

test("the chosen face keeps its own glass in the download", () => {
  const { mat, pixels, picture } = labeledFace('wall = box(2,1,1) | mat("steel") | mat("glass", faces=front)');
  assert.deepEqual(pixels.point(0, 0), [0, 255, 0, 255]);
  assert.deepEqual(pixels.point(1, 0), [238, 246, 244, 255]);
  assert.equal(mat.extensions?.KHR_materials_transmission?.transmissionFactor, 0.9);
  const light = mat.extensions.KHR_materials_transmission.transmissionTexture;
  const pbr = mat.pbrMetallicRoughness;
  assert.ok(light && pbr.metallicRoughnessTexture);
  const transmission = picture(light);
  assert.deepEqual([transmission.point(0, 0)[0], transmission.point(1, 0)[0]], [0, 255]);
  const finish = picture(pbr.metallicRoughnessTexture);
  const roughness = (x: number) => finish.point(x, 0)[1] / 255 * pbr.roughnessFactor;
  assert.ok(roughness(0) >= 0.49);
  assert.ok(Math.abs(roughness(1) - 0.05) < 0.003);
});

test("the download gives the clear half the brass finish and the ink a matte finish", () => {
  const { mat, picture } = labeledFace('kind = "brass"\nwall = box(2,1,1) | mat(kind)');
  const pbr = mat.pbrMetallicRoughness;
  assert.ok(pbr.metallicRoughnessTexture);
  const finish = picture(pbr.metallicRoughnessTexture);
  const metal = (x: number) => finish.point(x, 0)[2] / 255 * pbr.metallicFactor;
  assert.deepEqual([metal(0), metal(1)], [0, 1]);
  assert.ok(finish.point(0, 0)[1] / 255 * pbr.roughnessFactor >= 0.49);
  assert.ok(Math.abs(finish.point(1, 0)[1] / 255 * pbr.roughnessFactor - 0.3) < 0.003);
});

test("a label on one side replaces the ink on the wall and keeps the mortar", () => {
  const wall = 'wall = box(2,1,1) | mat("x", texture="brick")';
  const previous = put(wall, "wall", { ...LABEL, file: "old.png" })!;
  const front = labeledFace(previous);
  const expected = labeledFace(wall).pixels;
  assert.deepEqual([front.pixels.width, front.pixels.height], [expected.width, expected.height]);
  const x = Math.floor(expected.width * 0.7);
  for (let y = 0; y < expected.height; y++) assert.deepEqual(front.pixels.point(x, y), expected.point(x, y));
});

test("resizing the label changes the coordinates after a material replaced a projection", () => {
  const coordinates = (text: string) => {
    const session = new Session(engine as never);
    session.give(LABEL.file, PNG);
    const scene = session.run(text);
    assert.ok(scene.ok, text);
    return scene.geometries[0].uvs;
  };
  const wall = 'kind = "brick"\nwall = box(2,1,1)';
  const standard = put(wall + ' | mat(kind)', "wall", LABEL)!;
  for (const projection of ['box_uv(size=3)', 'unwrap()']) {
    const script = put(wall + ' | ' + projection + ' | mat(kind)', "wall", LABEL)!;
    assert.deepEqual(coordinates(script), coordinates(standard), script);
    const narrower = edit(script, "wall", { kind: "image", width: 1 })!;
    assert.notDeepEqual(coordinates(narrower), coordinates(script), narrower);
  }
});

for (const step of ['mat("brick")', 'mat("x", texture="brick")']) {
  test(`the front keeps its label and the joints of ${step}`, () => {
    const { pixels } = labeledFace(`wall = box(2,1,1) | ${step}`);
    assert.deepEqual(pixels.point(0, 0), [0, 255, 0, 255]);
    const right = Array.from({ length: pixels.height }, (_, y) => pixels.point(Math.floor(pixels.width * 0.7), y));
    assert.ok(right.some(([r, g]) => r > 1.5 * g), "brick");
    assert.ok(right.some(([r, g]) => r > 80 && Math.abs(r - g) < 20), "mortar");
  });
}

for (const finish of ["", " | color(1,0,0)", ' | mat("paint", color=(1,0,0))']) {
  test(`the panel changes only the paint under the ink on a box${finish}`, () => {
    const script = put(`wall = box(2,1,1)${finish}`, "wall", LABEL)!;
    const colored = edit(script, "wall", { kind: "color", color: [0, 0, 1] })!;
    const result = surface(colored);
    const picture = Picture.read(Buffer.from(result.pixels));
    assert.deepEqual(result.color, [1, 1, 1], colored);
    assert.deepEqual(picture.point(0, 0), [0, 255, 0, 255]);
    assert.deepEqual(picture.point(1, 0), [0, 0, 255, 255]);
    assert.deepEqual(surface(put(colored, "wall", LABEL)!).pixels, result.pixels);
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

test("a label takes the place of an image that an earlier version put on the part, and the paint still shows through", () => {
  const red = surface(put("wall = box(2,2,2) | color(1,0,0)", "wall", LABEL)!).pixels;
  for (const faces of [undefined, "front"]) {
    const only = faces ? `, faces="${faces}"` : "";
    const before = `wall = box(2,2,2) | color(1,0,0) | box_uv(size=(2, 1)${only}) | mat("logo", texture="old.png", roughness=0.9${only})`;
    const after = put(before, "wall", { ...LABEL, faces })!;
    assert.equal(after, before.replace("old.png", "label.png"));
    assert.deepEqual(surface(after).pixels, red);
  }
});

test("a label over paint keeps the chosen unwrap or resizes the existing box projection", () => {
  const start = 'wall = cyl(1,2) | mat("paint", color=(1,0,0))';
  const label = 'mat(label="label.png")';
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

test("one label can cover glass and metal without turning either into the other", () => {
  const session = new Session(engine as never);
  session.give(LABEL.file, PNG);
  const scene = session.run('wall = box(2,1,1) | mat("glass") | mat("steel", faces=top) | box_uv() | mat(label="label.png")');
  assert.ok(scene.ok);
  const [{ groups, materials }] = scene.geometries;
  const seen = groups.map(({ material }) => materials[material]);
  assert.ok(seen.every(({ image }) => image));
  assert.deepEqual(seen.map(({ metallic, transmission }) => [metallic, transmission]).sort(), [[0, Math.fround(0.9)], [1, 0]]);
});

test("painting the selected face after a drop keeps its logo and its own finish", () => {
  const session = new Session(engine as never);
  session.give(LABEL.file, PNG);
  const first = put('wall = box(2,1,1) | mat("brick")', "wall", { ...LABEL, faces: "front" })!;
  const on = session.coat(first, "wall", { at: [0, -0.5, 0], normal: [0, -1, 0] });
  assert.ok(on && on !== "later");
  const script = edit(first, "wall", { kind: "color", on, color: [0, 0, 1] })!;
  const scene = session.run(script);
  assert.ok(scene.ok);
  const [{ groups, materials }] = scene.geometries;
  const front = materials[groups.find(({ count }) => count === 6)!.material];
  assert.ok(front.image, script);
  assert.deepEqual(front.tone, [0, 0, 1]);
  assert.deepEqual(scene.warnings, []);
  assert.equal(edit(script, "wall", { kind: "color", on, color: null }), first);
});

test("a plain material after an unwrap leaves the label on the chosen coordinates", () => {
  for (const finish of ['mat("glass")', 'mat("paint",color=(1,0,0))']) {
    const script = put("wall = cyl(1,2) | unwrap() | " + finish, "wall", LABEL)!;
    assert.ok(script.includes("unwrap()") && !script.includes("box_uv"), script);
    assert.deepEqual(surface(script).pixels, surface(put("wall = cyl(1,2) | " + finish + " | unwrap()", "wall", LABEL)!).pixels);
  }
});

test("the clear half stays clear on just the faces with translucent vertex paint", () => {
  const paint = "vcolor(color=(1,1,1,0.5),faces=top)";
  const label = 'mat(label="label.png")';
  for (const steps of [label + " | " + paint, paint + " | " + label]) {
    const session = new Session(engine as never);
    session.give(LABEL.file, PNG);
    const result = session.run("wall = box(2,1,1) | box_uv() | " + steps);
    assert.ok(result.ok, steps);
    const [{ groups, materials }] = result.geometries;
    assert.equal(groups.length, 2, steps);
    const alpha = (top: boolean) => {
      const surface = materials[groups.find(({ count }) => (count === 6) === top)!.material];
      const image = result.images.find(({ id }) => id === surface.image!.id)!;
      return Picture.read(Buffer.from(image.bytes)).point(1, 0)[3];
    };
    assert.deepEqual([alpha(true), alpha(false)], [0, 255], steps);
  }
});

test("a variable that supplies glass after unwrap keeps that mapping during a drop", () => {
  const text = 'kind = "glass"\nwall = cyl(1,2) | unwrap() | mat(kind)';
  const labeled = put(text, "wall", { ...LABEL, patterned: false })!;
  assert.ok(!labeled.includes("box_uv"), labeled);
});

test("repainting a label above a later overlapping coat keeps its original projection", () => {
  const session = new Session(engine as never);
  session.give(LABEL.file, PNG);
  const labeled = put("wall = box(2,1,1)", "wall", { ...LABEL, faces: "top" })!;
  const reference = session.run(labeled);
  assert.ok(reference.ok);
  const script = labeled + ' | color(1,0,0,faces="max_z") | box_uv(size=0.25,faces="max_z")';
  const edited = edit(script, "wall", { kind: "color", on: { faces: "top" }, color: [0, 0, 1] })!;
  const result = session.run(edited);
  assert.ok(result.ok, edited);
  const [{ groups, materials, uvs }] = result.geometries;
  const top = materials[groups.find(({ count }) => count === 6)!.material];
  assert.ok(top.image, edited);
  assert.deepEqual(top.tone, [0, 0, 1]);
  assert.deepEqual(uvs, reference.geometries[0].uvs);
});

test("green ink covers brass or glass without changing the finish beside it", () => {
  for (const kind of ["brass", "glass"]) {
    const session = engine.createSession();
    try {
      session.insertAsset("logo.png", HALF);
      const start = `kind = "${kind}"\nwall = box(2,0.2,1) | mat(kind) | box_uv(rect=(0,0,1,1),faces=front)`;
      session.eval(start);
      const preview = () => Picture.read(Buffer.from(session.exportViewPngBytes({ size: 256, view: "front" })));
      const bare = preview();
      session.eval('wall = wall | mat(label="logo.png", faces=front)');
      const picture = preview();
      const green = picture.colour(0.28, 0.5);
      assert.ok(green[1] > 195 && green[0] < 65 && green[2] < 65, `${kind} ink: ${green}`);
      assert.deepEqual(picture.colour(0.72, 0.5), bare.colour(0.72, 0.5), kind);
    } finally {
      session.free();
    }
  }
});

test("the cap cut by one side of a box keeps the cutter's label even with the same name and paint", () => {
  const session = new Session(engine as never);
  session.give(LABEL.file, PNG);
  const result = session.run(`_blade = box(4,4,2,z0=0) | mat("x", color=(1,0,0), metallic=1) | box_uv() | mat(label="label.png")
post = cyl(1,2) | mat("x", color=(1,0,0)) | box_uv() | mat(label="label.png") | cut(_blade)`);
  assert.ok(result.ok);
  const [{ groups, materials }] = result.geometries;
  assert.ok(groups.some(({ material }) => materials[material].metallic === 1 && materials[material].image));
});

test("a handwritten label over a photo explains that only one file can cover the face", () => {
  const session = new Session(engine as never);
  session.give(LABEL.file, PNG);
  session.give("photo.png", PNG);
  const start = 'file = "photo.png"\nwall = box(2,1,1) | box_uv() | mat("x", texture=file, faces=front)';
  const other = session.run(start + ' | mat(label="label.png",faces=top)');
  assert.ok(other.ok);
  assert.deepEqual(other.warnings, []);
  const result = session.run(start + ' | mat(label="label.png",faces=front)');
  assert.ok(result.ok);
  assert.match(result.warnings.join("\n"), /label.*image/);
});

test("a sticker on a pane still blocks light after the download is opened again", () => {
  const session = new Session(engine as never);
  session.give(LABEL.file, PNG);
  assert.ok(session.run('units("m")\npane = box(2,0.2,1) | mat("glass") | box_uv() | mat(label="label.png")').ok);
  session.give("pane.glb", session.export("glb"));
  const back = session.run('units("m")\nwindow = load("pane.glb")');
  assert.ok(back.ok);
  assert.deepEqual(back.warnings, []);
  const bytes = Buffer.from(session.export("glb"));
  const { materials } = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
  const pane = materials.find(({ name }: { name: string }) => name === "glass");
  assert.ok(pane.extensions.KHR_materials_transmission.transmissionTexture);
  assert.ok(pane.pbrMetallicRoughness.metallicRoughnessTexture);
});

test("glass and brass that are opened again keep their shine under another label or without one", () => {
  for (const [kind, rough] of [["glass", 0.05], ["brass", 0.3]] as const) {
    const session = new Session(engine as never);
    session.give(LABEL.file, PNG);
    assert.ok(session.run(`pane = box(2,0.2,1) | mat("${kind}") | box_uv() | mat(label="label.png")`).ok);
    session.give("pane.glb", session.export("glb"));
    for (const step of ['mat(label="label.png")', "bevel(all, 0.02)"]) {
      const result = session.run(`pane = load("pane.glb") | ${step}`);
      assert.ok(result.ok);
      const { roughness, finish } = result.geometries[0].materials.find(({ name }) => name === kind)!;
      assert.ok(Math.abs(roughness - rough) < 0.001, `${kind} ${step}: ${roughness}`);
      assert.equal(!!finish, step.startsWith("mat"));
    }
  }
});

test("blue vertex paint multiplies the red behind a label in all four downloads", () => {
  const label = 'mat(label="logo.png")';
  const blue = "vcolor((0,0,1))";
  for (const order of [[label, blue], [blue, label]]) {
    for (const format of ["glb", "3mf", "obj", "usda"] as const) {
      const session = engine.createSession();
      try {
        session.insertAsset("logo.png", HALF);
        session.eval(`wall = box(2,0.2,1) | color(1,0,0) | box_uv(rect=(0,0,1,1),faces=front) | ${order.join(" | ")}`);
        session.insertAsset("wall." + format, session.exportSceneBytes(format));
        session.eval(`back = load("wall.${format}")`, { strict: false });
        const picture = Picture.read(Buffer.from(session.exportViewPngBytes({ part: "back", size: 192, view: "front" })));
        assert.ok(Math.max(...picture.colour(0.7, 0.5)) < 30, `${format} ${order}`);
      } finally {
        session.free();
      }
    }
  }
});
