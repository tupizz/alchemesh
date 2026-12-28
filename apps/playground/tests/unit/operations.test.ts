/** What the page says about the operations of the language, read from the reference of the engine. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/index.mjs";
import { Session } from "../../src/engine/session.ts";
import { callAround, fields } from "../../src/language/change.ts";
import { describe as describeAll, readable, readRows } from "../../src/language/operations.ts";

const page = (name: string) => readFileSync(new URL(`../../../../docs/reference/${name}.md`, import.meta.url), "utf8");
const rows = readRows(page("operations"), page("language-and-formats"));
const reference = new Session((await loadAlchemesh()) as never).reference();
const operations = describeAll(rows, reference);

test("every operation of the reference is here under each of its names", () => {
  const listed = page("operations").split("## Arguments that")[0].match(/^\| `/gm)!.length;
  assert.equal(rows.length, listed);
  assert.ok(rows.length > 100);
  assert.equal(operations.get("cylinder"), operations.get("cyl"));
});

test("an operation that the engine shows how to write says so here", () => {
  for (const [name, usage] of [["cyl", "cyl(r, h, segs=32, axis=z)"], ["bevel", "bevel(edges, w, segs=1)"], ["solidify", "solidify(t, offset=-1.0, open_top=false)"], ["clamp", "clamp(x, lo, hi)"]]) assert.equal(operations.get(name)!.usage, usage);
  const mute = [...new Set(operations.values())].filter(({ usage }) => !usage).map(({ names }) => names[0]);
  assert.ok(mute.length < 12, `${mute.join(", ")} say nothing`);
});

test("a sentence is short, and has no marks of the page that it comes from", () => {
  const all = [...new Set(operations.values())].filter(({ about }) => about);
  assert.ok(all.length > 25, `${all.length} have a sentence`);
  for (const { names, about } of all) {
    assert.ok(about.length <= 140, `${names[0]}: ${about}`);
    assert.doesNotMatch(about, /`|\*\*|\\/, names[0]);
    assert.match(about, /^[A-Z0-9]/, names[0]);
  }
});

const NAMES: [string[], string][] = [
  [["r", "radius"], "radius"],
  [["h", "height", "len", "length"], "height"],
  [["segs", "segments", "sides"], "segments"],
  [["sx", "x", "w", "width"], "width"],
  [["r0", "r_bot", "r_bottom"], "r bottom"],
  [["R", "major"], "major"],
  [["rx", "r_x"], "rx"],
  [["turns", "n", "length", "h", "height"], "turns"],
  [["bore", "bore_r"], "bore"],
  [["amt", "amount"], "amount"],
  [["voxel_size", "size"], "voxel size"],
  [["z0"], "bottom"],
];
for (const [names, expected] of NAMES) test(`${names.join("/")} reads "${expected}"`, () => assert.equal(readable(names), expected));

test("the panel says what a number is, by its place or by whichever name the script uses", () => {
  const labels = (script: string) => fields(script, "a", operations).map(({ step, label }) => `${step} ${label}`);
  assert.deepEqual(labels("a = cyl(5, 20, segs=12) | bevel(all, 0.4) | move(1, 2, 3)"), ["cyl radius", "cyl height", "cyl segments", "bevel width", "move x", "move y", "move z"]);
  assert.deepEqual(labels("a = cylinder(radius=5, h=20, at=(1, 2, 3))"), ["cylinder radius", "cylinder height", "cylinder center x", "cylinder center y", "cylinder center z"]);
  assert.deepEqual(labels("tall = 4\na = box(1, 2, tall)"), ["box width", "box depth", "box tall"]);
});

test("a page of the reference that changed its form stops the build instead of leaving the tips empty", () => {
  assert.throws(() => readRows("# Another page", page("language-and-formats")), /operations/);
});

const CURSORS: [string, string | null][] = [
  ["a = cy|l(5, 20)", "cyl"],
  ["a = |cyl(5, 20)", "cyl"],
  ["a = cyl(5, 2|0) | move(1, 2, 3)", "cyl"],
  ["a = cyl(5, 20) | move(1, (2 + |3), 3)", "move"],
  ["a = box(1, 1, 1) | cut(cyl(2, 3|), at=(1, 2, 3))", "cyl"],
  ["a = box(1, 1, 1) | cut(cyl(2, 3), at=(1, |2, 3))", "cut"],
  ['a = text3d("cyl(|", height=3)', "text3d"],
  ["a = box(1, 1, 1) # cyl(5| ", null],
  ["a = box(1, 1, 1)|", null],
  ["to|p = 4\nb = cyl(1, 2)", null],
  ["a = cyl(5, 20", null],
  ["a = cyl(5, 20|", "cyl"],
];
for (const [text, expected] of CURSORS) {
  test(`the cursor in ${JSON.stringify(text)} is in ${expected}`, () => {
    // The first "|" that is not between spaces, or at the end, is the cursor.
    const at = text.search(/(?<! )\||\|(?! )/);
    const script = at < 0 ? text : text.slice(0, at) + text.slice(at + 1);
    const found = callAround(script, at < 0 ? 0 : at);
    assert.equal(found?.name ?? null, expected);
    if (found) assert.ok(script.startsWith(`${expected}(`, found.from));
  });
}
