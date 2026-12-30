/** The numbers of the whole scene: which lines of a script a person can change with no part selected. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { findNumber, MATH, numbersOf } from "../../src/language/numbers.ts";

const names = (script: string) => numbersOf(script).map(({ name }) => name);

test("the numbers come in the order of the script, each with its value and what the line says about it", () => {
  const script = 'units("mm")\ngap = 0.2 # between the parts, for the printer\nW = -184\n# not about H\nH = 1e2 ## how high\na = box(W, H, gap)\n';
  assert.deepEqual(
    numbersOf(script).map(({ name, value, about, from, to }) => [name, value, about, script.slice(from, to)]),
    [["gap", 0.2, "between the parts, for the printer", "0.2"], ["W", -184, null, "-184"], ["H", 100, "how high", "1e2"]],
  );
});

for (const [what, script, expected] of [
  ["a sum, a list and a word are no numbers", 'a = 2 * 3\nb = [1, 2]\nc = "3"\nd = 4\ne = box(a, d, b[0])\nf = text3d(c, 1, 1)\n', ["d"]],
  ["a number that nothing reads stays out", "used = 1\nlost = 2\na = box(used, 1, 1)\n", ["used"]],
  ["a number that only another lost number reads stays out", "base = 1\nhalf = base / 2\na = box(3, 1, 1)\n", []],
  ["a number is used through others", "base = 1\nhalf = sqrt(base) / 2\na = box(half, 1, 1)\n", ["base"]],
  ["a number in the body of a function is used when something calls it", "r = 2\ns = 3\ndef leg(h) = cyl(r, h)\ndef lost(h) = cyl(s, h)\na = leg(5)\n", ["r"]],
  ["the name of an argument is not the number", "h = 1\nr = 2\na = cyl(r, h=5)\nb = box(1, 1, 1)\n", ["r"]],
  ["an argument of a function hides a number with its name", "h = 1\ndef leg(h) = cyl(2, h)\na = leg(5)\n", []],
  ["words and comments use nothing", 'n = 1\nm = 2\na = text3d("n", 1, 1) # m\n', []],
  ["a line without a name uses numbers too", 'n = 4\na = box(1, 1, 1)\ninst("a", at=[(n, 0, 0)])\n', ["n"]],
  ["a check alone changes nothing in the scene", "most = 9\na = box(1, 1, 1)\nassert volume(a) < most\n", []],
  ["a helper that nothing shows uses nothing", "n = 4\n_a = box(n, 1, 1)\nb = box(1, 1, 1)\n", []],
  ["a helper of a part uses its numbers", "n = 4\n_a = box(n, 1, 1)\nb = _a | move(1, 0, 0)\n", ["n"]],
  ["a part that is another name for a helper uses its numbers", "n = 4\n_a = box(n, 1, 1)\nb = _a\n", ["n"]],
  ["a function that only calculates makes no part", "n = 4\ndef half(x) = x / 2\nlost = half(n)\na = box(1, 1, 1)\n", []],
  ["a scene without such numbers has none", "a = box(1, 2, 3)\n", []],
  ["a line on more lines, and two on one", "a = 1; b = 2 # both\nc = box(a,\n  b, 1)\n", ["a", "b"]],
] as [string, string, string[]][])
  test(what, () => assert.deepEqual(names(script), expected));

test("a name with two values has each one for what is after it", () => {
  const script = "n = 1\na = box(n, 1, 1)\nn = 2\nb = box(n, 1, 1)\nn = 3\n";
  assert.deepEqual(numbersOf(script).map(({ value }) => value), [1, 2]);
});

test("a number is found again after somebody writes above it, and not when somebody changed it", () => {
  const script = "n = 1\na = box(n, 1, 1)\n";
  const [number] = numbersOf(script);
  assert.equal(findNumber(`ball = sphere(4)\n${script}`, number)?.from, number.from + "ball = sphere(4)\n".length);
  assert.equal(findNumber("n = 5\na = box(n, 1, 1)\n", number), null);
  assert.equal(findNumber("a = box(1, 1, 1)\n", number), null);
});

test("what only calculates is what the reference lists as such", () => {
  const page = readFileSync(new URL("../../../../docs/reference/operations.md", import.meta.url), "utf8");
  const [, section] = page.split("## `alchemesh spec --topic stdlib`");
  const listed = [...section.split("\n## ")[0].matchAll(/^\| ([^|]*) \| function \|/gm)].flatMap(([, names]) => [...names.matchAll(/`(\w+)`/g)].map(([, name]) => name));
  assert.ok(listed.includes("sqrt"));
  assert.deepEqual(listed.filter((name) => !MATH.has(name)), []);
});
