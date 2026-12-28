/** The words and the followed values of the panel: each one is written in a single place, and only there does it change. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadAlchemesh } from "../../../../lib/edge.mjs";
import { Session } from "../../src/engine/session.ts";
import { readTable, type Rows } from "../../src/files/table.ts";
import { edit, fields } from "../../src/language/change.ts";
import { describe } from "../../src/language/operations.ts";

const engine = (await loadAlchemesh(await readFile(new URL("../../../../wasm/alchemesh.wasm", import.meta.url)))) as never;
const known = describe([{ names: ["text3d", "text"], usage: 'text3d("T", 1, 0.2)', keywords: [["text"], ["size", "h", "height"], ["depth", "d", "t"], ["font", "fontfile"]], first: [], about: "" }], new Session(engine).reference());
const list = (script: string, part: string, tables?: ReadonlyMap<string, Rows>) => fields(script, part, known, undefined, tables);
const said = (script: string, part: string) => list(script, part).map(({ step, label, value }) => `${step} ${label}: ${JSON.stringify(value)}`);
/** The field with this value, and the script after somebody writes another one there. */
function change(script: string, part: string, from: number | string, to: number | string): string {
  const [field, ...more] = list(script, part).filter(({ value }) => value === from);
  assert.ok(field && !more.length, `${part} has one ${from}: ${said(script, part).join(", ")}`);
  return edit(script, part, typeof to === "string" ? { kind: "text", field, value: to } : { kind: "number", field, value: to })!;
}

const CHART = `rows = [["May", 29], ["Jun", 31], ["Jul", 44]]
k = 10
def spot(i) = (i - 1) * 100
def bar(i) = box(70, 70, rows[i][1] * k, z0=0) | move(spot(i), 0, 0)
def value(i) = text3d("" + rows[i][1], 30, 8) | rot(90, 0, 0) | move(spot(i), -20, rows[i][1] * k + 19)
def name(i) = text3d(rows[i][0], 34, 6) | move(spot(i), -75, 3)
bar_2 = bar(1)
value_2 = value(1)
name_2 = name(1)
`;

test("the words of a text are a field, beside its numbers", () => {
  assert.deepEqual(said('sign = text3d("Olá, Avó", 12, 4) | move(1, 2, 3)', "sign").slice(0, 3), ['text3d text: "Olá, Avó"', "text3d size: 12", "text3d depth: 4"]);
  assert.equal(change('sign = text3d("Ana", 12, 4) # "Ana"', "sign", "Ana", "Avó"), 'sign = text3d("Avó", 12, 4) # "Ana"');
  // A name of a file or of a material is no word that the scene says.
  assert.ok(!said('sign = text3d("Ana", 12, 4, "Inter.ttf") | mat("ink")', "sign").some((field) => /ttf|ink/.test(field)));
});

test("words can have quotes, and the script still runs", () => {
  for (const words of ["it's", 'say "hi"', `it's "ok"`]) {
    const script = change('sign = text3d("Ana", 12, 4)', "sign", "Ana", words);
    const result = new Session(engine).run(script);
    assert.ok(result.ok, script);
    assert.equal(list(script, "sign").length > 0 && result.parts.length, 1, script);
  }
});

test("the value of June is in the list, and one change there moves the bar and its number", () => {
  const after = change(CHART, "value_2", 31, 48);
  assert.equal(after, CHART.replace('"Jun", 31', '"Jun", 48'));
  assert.equal(change(CHART, "name_2", "Jun", "June"), CHART.replace('"Jun"', '"June"'));
  const height = (script: string) => {
    const result = new Session(engine).run(script);
    assert.ok(result.ok);
    return Math.round(result.parts.find(({ name }) => name === "bar_2")!.measures!.size[2]);
  };
  assert.deepEqual([height(CHART), height(after)], [310, 480]);
});

test("what a call gives to a function has the name that the function uses", () => {
  assert.deepEqual(said(CHART, "value_2"), ["value i: 1", "text3d text: 31"]);
  // The shape comes first, through the pipe.
  assert.ok(said('def lift(m, by) = m | move(0, 0, by)\na = box(1, 1, 1) | lift(5)', "a").includes("lift by: 5"));
});

test("a value that a calculation makes has no field, and neither has one with more than one place", () => {
  assert.ok(!said(CHART, "bar_2").some((field) => /31|310/.test(field)), said(CHART, "bar_2").join());
  for (const script of [
    'n = 3\na = text3d("No. " + n, 1, 0.2)',
    'xs = [i * 2 for i in range(4)]\na = text3d("" + xs[1], 1, 0.2)',
    'xs = ["a", "b"]\nxs = ["c", "d"]\na = text3d(xs[0], 1, 0.2)',
    'xs = ["a", "b"]\na = text3d(xs[5], 1, 0.2)',
    'a = text3d(a, 1, 0.2)',
    'b = c\nc = b\na = text3d(b, 1, 0.2)',
    'def f(m) = m | cut(text3d(m, 1, 0.2))\na = box(1, 1, 1) | f()',
  ])
    assert.ok(!said(script, "a").some((field) => field.startsWith("text3d text")), script);
});

test("words are found through variables, functions, their defaults and the items before", () => {
  for (const [script, words, after] of [
    ['who = "Ana"\na = text3d(who, 1, 0.2)', "Ana", 'who = "Bo"\na = text3d(who, 1, 0.2)'],
    ['def sign(t="Ana") = text3d(t, 1, 0.2)\na = sign()', "Ana", 'def sign(t="Bo") = text3d(t, 1, 0.2)\na = sign()'],
    ['def sign(h, t) = text3d(t, h, 0.2)\na = sign(t="Ana", h=1)', "Ana", 'def sign(h, t) = text3d(t, h, 0.2)\na = sign(t="Bo", h=1)'],
    ['xs = ["Ana", "Cy"]\ndef f(i) = text3d(xs[i - 1], 1, 0.2)\na = f(1)', "Ana", 'xs = ["Bo", "Cy"]\ndef f(i) = text3d(xs[i - 1], 1, 0.2)\na = f(1)'],
    ['def mark(m, t) = m | cut(text3d(t, 1, 0.2))\na = box(1, 1, 1) | mark("Ana")', "Ana", 'def mark(m, t) = m | cut(text3d(t, 1, 0.2))\na = box(1, 1, 1) | mark("Bo")'],
    ["a = text3d('Ana', 1, 0.2)", "Ana", "a = text3d('Bo', 1, 0.2)"],
  ] as const)
    assert.equal(change(script, "a", words, "Bo"), after);
});

test("what is engraved in a part is one of its fields, also when a hidden shape has the words", () => {
  const vase = '_name = text3d("Ana", 12, 4) | rot(-90, 0, 0)\n_in = cyl(3, 9)\nvase = (cyl(30, 90) | cut(_in)) | cut(_name) | smooth(40)';
  assert.equal(change(vase, "vase", "Ana", "Avó"), vase.replace("Ana", "Avó"));
  // A shape that the scene shows has its own panel.
  assert.ok(!said('name = text3d("Ana", 12, 4)\nvase = cyl(30, 90) | cut(name)', "vase").some((field) => field.includes("Ana")));
});

test("a value that comes from a file is shown with its name", () => {
  const script = CHART.replace(/^rows = .*$/m, 'rows = load_csv("months.csv", header=true)');
  const tables = new Map([["months.csv", readTable(new TextEncoder().encode("month,value\nMay,29\nJun,31\n")).rows]]);
  const [field] = list(script, "value_2", tables).filter(({ file }) => file);
  assert.deepEqual([field.step, field.label, field.value, field.file], ["text3d", "text", 31, "months.csv"]);
  assert.equal(list(script, "name_2", tables).find(({ file }) => file)?.value, "Jun");
  // Without the file nobody knows.
  assert.ok(!list(script, "value_2").some(({ label }) => label === "text"));
});
