/** From a click on a face to the step of the script that made it, and to the numbers of that step. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Geometry, Vec3 } from "../../src/engine/types.ts";
import { another, fields, readsOf, steps } from "../../src/language/change.ts";
import { describe, readRows } from "../../src/language/operations.ts";
import { Faces } from "../../src/engine/faces.ts";

const engine = await loadAlchemesh();
const page = (name: string) => readFileSync(new URL(`../../../../docs/reference/${name}.md`, import.meta.url), "utf8");
const known = describe(readRows(page("operations"), page("language-and-formats")), engine.spec());

/** A plate with a bore, four small holes and the hole that the person wants. */
const COVER = `units("mm")
def alu(m) = m | mat("aluminium", color=(0.5, 0.6, 0.7))
spots = [(-31, -41), (91, -41), (-31, 41), (91, 41)]
cover = rect2d(134, 94, at=(30, 0), r=8) | extrude2d(24, 31)
  | cut(cyl(9, 10, segs=48, z0=19))
  | cut(cyl(2.6, 20, z0=20), at=[(p[0], p[1], 0) for p in spots])
  | cut(cyl(4, 20, segs=64, z0=20) | move(22, 28, 0)) | alu() | rot(0, 0, 90) | move(0, 0, 100)
`;

interface Surface {
  faces: Faces;
  /** Where the middle of a triangle is in the scene, and the way it looks. */
  at: (triangle: number) => { at: Vec3; normal: Vec3 };
  count: number;
}
function open(session: Session, script: string, part: string): Surface {
  const scene = session.run(script);
  assert.ok(scene.ok, "message" in scene ? scene.message : "");
  const { geometry: id, matrices } = scene.parts.find(({ name }) => name === part)!;
  const geometry = scene.geometries.find((one) => one.id === id) as Geometry;
  const m = matrices[0];
  const corner = (i: number): Vec3 => {
    const [x, y, z] = geometry.positions.subarray(3 * geometry.indices[i], 3 * geometry.indices[i] + 3);
    return [0, 1, 2].map((k) => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12]) as Vec3;
  };
  const at = (triangle: number) => {
    const [a, b, c] = [0, 1, 2].map((k) => corner(3 * triangle + k));
    const [u, v] = [b, c].map((p) => p.map((value, k) => value - a[k]));
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return { at: a.map((value, k) => (value + b[k] + c[k]) / 3) as Vec3, normal: n.map((value) => value / Math.hypot(...n)) as Vec3 };
  };
  return { faces: new Faces(geometry), at, count: geometry.indices.length / 3 };
}
const find = ({ at, count }: Surface, isIt: (place: { at: Vec3; normal: Vec3 }) => boolean) => {
  const found = Array.from({ length: count }, (_, i) => i).filter((i) => isIt(at(i)));
  assert.ok(found.length, "no triangle there");
  return found;
};
/** The wall of a hole of the turned and lifted cover: (22, 28) went to (-28, 22). */
const inHole = (x: number, y: number, r: number) => ({ at, normal }: { at: Vec3; normal: Vec3 }) => Math.abs(normal[2]) < 0.01 && Math.abs(Math.hypot(at[0] - x, at[1] - y) - r) < 0.05;

test("the wall of a hole is one face, and no other hole is in it", () => {
  const surface = open(new Session(engine as never), COVER, "cover");
  const wall = find(surface, inHole(-28, 22, 4));
  const face = surface.faces.of(wall[0]);
  assert.deepEqual([...surface.faces.triangles(face)].sort((a, b) => a - b), wall);
});

test("a round between two flat sides is a face of its own", () => {
  const surface = open(new Session(engine as never), "seat = box(1.755, 0.7, 0.14) | bevel(all, 0.045, segs=3)", "seat");
  const [top] = find(surface, ({ normal }) => normal[2] > 0.999);
  const [round] = find(surface, ({ at, normal }) => Math.abs(normal[0]) < 0.01 && normal[1] < -0.6 && normal[2] > 0.6 && at[2] > 0);
  const [back] = find(surface, ({ normal }) => normal[1] > 0.999);
  assert.equal(new Set([top, round, back].map((triangle) => surface.faces.of(triangle))).size, 3);
  for (const triangle of surface.faces.triangles(surface.faces.of(round))) {
    const { at } = surface.at(triangle);
    assert.ok(at[1] < 0 && at[2] > 0, `${at} is not on the top front round`);
  }
});

test("a face knows the step that made it, also after a turn and a move", () => {
  const session = new Session(engine as never);
  const surface = open(session, COVER, "cover");
  const step = (isIt: Parameters<typeof find>[1]) => {
    const made = session.origin(COVER, "cover", surface.at(find(surface, isIt)[0]));
    if (!made) return null;
    const { from, to } = steps(COVER, "cover")![made.step];
    return [COVER.slice(from, to), made.alike];
  };
  assert.deepEqual(step(inHole(-28, 22, 4)), ["cut(cyl(4, 20, segs=64, z0=20) | move(22, 28, 0))", 1]);
  assert.deepEqual(step(inHole(0, 0, 9)), ["cut(cyl(9, 10, segs=48, z0=19))", 1]);
  assert.deepEqual(step(({ normal }) => normal[2] > 0.999), ["extrude2d(24, 31)", 1]);
  // One radius for the four corners.
  assert.deepEqual(step(inHole(41, -31, 2.6)), ["cut(cyl(2.6, 20, z0=20), at=[(p[0], p[1], 0) for p in spots])", 4]);
});

test("looking for a step leaves the scene of the page as it was", () => {
  const session = new Session(engine as never);
  const surface = open(session, COVER, "cover");
  const before = session.export("glb");
  session.origin(COVER, "cover", surface.at(0));
  assert.deepEqual(session.export("glb"), before);
  const again = session.run(COVER);
  assert.ok(again.ok && again.geometries.length === 0, "the page would load its geometries again");
});

test("a step gives the numbers inside of it, where the text has them", () => {
  const all = steps(COVER, "cover")!;
  const step = all.findIndex(({ from, to }) => COVER.slice(from, to).includes("cyl(4"));
  const found = fields(COVER, "cover", known, step);
  assert.deepEqual(found.map(({ step, label, value }) => `${step} ${label} ${value}`), ["cyl radius 4", "cyl height 20", "cyl segments 64", "cyl bottom 20", "move x 22", "move y 28", "move z 0"]);
  for (const { from, to, value } of found) assert.equal(Number(COVER.slice(from, to)), value);
});

test("a number in a variable says which other parts and which other places read it", () => {
  const script = `r = 3
plate = box(60, 40, 5) | cut(cyl(r, 20) | move(-15, 0, 0)) | cut(cyl(r, 20) | move(15, 0, 0))
pin = cyl(r, 30) | move(0, 60, 0)
lid = box(10, 10, 2) | move(0, 100, 0)
`;
  const session = new Session(engine as never);
  const surface = open(session, script, "plate");
  const made = session.origin(script, "plate", surface.at(find(surface, inHole(15, 0, 3))[0]))!;
  const radius = fields(script, "plate", known, made.step).find(({ variable }) => variable === "r")!;
  assert.equal(radius.value, 3);
  assert.deepEqual(session.shares(script, "plate", radius.from, another(script, radius)), ["pin"]);
  assert.equal(readsOf(script, "plate", "r"), 2);
});

/** A forearm with a hole, which a reach takes to another place after the script has made it. */
const ARM = `units("m")
upper = box(0.5, 0.5, 3, at=(0, 0, 8.5))
fore = box(0.5, 0.5, 4, at=(0, 0, 5)) | cut(cyl(0.1, 2) | rot(90, 0, 0) | move(0, 0, 5))
joint("shoulder", "upper", at=(0, 0, 10))
joint("elbow", "fore", at=(0, 0, 7))
reach("elbow", (3, 0, 6), from="shoulder", tip=(0, 0, 3), bend=(-1, 0, 0))
`;

test("a face of a part that a joint moved knows the step that made it", () => {
  const session = new Session(engine as never);
  const surface = open(session, ARM, "fore");
  const made = Array.from({ length: surface.faces.count }, (_, face) => session.origin(ARM, "fore", surface.at(surface.faces.triangles(face)[0]))?.step);
  // The six sides of the box, and the wall of the hole.
  assert.deepEqual(made.sort(), [0, 0, 0, 0, 0, 0, 1]);
});

test("a wide round is not one face with the narrow side that it leaves", () => {
  // These widths leave 4, 2 and 1.5 of a side that was 10 high, about as much as one strip of the round.
  for (const [width, segs] of [[6, 3], [8, 8], [8.5, 8]]) {
    const script = `p = box(60, 40, 10) | bevel(between(front, top), ${width}, segs=${segs})`;
    const session = new Session(engine as never);
    const surface = open(session, script, "p");
    const made = Array.from({ length: surface.faces.count }, (_, face) => surface.faces.triangles(face).map((triangle) => session.origin(script, "p", surface.at(triangle))?.step));
    assert.equal(made.length, 7, `${width}`);
    assert.equal(made.filter((steps) => steps.every((step) => step === 1)).length, 1, `${width}`);
  }
});

test("the numbers of an extrusion have the same names in a chain as alone, and people know them", () => {
  const labels = (script: string) => fields(script, "p", known, steps(script, "p")!.length - 1).map(({ label, value }) => `${label} ${value}`);
  for (const script of [
    "p = rect2d(134, 94) | extrude2d(24, 31)",
    "p = rect2d(134, 94) | extrude2d(z0=24, z1=31)",
    "p = extrude2d([(0, 0), (1, 0), (1, 1)], 24, 31)",
    "p = extrude2d([(0, 0), (1, 0), (1, 1)], z0=24, z1=31)",
  ]) assert.deepEqual(labels(script), ["bottom 24", "top 31"], script);
});
