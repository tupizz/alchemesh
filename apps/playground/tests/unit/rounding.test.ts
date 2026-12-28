/** From one edge of a part to the name that the script has for it, and to the text that rounds it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { type Edge, Faces } from "../../src/engine/faces.ts";
import { Session } from "../../src/engine/session.ts";
import type { EdgePlace, Geometry, Rounding, Spot, Vec3 } from "../../src/engine/types.ts";
import { edit } from "../../src/language/change.ts";

const engine = await loadAlchemesh();

/** Every edge of the part `p`, the round ones too. */
function edgesOf(script: string): { session: Session; places: EdgePlace[] } {
  const session = new Session(engine as never);
  const scene = session.run(script);
  assert.ok(scene.ok, "message" in scene ? scene.message : "");
  const part = scene.parts.find(({ name }) => name === "p")!;
  const geometry = scene.geometries.find(({ id }) => id === part.geometry) as Geometry;
  const faces = new Faces(geometry);
  const m = part.matrices[0];
  const point = (i: number) => {
    const [x, y, z] = geometry.positions.subarray(3 * i, 3 * i + 3);
    return [0, 1, 2].map((k) => m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12]) as Vec3;
  };
  const all: Edge[] = Array.from({ length: faces.count }, (_, face) => [...faces.around(face), faces.roundedBy(face)]).flat().filter((edge) => edge !== null);
  const spot = (face: number) => {
    const [triangle] = faces.triangles(face);
    const [a, b, c] = [0, 1, 2].map((k) => point(geometry.indices[3 * triangle + k]));
    const [u, v] = [b, c].map((p) => p.map((value, k) => value - a[k]));
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return { at: a.map((value, k) => (value + b[k] + c[k]) / 3) as Vec3, normal: n.map((value) => value / Math.hypot(...n)) as Vec3 };
  };
  const places = all.map((edge): EdgePlace => ({
    sides: [spot(edge.faces[0]), spot(edge.faces[1])],
    round: edge.round === null ? null : spot(edge.round),
    lines: edge.lines.map(([a, b]) => [point(a), point(b)]),
  }));
  return { session, places };
}
/** The edge that goes through these places. */
function edgeOf(script: string, isIt: (at: Vec3) => boolean): { session: Session; place: EdgePlace } {
  const { session, places } = edgesOf(script);
  const place = places.find(({ lines }) => lines.flat().every(isIt));
  assert.ok(place, "no edge there");
  return { session, place };
}
/** What the script calls that edge. */
function name(script: string, isIt: (at: Vec3) => boolean): Rounding {
  const { session, place } = edgeOf(script, isIt);
  const found = session.rounding(script, "p", place);
  assert.ok(found);
  return found;
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
const rim = (x: number, y: number, r: number, z: number) => (at: Vec3) => near(at[2], z) && near(Math.hypot(at[0] - x, at[1] - y), r);

test("an edge between two sides has the names of both", () => {
  assert.deepEqual(name("p = box(60, 40, 10)", ([, y, z]) => near(y, -20) && near(z, 5)), { step: 0, name: "between(front, top)", why: null, width: 0 });
});

test("the rim of a hole is the seam of its cut, and no other hole is in it", () => {
  const script = "p = box(60, 40, 10) | cut(cyl(3, 20)) | cut(cyl(5, 20) | move(15, 0, 0)) | cut(cyl(2, 20) | move(-15, 0, 0)) | move(0, 0, 50)";
  const found = name(script, rim(15, 0, 5, 55));
  assert.deepEqual(found, { step: 2, name: "seam(top)", why: null, width: 0 });
  assert.equal(edit(script, "p", { kind: "round", ...found, name: found.name!, width: 1, isRound: false }), script.replace("move(15, 0, 0))", "move(15, 0, 0)) | bevel(seam(top), 1)"));
});

test("the name is that of the edge where it was made, also when the part turns later", () => {
  assert.equal(name("p = box(60, 40, 10) | rot(0, 0, 90)", ([x, , z]) => near(x, 20) && near(z, 5)).name, "between(front, top)");
});

test("an edge of a part that a joint moved has the name that it has where the script makes it", () => {
  const script = `units("m")
upper = box(0.5, 0.5, 3, at=(0, 0, 8.5))
p = box(0.5, 0.5, 4, at=(0, 0, 5))
joint("shoulder", "upper", at=(0, 0, 10))
joint("elbow", "p", at=(0, 0, 7))
reach("elbow", (3, 0, 6), from="shoulder", tip=(0, 0, 3), bend=(-1, 0, 0))
`;
  const { session, places } = edgesOf(script);
  const names = places.map((place) => session.rounding(script, "p", place)?.name);
  assert.equal(new Set(names).size, 12);
  assert.ok(names.every(Boolean), `${names}`);
});

test("one of many holes of the same step says why it has no name", () => {
  const { name: none, why } = name("p = box(60, 40, 10) | cut(cyl(3, 20), at=[(-15, 0, 0), (15, 0, 0)])", rim(15, 0, 3, 5));
  assert.equal(none, null);
  assert.equal(why, "Other edges would change too. Ask in the chat to change only this edge");
});

test("a refusal of the engine says nothing about the width of the trial, which nobody asked for", () => {
  const vase = `def ring(z, w) = [((27 + 3*cos(5*a) - w)*cos(a + z*pi/180), (27 + 3*cos(5*a) - w)*sin(a + z*pi/180)) for a in linspace(0, 2*pi*23/24, 24)]
p = loft([(0, ring(0, 0)), (90, ring(90, 0))], exact=true) | cut(loft([(z, ring(z, 1.565)) for z in linspace(2, 95, 3)], exact=true))`;
  const { name: none, why } = name(vase, ([x, y, z]) => near(z, 2) && x > 15 && y > 0);
  assert.equal(none, null);
  assert.doesNotMatch(why!, /width|\d/);
});

test("a round edge is still the edge between its two sides, with the width that it has", () => {
  const { width, ...found } = name("def rb(x, y, z, r) = box(x, y, z) | bevel(all, r, segs=3)\np = rb(1.755, 0.7, 0.14, 0.045) | move(0, 1.2, 0.3)", ([, y, z]) => y < 0.9 && z > 0.32);
  assert.deepEqual(found, { step: 0, name: "between(front, top)", why: null });
  assert.ok(near(width, 0.045), `${width}`);
});

test("each of the twelve round edges of a box has a name of its own and the width that it has", () => {
  const script = "p = box(60, 40, 10) | bevel(all, 2, segs=3)";
  const { session, places } = edgesOf(script);
  // A round has a side of the box on each hand. A side and a corner have rounds there.
  const isFlat = ({ normal }: Spot) => normal.some((value) => Math.abs(value) > 0.9999);
  const found = places.filter(({ round, sides }) => round && sides.every(isFlat)).map((place) => session.rounding(script, "p", place)!);
  assert.equal(found.length, 12);
  assert.equal(new Set(found.map((one) => one.name)).size, 12);
  for (const { name, width } of found) assert.ok(name && near(width, 2), `${name} ${width}`);
});

test("rounds that run into each other are not one round as wide as the part", () => {
  const script = "p = box(60, 40, 10) | bevel(all, 2, segs=3)";
  const { session, place } = edgeOf(script, ([, y, z]) => y < -17 && z < -2);
  assert.ok(near(session.rounding(script, "p", place)!.width, 2));
  const side: [Vec3, Vec3] = [[-28, -18, -5], [-28, 18, -5]];
  assert.equal(session.rounding(script, "p", { ...place, lines: [...place.lines, side] })!.width, 0);
});

test("only the step that gives the width answers for it, also the second time that it is asked", () => {
  const script = `thin = box(60, 40, 2) | bevel(between(front, top), 9)
p = box(60, 40, 10) | bevel(between(front, right), 9) | bevel(between(left, top), 9)`;
  const session = new Session(engine as never);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(session.width(script, "p", 1, 9), { refusal: null, isTaken: true });
    const { refusal, isTaken } = session.width(script, "p", 2, 9);
    assert.equal(isTaken, false);
    assert.equal(refusal!.words, "9 does not fit here");
    assert.equal(refusal!.others[0], 8.5);
  }
});

test("an upright edge gets another width after all of them were rounded, and so does the width offered in place of one that is too large", () => {
  const script = "p = box(60, 40, 10) | bevel(vertical, 3, segs=8)";
  const { session, place } = edgeOf(script, ([x, y]) => (near(x, 27) && near(y, -20)) || (near(x, 30) && near(y, -17)));
  const found = session.rounding(script, "p", place)!;
  assert.equal(found.name, "between(front, right)");
  const wide = (width: number) => edit(script, "p", { kind: "round", ...found, name: found.name!, width, isRound: true })!;
  const { refusal } = session.width(wide(45), "p", found.step + 1, 45);
  const other = refusal!.others.find((width) => session.width(wide(width), "p", found.step + 1, width).isTaken)!;
  // The other edge of the front has 3 of the 60, and the one of the right side 3 of the 40.
  assert.ok(other > 30 && other < 37, `${other}`);
  const volume = (text: string) => engine.createSession().eval(text).parts.p.volume;
  // What a round of width w leaves out of the corner, 10 high.
  const gone = (width: number) => (1 - Math.PI / 4) * width ** 2 * 10;
  for (const width of [1, other]) {
    const [is, wanted] = [volume(wide(width)) - volume(script), gone(3) - gone(width)];
    assert.ok(Math.abs(is - wanted) < 0.05 * Math.abs(wanted), `${width}: ${is}, not ${wanted}`);
  }
});

test("a round edge that shares its name with another one says so without the words of the script", () => {
  const script = "p = extrude2d([(-40, -30), (40, -30), (40, 0), (0, 0), (0, 30), (-40, 30)], 0, 36) | bevel(all, 3, segs=4)";
  const { name: none, why } = name(script, ([x, y, z]) => (near(x, 40) || near(x, 37)) && y > -28 && y < -2 && z > 30);
  assert.equal(none, null);
  assert.equal(why, "Another round edge would change too. Ask in the chat to change only this edge");
});

test("an edge keeps its name when a side has a colour of its own", () => {
  const plain = "p = box(80, 40, 10)";
  const painted = `${plain} | color(0.8, 0.4, 0.2) | color(1, 1, 1, faces="max_z")`;
  const namesOf = (script: string) => {
    const { session, places } = edgesOf(script);
    return places.map((place) => session.rounding(script, "p", place)?.name).sort();
  };
  assert.deepEqual(namesOf(painted), namesOf(plain));
});
