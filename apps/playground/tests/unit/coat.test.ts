/** The colour of one side, or of all that looks one way: from the face that a person chose to the text, and what the engine makes of it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Matrix4 } from "three";
import type { AlchemeshEngine } from "../../../../lib/index";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Faces } from "../../src/engine/faces.ts";
import { Session } from "../../src/engine/session.ts";
import type { Coated, Geometry, Spot, Vec3 } from "../../src/engine/types.ts";
import { edit, roundAfter } from "../../src/language/change.ts";
import { paintedSides } from "../../src/language/coat.ts";
import { Pieces } from "../../src/viewer/piece.ts";

const engine = (await loadAlchemesh()) as unknown as AlchemeshEngine;
const WHITE: Vec3 = [1, 1, 1];
const RED: Vec3 = [1, 0, 0];

interface Face {
  face: number;
  spot: Spot;
  area: number;
  middle: Vec3;
  /** What it is painted with. A face with two materials has both. */
  colors: string[];
}

function run(script: string): { session: Session; faces: Face[]; geometry: Geometry; place: Matrix4 } {
  const session = new Session(engine);
  const scene = session.run(script);
  assert.ok(scene.ok, "message" in scene ? `${scene.message}\n${script}` : "");
  const part = scene.parts.find(({ name }) => name === "p")!;
  const geometry = scene.geometries.find(({ id }) => id === part.geometry)!;
  const m = part.matrices[0];
  const found = new Faces(geometry);
  const point = (i: number) => {
    const [x, y, z] = geometry.positions.subarray(3 * i, 3 * i + 3);
    return [0, 1, 2].map((k) => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12]) as Vec3;
  };
  const nameOf = (triangle: number) => {
    const group = geometry.groups.find(({ start, count }) => start <= 3 * triangle && 3 * triangle < start + count);
    return geometry.materials[group?.material ?? 0].color.map((value) => Number(value.toFixed(2))).join();
  };
  const faces = Array.from({ length: found.count }, (_, face): Face => {
    let [area, most, middle] = [0, 0, [0, 0, 0] as Vec3];
    let spot: Spot | null = null;
    const colors = new Set<string>();
    for (const triangle of found.triangles(face)) {
      const [a, b, c] = [0, 1, 2].map((k) => point(geometry.indices[3 * triangle + k]));
      const [u, v] = [b, c].map((p) => p.map((value, k) => value - a[k]));
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const size = Math.hypot(...n) / 2;
      const at = a.map((value, k) => (value + b[k] + c[k]) / 3) as Vec3;
      middle = middle.map((value, k) => value + at[k] * size) as Vec3;
      area += size;
      if (size > most) [most, spot] = [size, { at, normal: n.map((value) => value / (2 * size)) as Vec3 }];
      if (size > 1e-6) colors.add(nameOf(triangle));
    }
    return { face, spot: spot!, area, middle: middle.map((value) => value / area) as Vec3, colors: [...colors] };
  });
  return { session, faces, geometry, place: new Matrix4().fromArray(m) };
}
const looks = (way: Vec3) => ({ spot }: Face) => spot.normal.every((value, k) => Math.abs(value - way[k]) < 1e-3);
const UP: Vec3 = [0, 0, 1];
function choose(script: string, isIt: (face: Face) => boolean): { side: Coated | null; way: string | null; face: Face } {
  const { session, faces, geometry, place } = run(script);
  const face = faces.find(isIt);
  assert.ok(face, "no such face");
  const side = session.coat(script, "p", face.spot) as Coated | null;
  return { side, way: new Pieces(geometry).wayOf(place, face.face), face };
}
/** Paints the face that is chosen, and nothing else. */
function paint(script: string, isIt: (face: Face) => boolean, color: Vec3 | null = WHITE): string {
  const { side } = choose(script, isIt);
  assert.ok(side, `no name for this side of ${script}`);
  return edit(script, "p", { kind: "color", color, on: side })!;
}
const painted = (script: string, color: string) => run(script).faces.filter(({ colors }) => colors.includes(color));

test("the colour goes to the chosen side, and the next colour changes the same words", () => {
  const start = "p = box(60, 40, 10) | color(1, 0.5, 0)";
  const once = paint(start, looks(UP));
  assert.equal(once, `${start} | color(1, 1, 1, faces="max_z")`);
  const [top, ...others] = painted(once, "1,1,1");
  assert.deepEqual([top.colors, others.length, Math.round(top.area)], [["1,1,1"], 0, 2400]);
  const twice = paint(once, looks(UP), RED);
  assert.equal(twice, `${start} | color(1, 0, 0, faces="max_z")`);
  assert.equal(paint(twice, looks(UP), null), start);
});

test("every side of these parts gets a colour of its own, or the page says that it has no name", () => {
  const parts = [
    "p = box(60, 40, 10)",
    "p = cyl(10, 30)",
    "p = box(60, 40, 10) | bevel(between(front, top), 3, segs=8)",
    "p = box(60, 40, 10) | bevel(vertical, 6, segs=8)",
    "p = box(60, 40, 10) | cut(cyl(5, 30))",
    "p = box(60, 40, 10) | add(cyl(5, 30))",
    "p = box(60, 40, 10) | rot(0, 0, 30) | move(5, 0, 0)",
    "p = box(60, 40, 10) | move(5, 0, 0) | rot(35, 20, 0) | color(0, 0, 1)",
    "p = box(60, 40, 10)\n  | cut(box(20, 50, 10, at=(0, 0, 5)))",
  ];
  const nameless: string[] = [];
  for (const start of parts) {
    const { faces, session } = run(start);
    for (const face of faces) {
      const side = session.coat(start, "p", face.spot) as Coated | null;
      if (!side) {
        nameless.push(start);
        continue;
      }
      const script = edit(start, "p", { kind: "color", color: WHITE, on: side })!;
      const now = painted(script, "1,1,1");
      assert.equal(now.length, 1, `${script} paints ${now.length} faces`);
      assert.ok(Math.abs(now[0].area - face.area) < 1e-3 * face.area && now[0].colors.length === 1, `${script} paints another face`);
    }
  }
  // The rounds, the wall of a hole, the walls and the upper cap of the post that stands in the box, and the five faces that a slot makes.
  const count = parts.map((part) => nameless.filter((one) => one === part).length);
  assert.deepEqual(count, [0, 0, 1, 4, 1, 2, 0, 0, 5]);
});

test("one of two steps that are alike has no name, and nothing is painted by mistake", () => {
  const start = "p = box(60, 40, 10) | add(box(10, 10, 10, at=(-20, 0, 8))) | add(box(10, 10, 10, at=(20, 0, 8)))";
  const { side, way } = choose(start, (face) => looks(UP)(face) && face.middle[0] > 15);
  assert.deepEqual([side, way], [null, "top"]);
});

test("the colour stays on its side when the part gets another size, a round or a turn", () => {
  const side = (way: Vec3) => paint("p = box(60, 40, 10) | color(1, 0.5, 0)", looks(way));
  const isAlone = (script: string, way: Vec3) => {
    const all = painted(script, "1,1,1");
    assert.deepEqual([all.length, all[0]?.colors, looks(way)(all[0])], [1, ["1,1,1"], true], script);
  };
  for (const [way, turned] of [[UP, [0, -1, 0]], [[1, 0, 0], [1, 0, 0]], [[0, -1, 0], [0, 0, -1]]] as [Vec3, Vec3][]) {
    const script = side(way);
    isAlone(script.replace("box(60, 40, 10)", "box(20, 70, 90)"), way);
    isAlone(roundAfter(script, "p", 0, "between(front, top)", 3, true)!, way);
    isAlone(roundAfter(script, "p", 0, "between(right, top)", 3, true)!, way);
    const rotated = edit(script, "p", { kind: "rotate", axis: 0, degrees: 90, around: [0, 0, 5] })!;
    isAlone(rotated, turned);
    isAlone(edit(rotated, "p", { kind: "move", by: [0, 0, 30] })!, turned);
  }
});

test("a turn comes after the paint of a side, and the ones that follow join it", () => {
  const start = "p = box(2, 2, 2) | color(1, 1, 1, faces=top)";
  const once = edit(start, "p", { kind: "rotate", axis: 0, degrees: 90, around: [0, 0, 0] })!;
  assert.equal(once, `${start} | rot(90, 0, 0)`);
  assert.equal(edit(once, "p", { kind: "rotate", axis: 0, degrees: 5, around: [0, 0, 0] }), `${start} | rot(95, 0, 0)`);
  // The top is the top wherever the part goes, but a height is another one.
  assert.equal(edit("p = box(2, 2, 2) | move(1, 0, 0) | color(1, 1, 1, faces=top)", "p", { kind: "move", by: [1, 0, 0] }), "p = box(2, 2, 2) | move(2, 0, 0) | color(1, 1, 1, faces=top)");
  assert.equal(edit('p = box(2, 2, 2) | color(1, 1, 1, faces="z>0.5")', "p", { kind: "move", by: [0, 0, 3] }), 'p = box(2, 2, 2) | color(1, 1, 1, faces="z>0.5") | move(0, 0, 3)');
});

test("a colour for the whole part leaves the colour of a side on top", () => {
  assert.equal(edit('p = box(2, 2, 2) | color(1, 1, 1, faces="max_z")', "p", { kind: "color", color: RED }), 'p = box(2, 2, 2) | color(1, 0, 0) | color(1, 1, 1, faces="max_z")');
  assert.equal(edit("p = box(2, 2, 2) | color(0, 0, 1) | color(1, 1, 1, faces=top)", "p", { kind: "color", color: RED }), "p = box(2, 2, 2) | color(1, 0, 0) | color(1, 1, 1, faces=top)");
});

test("all that looks up gets the colour, over the sides that have one, and gives it back", () => {
  const top = { faces: "top" };
  const start = "p = box(60, 40, 10) | add(box(10, 10, 10, at=(0, 0, 8))) | color(1, 0.5, 0)";
  const all = edit(start, "p", { kind: "color", color: WHITE, on: top })!;
  assert.equal(all, `${start} | color(1, 1, 1, faces=top)`);
  assert.equal(painted(all, "1,1,1").length, 2);
  // One of them gets its own, on top, and then all of them again.
  const one = paint(all, (face) => looks(UP)(face) && face.middle[2] > 10, RED);
  assert.equal(one, `${all} | color(1, 0, 0, faces="max_z")`);
  const again = edit(one, "p", { kind: "color", color: [0, 0, 1], on: top })!;
  assert.equal(again, `${start} | color(1, 0, 0, faces="max_z") | color(0, 0, 1, faces=top)`);
  assert.equal(painted(again, "0,0,1").length, 2);
  // And that one again: the words that nobody sees go away.
  const last = paint(again, (face) => looks(UP)(face) && face.middle[2] > 10, WHITE);
  assert.equal(last, `${start} | color(0, 0, 1, faces=top) | color(1, 1, 1, faces="max_z")`);
  assert.equal(edit(all, "p", { kind: "color", color: null, on: top }), start);
  assert.equal(edit(start, "p", { kind: "color", color: null, on: top }), start);
});

test("a side that looks to none of the six ways has no option for all of them", () => {
  const facing = (script: string, way: Vec3) => choose(script, looks(way)).way;
  assert.deepEqual(facing("p = box(60, 40, 10)", [0, -1, 0]), "front");
  assert.deepEqual(facing("p = box(60, 40, 10)", [0, 0, -1]), "bottom");
  const lean = [0, -Math.sin(Math.PI / 3), 0.5] as Vec3;
  assert.deepEqual(facing("p = box(60, 40, 10) | rot(60, 0, 0)", lean), "front");
  assert.equal(choose("p = box(9, 9, 9) | rot(0, 54.7356, 0) | rot(0, 0, 45)", ({ spot }) => spot.normal.every((value) => Math.abs(value) < 0.7)).way, null);
  // The wall of a cylinder looks all around.
  assert.equal(choose("p = cyl(10, 30)", ({ area }) => area > 1000).way, null);
});

test("a joint that turns the part leaves the colour on the side, and nobody is told that it looks up", () => {
  const start = `p = box(1, 1, 4, at=(0, 0, 3)) | color(0, 0, 1)
q = box(1, 1, 3, at=(0, 0, 6.5))
joint("shoulder", "q", at=(0, 0, 8))
joint("elbow", "p", at=(0, 0, 5))
reach("elbow", (3, 0, 4), from="shoulder", tip=(0, 0, 1), bend=(-1, 0, 0))`;
  const isEnd = ({ area, spot }: Face) => Math.abs(area - 1) < 0.01 && spot.normal[2] > 0;
  const { side, way, face } = choose(start, isEnd);
  assert.equal(way, null);
  assert.ok(side);
  const [now, ...others] = painted(edit(start, "p", { kind: "color", color: WHITE, on: side })!, "1,1,1");
  assert.equal(others.length, 0);
  assert.ok(Math.hypot(...now.middle.map((value, k) => value - face.middle[k])) < 1e-3);
});

test("the file for other programs has the colour of the side", () => {
  const script = paint("p = box(60, 40, 10) | color(1, 0.5, 0)", looks(UP));
  const bytes = run(script).session.export("glb");
  const length = new DataView(bytes.buffer).getUint32(12, true);
  const { materials, meshes, accessors } = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)));
  const parts = meshes[0].primitives.map(({ material, indices }: { material: number; indices: number }) => [materials[material].pbrMetallicRoughness.baseColorFactor?.slice(0, 3).map((value: number) => Number(value.toFixed(2))).join() ?? "1,1,1", accessors[indices].count / 3]);
  assert.deepEqual(Object.fromEntries(parts), { "1,0.21,0": 10, "1,1,1": 2 });
});

test("the panel calls the colours by the sides that they paint", () => {
  assert.deepEqual([...paintedSides('p = box(1, 1, 1) | color(0.86, 0.45, 0.2) | color(1, 1, 1, faces="max_z") | color(1, 0, 0, faces=front)', "p")], [["rgb_1.00_1.00_1.00", "Top"], ["rgb_1.00_0.00_0.00", "Front"]]);
  assert.deepEqual([...paintedSides('p = box(1, 1, 1) | color((1, 1, 1), faces=top) | color(1, 1, 1, faces="min_x") | mat("snow", (1, 1, 1), faces=back)', "p")], [["rgb_1.00_1.00_1.00", "Top, left"], ["snow", "Back"]]);
  assert.deepEqual([...paintedSides('p = box(1, 1, 1) | color(1, 1, 1, faces="z>0.2")', "p")], []);
});

test("the question about a side makes only its part, so a large scene does not hold up the colour", () => {
  const made: string[] = [];
  const counted = new Session(
    Object.assign(Object.create(engine), {
      createSession() {
        const scene = engine.createSession();
        const { run } = scene;
        scene.run = (...given) => {
          const result = run.apply(scene, given);
          made.push(...result.nodes.map(({ name }) => name));
          return result;
        };
        return scene;
      },
    }),
  );
  const rest = Array.from({ length: 60 }, (_, i) => `r${i} = sphere(1) | move(${i * 3}, 0, 0)`).join("\n");
  const script = `${rest}\n_base = box(60, 40, 10)\np = _base | color(0, 0, 1) | rot(0, 0, 30)\n`;
  assert.equal(counted.run(script).ok, true);
  assert.ok(made.length > 60);
  made.length = 0;
  const top: Spot = { at: [1, 1, 5], normal: UP };
  assert.equal(counted.origin(script, "p", top)?.step, 0);
  assert.deepEqual(counted.coat(script, "p", top), { faces: '"max_z"', at: 2 });
  assert.deepEqual([...new Set(made)], ["p"]);
});

test("the question about a side comes in turns, so another click can go between them, and it ends with the same answer", () => {
  const script = "p = box(60, 40, 10) | bevel(vertical, 4) | cut(cyl(5, 30)) | color(0, 0, 1) | rot(0, 0, 30)\n";
  const { session } = run(script);
  const top: Spot = { at: [12, 12, 5], normal: UP };
  const side: Spot = { at: [0, 0, 0], normal: UP };
  let turns = 0;
  let answer = session.coat(script, "p", top, 0);
  for (; answer === "later" && turns < 100; turns++) {
    // Another face in between has its own answer.
    if (turns === 1) session.coat(script, "p", side, 0);
    answer = session.coat(script, "p", top, 0);
  }
  assert.ok(turns >= 2 && turns < 100, `${turns} turns`);
  assert.deepEqual(answer, { faces: '"max_z"', at: 4 });
  assert.deepEqual(answer, new Session(engine).coat(script, "p", top));
});

test("the swatch of a side is found for every colour that a picker can give", () => {
  const values = Array.from({ length: 256 }, (_, i) => Number((i / 255).toFixed(3)));
  const script = `${values.map((value, i) => `p${i} = box(1, 1, 1) | color(${value}, 0, 0, faces=top)`).join("\n")}\n`;
  const scene = new Session(engine).run(script);
  assert.ok(scene.ok);
  const lost = scene.parts.filter(({ name, geometry }) => {
    const made = new Set(scene.geometries.find(({ id }) => id === geometry)!.materials.map((material) => material.name));
    return ![...paintedSides(script, name).keys()].every((side) => made.has(side));
  });
  assert.deepEqual(lost.map(({ name }) => values[Number(name.slice(1))]), []);
});
