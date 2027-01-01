/** Creating, copying, renaming and deleting by hand is writing. Each script here runs on the engine. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { loadPeople } from "../../../../lib/person.mjs";
import { Session } from "../../src/engine/session.ts";
import type { Vec3 } from "../../src/engine/types.ts";
import { type Change, edit, fields } from "../../src/language/change.ts";
import { describe } from "../../src/language/operations.ts";
import { add, carry, copy, isJointed, remove, rename, SHAPES, spotFor } from "../../src/language/parts.ts";

const session = new Session((await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never);
session.people = await loadPeople();

function parts(script: string): string[] {
  const result = session.run(script);
  assert.ok(result.ok, `${"message" in result ? result.message : ""}\n${script}`);
  return result.parts.map(({ name }) => name);
}

const STOOL = `# A stool
leg = cyl(5, 50, at=(20, 0, 25))  # turned

seat = cyl(30, 4)  # round
  | on(leg)
`;

test("a deleted part takes its line and nothing else", () => {
  const script = remove(STOOL, ["seat"]);
  assert.equal(script, "# A stool\nleg = cyl(5, 50, at=(20, 0, 25))  # turned\n\n");
  assert.deepEqual(parts(script), ["leg"]);
});

test("a deleted part that another one needs is out of the scene, and the other one stays as it is", () => {
  const script = remove(STOOL, ["leg"]);
  assert.equal(script, STOOL.replace("leg =", "_leg =").replace("on(leg)", "on(_leg)"));
  assert.deepEqual(parts(script), ["seat"]);
});

test("parts that only need each other are deleted together", () => {
  assert.equal(remove(STOOL, ["leg", "seat"]).trim(), "# A stool");
  assert.deepEqual(parts(remove(`${STOOL}lamp = sphere(3) | on(seat)\n`, ["leg", "seat"])), ["lamp"]);
});

test("every line that makes the part goes with it", () => {
  assert.equal(remove("a = box(1, 1, 1)\nb = box(2, 2, 2)\na = a | move(3, 0, 0)\n", ["a"]), "b = box(2, 2, 2)\n");
});

test("a line with two statements loses one of them", () => {
  assert.equal(remove("a = box(1, 1, 1); b = box(2, 2, 2)  # two\n", ["a"]), "b = box(2, 2, 2)  # two\n");
  assert.equal(remove("a = box(1, 1, 1); b = box(2, 2, 2)  # two\n", ["b"]), "a = box(1, 1, 1)  # two\n");
});

test("the name in a comment, a text, a material or an argument is not the part", () => {
  const script = 'size = 2\n# size of the box\nbox_1 = box(size, 1, 1) | mat("size")\nsize = box(3, 3, 3)\nc = text3d("size", size=1, depth=0.2)\n';
  const renamed = rename(script, "size", "crate");
  assert.match(renamed, /# size of the box/);
  assert.match(renamed, /mat\("size"\)/);
  assert.match(renamed, /text3d\("size", size=1/);
  assert.deepEqual(parts(renamed), ["box_1", "c", "crate"]);
});

test("a group follows the names of its parts", () => {
  const script = 'leg = box(1, 1, 9)\nseat = box(5, 5, 1)\ngroup("leg", ["leg", "seat"])\n';
  assert.equal(rename(script, "leg", "foot"), 'foot = box(1, 1, 9)\nseat = box(5, 5, 1)\ngroup("leg", ["foot", "seat"])\n');
  assert.equal(remove(script, ["leg"]), 'seat = box(5, 5, 1)\ngroup("leg", ["seat"])\n');
  assert.equal(remove(script, ["seat"]), 'leg = box(1, 1, 9)\ngroup("leg", ["leg"])\n');
  assert.deepEqual(parts(remove(script, ["leg", "seat"])), []);
});

test("a thing that someone takes keeps its new name in their moves, and leaves them when it is deleted", () => {
  const scene = (moves: string) => `cup = cyl(0.04, 0.1)\nana = person(moves=${moves})\n`;
  const all = scene('[("walk", (0, 1, 0)), ("take", "cup"), ("wave", 1), ("put", (0, 0.6, 1)), ("stop", 1), (\'take\', "cup"), ("put", (0, 0.6, (1 + 1) / 2))]');
  assert.equal(rename(all, "cup", "mug"), all.replaceAll('"cup"', '"mug"').replace("cup =", "mug ="));
  assert.equal(remove(all, ["cup"]), 'ana = person(moves=[("walk", (0, 1, 0)), ("wave", 1), ("stop", 1)])\n');
  assert.equal(remove(scene('("take", "cup")'), ["cup"]), "ana = person(moves=())\n");
  assert.equal(remove(scene('[("take", "cup")]'), ["cup"]), "ana = person(moves=[])\n");
  // The thing of somebody else, and a name that is no thing, stay.
  const two = scene('[("take", "pen"), ("put", (0, 0.6, 1))]') + 'bob = text3d("cup", size=1)\n';
  assert.equal(remove(two, ["cup"]), two.replace(/^.*\n/, ""));
  // Another part is made from it, so it stays in the script out of sight, and nobody can take it.
  const kept = remove(scene('[("take", "cup"), ("wave", 1)]') + "lid = cup | move(0, 0, 1)\n", ["cup"]);
  assert.equal(kept, '_cup = cyl(0.04, 0.1)\nana = person(moves=[("wave", 1)])\nlid = _cup | move(0, 0, 1)\n');
});

test("a name that a macro gives to its own argument stays", () => {
  const script = "leg = box(1, 1, 9)\ndef pair(leg) = leg | move(3, 0, 0)\nb = pair(leg=leg)\n";
  const renamed = rename(script, "leg", "foot");
  assert.equal(renamed, "foot = box(1, 1, 9)\ndef pair(leg) = leg | move(3, 0, 0)\nb = pair(leg=foot)\n");
  assert.deepEqual(parts(renamed), ["b", "foot"]);
});

test("whatever a person writes as a name becomes one that works", () => {
  const names: [string, string][] = [
    ["Bar stool", "Bar_stool"],
    ["pé de trás", "pe_de_tras"],
    ["2nd leg", "nd_leg"],
    ["_hidden", "hidden"],
    ["seat", "seat_2"],
    ["pi", "pi_2"],
    ["z", "z_2"],
    ["椅子", "leg"],
    ["  ", "leg"],
    ["leg", "leg"],
  ];
  for (const [written, expected] of names) {
    const script = rename(STOOL, "leg", written);
    assert.deepEqual(parts(script).toSorted(), [expected, "seat"].toSorted(), written);
  }
});

test("a copy stands right after its original, with a name that nobody has", () => {
  const { script, names } = copy(STOOL, ["leg"]);
  assert.deepEqual(names, ["leg_2"]);
  assert.equal(script, STOOL.replace("# turned\n", "# turned\nleg_2 = cyl(5, 50, at=(20, 0, 25))\n"));
  assert.deepEqual(copy(script, ["leg_2", "leg"]).names, ["leg_3", "leg_4"]);
  assert.deepEqual(parts(copy(script, ["leg_2", "seat"]).script), ["leg", "leg_2", "leg_3", "seat", "seat_2"]);
});

test("a copy of a part that several lines make has all of them", () => {
  const { script } = copy("a = box(1, 1, 1)\na = a | move(3, 0, 0)\n", ["a"]);
  assert.equal(script, "a = box(1, 1, 1)\na = a | move(3, 0, 0)\na_2 = a\n");
});

test("copies of a last line without an end, and of one that shares its line", () => {
  assert.equal(copy("a = box(1, 1, 1)", ["a"]).script, "a = box(1, 1, 1)\na_2 = box(1, 1, 1)");
  assert.deepEqual(parts(copy("a = box(1, 1, 1); b = box(2, 2, 2)", ["a"]).script), ["a", "a_2", "b"]);
});

test("a new shape stands on the ground beside the scene, whole and closed, in any unit", () => {
  for (const [base, size, x, metre] of [["", 1, 0, 1], [STOOL.replace("#", 'units("mm")\n#'), 20, 70, 1000]] as const) {
    for (const shape of Object.keys(SHAPES) as (keyof typeof SHAPES)[]) {
      const { script, name } = add(base, shape, { size, at: [x, 0, 0] }, metre);
      const result = session.run(script);
      assert.ok(result.ok, script);
      const part = result.parts.find((part) => part.name === name)!;
      assert.ok(part.measures!.watertight, shape);
      const { positions } = result.geometries.find(({ id }) => id === part.geometry)!;
      const of = (axis: number) => positions.filter((_, i) => i % 3 === axis);
      const [left, right] = [Math.min(...of(0)), Math.max(...of(0))];
      if (shape === "person") {
        assert.ok(Math.abs(Math.max(...of(2)) - 1.7 * metre) < 0.007 * metre, "a person is as tall as in life");
        assert.ok(!base || left > x - size, "and stands beside the small thing, not in it");
        continue;
      }
      assert.ok(Math.abs(Math.min(...of(2))) < size * 1e-3, `${shape} stands on the ground`);
      assert.ok(Math.abs(left + right - 2 * x) < size * 0.1, `${shape} is around its place`);
      assert.ok(right - left <= size * 1.6, `${shape} has about that size`);
    }
  }
});

test("new shapes do not take the names of others, and are written as a person would", () => {
  const first = add("", "box", { size: 1, at: [0, 0, 0] });
  assert.equal(first.script, "box_1 = box(1, 1, 1, at=(0, 0, 0.5))\n");
  const second = add(first.script.trimEnd(), "box", { size: 0.2, at: [1.2, 0, 0] });
  assert.equal(second.script, "box_1 = box(1, 1, 1, at=(0, 0, 0.5))\nbox_2 = box(0.2, 0.2, 0.2, at=(1.2, 0, 0.1))\n");
});

type Motion = Exclude<Change, { kind: "number" | "text" | "round" | "color" | "image" | "up" | "clip" | "wear" | "release" }>;
type Point = [number, number, number];

/** Every corner of a part, where it is in the scene. */
function corners(script: string): Map<string, Point[]> {
  const result = session.run(script);
  assert.ok(result.ok, `${"message" in result ? result.message : ""}\n${script}`);
  for (const geometry of result.geometries) shapes.set(geometry.id, geometry.positions);
  return new Map(
    result.parts.map(({ name, geometry, matrices }) => {
      const at = shapes.get(geometry)!;
      const points = matrices.flatMap((m) => Array.from({ length: at.length / 3 }, (_, i) => [0, 1, 2].map((k) => m[k] * at[3 * i] + m[4 + k] * at[3 * i + 1] + m[8 + k] * at[3 * i + 2] + m[12 + k]) as Point));
      return [name, points];
    }),
  );
}
/** The engine sends a shape only once. */
const shapes = new Map<string, ArrayLike<number>>();

function moved(point: Point, motion: Motion): Point {
  if (motion.kind === "move") return point.map((value, k) => value + motion.by[k]) as Point;
  const from = point.map((value, k) => value - motion.around[k]);
  if (motion.kind === "scale") return from.map((value, k) => value * motion.by[k] + motion.around[k]) as Point;
  if (motion.kind === "turn") throw new Error("No case here turns and sizes in one pull");
  const [a, b] = [(motion.axis + 1) % 3, (motion.axis + 2) % 3];
  const [cos, sin] = [Math.cos((motion.degrees * Math.PI) / 180), Math.sin((motion.degrees * Math.PI) / 180)];
  const to = [...from];
  to[a] = from[a] * cos - from[b] * sin;
  to[b] = from[a] * sin + from[b] * cos;
  return to.map((value, k) => value + motion.around[k]) as Point;
}

/** The same places, whatever the order of the corners. */
function assertSamePlaces(actual: Point[], expected: Point[], about: string): void {
  const far = expected.filter((point) => !actual.some((other) => point.every((value, k) => Math.abs(value - other[k]) < 1e-3)));
  assert.equal(far.length, 0, `${about}: ${far.length} of ${expected.length} corners are not where the hand put them`);
  assert.equal(actual.length, expected.length, about);
}

const MOTIONS: Motion[] = [
  { kind: "move", by: [10, -20, 30] },
  { kind: "rotate", axis: 2, degrees: 90, around: [5, 5, 0] },
  { kind: "rotate", axis: 0, degrees: 30, around: [0, 0, 20] },
  { kind: "scale", by: [2, 2, 2], around: [1, 2, 3] },
];

const TOGETHER: [string, string, string[]][] = [
  ["parts that do not know each other", 'a = box(4, 4, 4)\nb = cyl(1, 9, segs=8, at=(9, 0, 0)) | mat("oak")\n', ["a", "b"]],
  ["a part on another one", "leg = box(4, 4, 40, at=(7, 0, 20))\nseat = box(20, 20, 2) | on(leg)\n", ["leg", "seat"]],
  ["chosen in the other order", "leg = box(4, 4, 40, at=(7, 0, 20))\nseat = box(20, 20, 2) | on(leg)\n", ["seat", "leg"]],
  ["a part made from another one", "a = box(4, 4, 4)\nb = a | move(9, 0, 0) | rot(0, 0, 30)\n", ["a", "b"]],
  ["a part that cuts another one", "pin = box(2, 2, 20)\nplate = box(20, 20, 3) | cut(pin)\n", ["pin", "plate"]],
  ["three in a row", "a = box(8, 8, 8)\nb = box(4, 4, 4) | on(a)\nc = box(2, 2, 2) | on(b)\n", ["a", "b", "c"]],
  ["through something that the scene does not show", "a = box(8, 8, 8)\n_top = box(4, 4, 4) | on(a)\nb = _top | add(box(1, 1, 9))\n", ["a", "b"]],
  ["a part that several lines make", "a = box(4, 4, 4)\na = a | move(3, 0, 0)\nb = box(2, 2, 2) | on(a)\n", ["a", "b"]],
  ["with one between them that stays", "a = box(2, 2, 2)\nb = a | move(5, 0, 0)\nc = b | move(5, 0, 0)\n", ["a", "c"]],
  ["with one between them that stays, chosen in the other order", "a = box(2, 2, 2)\nb = a | move(5, 0, 0)\nc = b | move(5, 0, 0)\n", ["c", "a"]],
  ["with two between them that several lines make", "a = box(2, 2, 2)\nb = a | move(5, 0, 0)\nb = b | add(box(1, 1, 5))\nd = b | move(0, 9, 0)\nc = d | on(b)\n", ["a", "c"]],
  ["two chosen and one that is not", "a = box(8, 8, 8)\nb = box(4, 4, 4) | on(a)\nc = box(2, 2, 2, at=(30, 0, 0))\n", ["a", "b"]],
];

for (const [name, script, chosen] of TOGETHER) {
  test(`parts go together: ${name}`, () => {
    const before = corners(script);
    for (const motion of MOTIONS) {
      const after = corners(carry(script, chosen, motion)!);
      assert.deepEqual([...after.keys()].toSorted(), [...before.keys()].toSorted());
      for (const [part, points] of before) assertSamePlaces(after.get(part)!, chosen.includes(part) ? points.map((point) => moved(point, motion)) : points, `${motion.kind} ${part}`);
    }
  });
}

test("a second gesture changes the numbers of the first one", () => {
  const script = "leg = box(4, 4, 40)\nseat = box(20, 20, 2) | on(leg)\n";
  const once = carry(script, ["leg", "seat"], { kind: "move", by: [1, 0, 0] })!;
  assert.equal(once, "_leg = box(4, 4, 40)\nleg = _leg | move(1, 0, 0)\nseat = box(20, 20, 2) | on(_leg) | move(1, 0, 0)\n");
  assert.equal(carry(once, ["leg", "seat"], { kind: "move", by: [2, 0, 0] }), once.replaceAll("move(1,", "move(3,"));
});

test("a part that was moved with another one keeps its numbers", () => {
  const operations = describe([], session.reference());
  const script = "_leg = box(4, 5, 40)\nleg = _leg | move(1, 0, 0)\ncopy = leg | move(9, 0, 0)\n";
  assert.deepEqual(fields(script, "leg", operations).map(({ value }) => value), [4, 5, 40, 1, 0, 0]);
  // These would change the other part as well.
  assert.deepEqual(fields(script, "copy", operations).map(({ value }) => value), [9, 0, 0]);
  assert.deepEqual(fields("_plank = box(1, 2, 3)\na = _plank | move(4, 0, 0)\n", "a", operations).map(({ value }) => value), [4, 0, 0]);
  assert.deepEqual(fields("a = _a\n_a = a\n", "a", operations), []);
});

const MOVED = "_leg = box(4, 4, 40)\nleg = _leg | move(1, 0, 0)\nseat = box(20, 20, 2) | on(_leg) | move(1, 0, 0)\n";

test("a part that was moved with another one is renamed, copied and deleted as one thing", () => {
  assert.equal(rename(MOVED, "leg", "foot"), MOVED.replaceAll("leg", "foot"));
  assert.equal(copy(MOVED, ["leg"]).script, MOVED.replace("seat", "leg_2 = box(4, 4, 40) | move(1, 0, 0)\nseat"));
  assert.equal(remove(MOVED, ["leg", "seat"]), "");
  assert.equal(remove(MOVED, ["seat"]), MOVED.split("seat")[0]);
  assert.deepEqual(parts(remove(MOVED, ["leg"])), ["seat"]);
});

test("a part that no line makes does not go", () => {
  assert.equal(carry("a = box(1, 1, 1)\n", ["a", "b"], MOTIONS[0]), null);
});

test("a hundred parts follow the hand", (t) => {
  const names = Array.from({ length: 100 }, (_, i) => `part_${i}`);
  const script = names.map((name, i) => `${name} = box(1, 1, 1${i ? "" : ", at=(1, 2, 3)"})${i ? ` | on(${names[i - 1]}) | mat("oak", color=(0.5, 0.3, 0.1))` : ""}\n`).join("");
  // Count the characters scanned while moving the parts. Allow several passes
  // over the whole script, but a fresh scan for each part would stall the drag.
  const read = String.prototype.charCodeAt;
  let reads = 0;
  String.prototype.charCodeAt = function (index) {
    reads++;
    return read.call(this, index);
  };
  let next: string | null;
  try {
    next = carry(script, names, MOTIONS[0]);
  } finally {
    String.prototype.charCodeAt = read;
  }
  const measured = `${reads} character reads for ${script.length} characters`;
  t.diagnostic(measured);
  assert.ok(reads > 0 && reads < 5 * script.length, measured);
  assert.ok(next);
  const before = corners(script);
  const after = corners(next);
  for (const name of names) assertSamePlaces(after.get(name)!, before.get(name)!.map((point) => moved(point, MOTIONS[0])), name);
});

test("a new shape goes beside the scene, on its ground, and is not lost in it or bigger than it", () => {
  assert.deepEqual(spotFor(null), { size: 1, at: [0, 0, 0] });
  const scenes: [Vec3, Vec3][] = [
    [[-0.5, -0.5, 0], [0.5, 0.5, 1]],
    [[-3000, 10, -20], [4000, 910, 2400]],
    [[0.001, 0.001, 0.001], [0.013, 0.004, 0.002]],
  ];
  for (const [min, max] of scenes) {
    const { size, at } = spotFor({ min, max });
    const largest = Math.max(...max.map((value, i) => value - min[i]));
    assert.ok(size <= largest / 4 && size >= largest / 10, `${size} in a scene of ${largest}`);
    assert.ok(at[0] - size / 2 > max[0] && at[0] - size / 2 < max[0] + size, "beside, and near");
    assert.ok(at[1] >= min[1] && at[1] <= max[1]);
    assert.equal(at[2], min[2]);
    const { script } = add("", "box", { size, at });
    assert.ok(script.length < 70, script);
  }
});

test("a new shape on a part stands on its top, in the middle of it, and a person needs no room beside it", () => {
  const scene = { min: [-1, -1, 0] as Vec3, max: [3, 1, 2] as Vec3 };
  const place = spotFor(scene, { min: [1.5, -0.5, 0.45], max: [2.5, 0.5, 0.55] });
  assert.deepEqual(place, { size: 1, at: [2, 0, 0.55], isOn: true });
  assert.equal(add("", "person", place).script, "person_1 = person(at=(2, 0, 0.55))\n");
});

test("a part that a joint holds is known by its name, and not by the name of the joint", () => {
  const script = 'head = box(1, 1, 1)\nshade = box(1, 1, 1)\nbulb = box(1, 1, 1)\njoint("head", ["shade", \'bulb\'], at=(0, 0, 1))\n# joint("x", "head")\n';
  assert.deepEqual(["head", "shade", "bulb"].map((part) => isJointed(script, part)), [false, true, true]);
});

test("a part whose name begins like a definition is a part, and a definition is not", () => {
  const script = "deflector = box(10, 10, 10)\ndef pair(m) = m | add(m, at=(3, 0, 0))\ntable = pair(box(1, 1, 1))\n";
  const copied = copy(script, ["deflector"]);
  assert.deepEqual(copied.names, ["deflector_2"]);
  assert.deepEqual(parts(copied.script), ["deflector", "deflector_2", "table"]);
  assert.deepEqual(parts(remove(copied.script, ["deflector"])), ["deflector_2", "table"]);
  assert.match(edit(script, "deflector", { kind: "move", by: [1, 2, 3] })!, /^deflector = box\(10, 10, 10\) \| move\(1, 2, 3\)\n/);
  // The macro has a name too, and no gesture of the hand is about it.
  assert.equal(remove(script, ["pair"]), script);
  assert.equal(edit(script, "pair", { kind: "move", by: [1, 2, 3] }), null);
});

test("a part does not take a word that the language needs", () => {
  for (const word of ["PI", "pi", "True", "true", "False", "false", "x", "y", "z", "min", "center", "max"]) {
    const script = rename("leg = box(1, 1, 1)\nseat = box(2, 2, 2) | on(leg) | align(x, center, 0) | align(y, min, 0) | align(y, max, pi)\n", "leg", word);
    assert.deepEqual(parts(script), [`${word}_2`, "seat"].toSorted(new Intl.Collator("en").compare), word);
  }
});

test("a name with a number that is too long to count gets a next one, and soon", () => {
  const code = `import { copy } from ${JSON.stringify(new URL("../../src/language/parts.ts", import.meta.url).href)};
    for (const name of ["leg_9007199254740992", "leg_99999999999999999999999"]) console.log(copy(name + " = box(1, 1, 1)", [name]).names[0]);`;
  // In a process of its own, because what never ends cannot be stopped in this one.
  const { stdout, signal } = spawnSync(process.execPath, ["--input-type=module", "-e", code], { timeout: 5000, encoding: "utf8" });
  assert.equal(signal, null, "it does not end");
  assert.equal(stdout, "leg_9007199254740992_2\nleg_99999999999999999999999_2\n");
});

test("the copy of one part is never taken for another one that is gone", () => {
  // "leg_2" was here when the hand took both, and the copy of "leg" gets its name now.
  const script = "leg = cyl(5, 57)\ntop = box(9, 9, 1)\n";
  for (const parts of [["leg", "leg_2"], ["leg_2", "leg"]]) {
    assert.deepEqual(copy(script, parts), { script: "leg = cyl(5, 57)\nleg_2 = cyl(5, 57)\ntop = box(9, 9, 1)\n", names: ["leg_2"] });
  }
});

test("every shape has the picture that the page shows of it", async () => {
  for (const shape of Object.keys(SHAPES)) {
    const picture = await readFile(new URL(`../../public/shapes/${shape}.webp`, import.meta.url)).catch(() => null);
    assert.ok(picture, `npm run build && npm run shape-pictures -- ${shape}`);
  }
});
