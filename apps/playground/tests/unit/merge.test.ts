/** What an agent asks for, put into a script that a person changes at the same time. Every text here was written by hand. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { merge, place } from "../../src/language/merge.ts";

const FOREST = `units("m")
slope = 0.15 # how steep the ground is
land = box(12, 8, slope) | color(0.36, 0.42, 0.2)
ana = person(top=(0.75, 0.2, 0.12), at=(-4.5, 0, 0))
`;
const placed = (script: string, code: string, replace?: string) => {
  const made = place(script, code, replace);
  assert.ok("script" in made, JSON.stringify(made));
  return made.script;
};
const refused = (made: object) => {
  assert.ok("error" in made, JSON.stringify(made));
  return made.error as string;
};

test("a statement takes the place of the one with its name, and the comment of the line stays", () => {
  assert.equal(placed(FOREST, "slope = 0.05"), FOREST.replace("0.15", "0.05"));
  assert.equal(placed(FOREST, "slope = 0.05 # gentle"), FOREST.replace("0.15 # how steep the ground is", "0.05 # gentle"));
});

test("a new part goes to the end, and a new number before the statement that reads it", () => {
  assert.equal(placed(FOREST, "stone = sphere(0.3)"), FOREST + "stone = sphere(0.3)\n");
  assert.equal(placed(FOREST.trimEnd(), "# grey\nstone = sphere(0.3)\n  | color(0.5, 0.5, 0.5)"), FOREST + "# grey\nstone = sphere(0.3)\n  | color(0.5, 0.5, 0.5)\n");
  assert.equal(placed(FOREST, "wide = 9\nland = box(12, wide, slope)"), FOREST.replace("land = box(12, 8, slope) | color(0.36, 0.42, 0.2)", "wide = 9\nland = box(12, wide, slope)"));
  assert.equal(placed("", "a = box(1, 1, 1)"), "a = box(1, 1, 1)\n");
});

test("a statement that starts from its own name goes on after it", () => {
  assert.equal(placed(FOREST, "land = land | smooth()"), FOREST.replace("0.2)\nana", "0.2)\nland = land | smooth()\nana"));
  // The name of an argument, or a word in quotes, is not the part.
  assert.equal(placed("a = box(1, 1, 1)\n", 'a = text3d("a", height=1)'), 'a = text3d("a", height=1)\n');
});

test("del takes the lines of a part away", () => {
  assert.equal(placed(FOREST, 'del("ana")'), FOREST.replace(/ana.*\n/, ""));
  assert.equal(placed("a = box(1, 1, 1)\nb = a\na = a | flat()\n", 'del("a")'), "b = a\n");
});

test("a line without a name, or a part made in several steps, is replaced by its text", () => {
  const steps = "a = box(1, 1, 1)\nlight(at=(1, 1, 3))\na = a | flat()\nlight(at=(4, 1, 3))\n";
  assert.equal(placed(steps, "light(at=(2, 1, 3))", "light(at=(1, 1, 3))"), steps.replace("(1, 1, 3)", "(2, 1, 3)"));
  assert.equal(placed(steps, "", "light(at=(1, 1, 3))\n"), steps.replace("light(at=(1, 1, 3))\n", ""));
  assert.match(refused(place(steps, "a = sphere(1)")), /a = a \| flat\(\)/);
  assert.match(refused(place(steps, "light(at=(2, 1, 3))", "light(")), /2 times/);
  assert.match(refused(place(steps, "", "lamp")), /not in the script/);
});

const merged = (base: string, mine: string, now: string) => {
  const made = merge(base, mine, now);
  assert.ok("script" in made, JSON.stringify(made));
  return made.script;
};

test("what each of the two changed in other lines stays", () => {
  const green = FOREST.replace("0.75, 0.2, 0.12", "0.18, 0.49, 0.29");
  const now = green + "bench = box(2, 0.4, 0.5)\n";
  assert.equal(merged(FOREST, FOREST.replace("0.15", "0.05") + "stone = sphere(0.3)\n", now).split("\n").sort().join("\n"), (now.replace("0.15", "0.05") + "stone = sphere(0.3)\n").split("\n").sort().join("\n"));
  // The person put a line above, so every place moved.
  assert.equal(merged(FOREST, FOREST.replace("0.15", "0.05"), `# a walk\n${FOREST}`), `# a walk\n${FOREST.replace("0.15", "0.05")}`);
});

test("the same line on both sides is refused with its text of now, also in another place of the line", () => {
  const now = FOREST.replace("0.75, 0.2, 0.12", "0.18, 0.49, 0.29");
  const said = refused(merge(FOREST, FOREST.replace("-4.5", "-4"), now));
  assert.ok(said.includes("ana = person(top=(0.18, 0.49, 0.29), at=(-4.5, 0, 0))"), said);
  refused(merge(FOREST, FOREST.replace(/ana.*\n/, ""), now));
  refused(merge(FOREST, FOREST.replace("-4.5", "-4"), FOREST.replace(/ana.*\n/, "")));
  refused(merge(FOREST, `${FOREST}stone = sphere(1)\n`, `${FOREST}stone = box(1, 1, 1)\n`));
});

test("undo is the same merge the other way round", () => {
  const first = FOREST.replace("0.15", "0.05");
  const second = `${first}stone = sphere(0.3)\n`;
  const now = second.replace("0.75, 0.2, 0.12", "0.18, 0.49, 0.29");
  // The first of two changes goes, and the second and the outfit stay.
  assert.equal(merged(first, FOREST, now), now.replace("0.05", "0.15"));
  assert.equal(merged(second, first, now), now.replace("stone = sphere(0.3)\n", ""));
  assert.ok(refused(merge(first, FOREST, now.replace("0.05", "0.09"))).includes("slope = 0.09"));
});
