/** What the text of a part says about its measures, before anybody asks the engine. */
import { earlierOf, makerOf, PAINT, stepsOf } from "./change.ts";
import { type Argument, NUMBER, type Range } from "./reading.ts";
import { type Statement, statements } from "./statements.ts";

const TURNS = new Set(["rot", "rotate"]);
const MOVES = new Set(["move", "translate"]);
/** Operations that make a hole or a round corner. A scale along one side makes something else of those. */
const DELICATE = /\b(?:cut|sub|diff|smooth_cut|scut|cut2d|bevel|chamfer2d|fillet2d|smooth|smooth_add|sadd|shell|solidify|pipe|hollow_cyl|tube|arc_tube|torus|rrect|slot2d|thread|helix|gear|bevel_gear|worm|imprint|load_scene)\s*\(/;

const without = (script: string, pieces: Range[]): string => pieces.toSorted((a, b) => b.from - a.from).reduce((text, { from, to }) => text.slice(0, from) + text.slice(to), script);

/** The script with the part as it was before somebody turned it, and what turned it. */
export function straight(script: string, part: string): { script: string; isTurned: boolean; turns: string } {
  const away: Range[] = [];
  let name: string | null = part;
  while (name) {
    const steps = stepsOf(script, makerOf(script, name));
    if (!steps) break;
    let at = steps.length - 1;
    for (; at > 0; at--) {
      const step = steps[at].name ?? "";
      if (TURNS.has(step)) away.push({ from: steps[at - 1].to, to: steps[at].to });
      else if (!MOVES.has(step) && !PAINT.has(step)) break;
    }
    if (at > 0) break;
    const { args } = steps[0];
    const turn = args.findIndex((argument) => TURNS.has(argument.name ?? ""));
    // The name of the argument and the comma go with it.
    if (turn > 0) away.push({ from: args[turn - 1].to, to: args[turn].to });
    name = earlierOf(script, name);
  }
  return { script: without(script, away), isTurned: away.length > 0, turns: away.map(({ from, to }) => script.slice(from, to)).join() };
}

/** The statements that the part is made from, its own among them, in the order of the text. */
function sourcesOf(script: string, part: string): Statement[] {
  const byName = Map.groupBy(statements(script), ({ name }) => name);
  const known = new Set([part]);
  for (const name of known) {
    for (const statement of byName.get(name) ?? []) for (const word of codeOf(script, statement).match(/[A-Za-z_]\w*/g) ?? []) if (byName.has(word)) known.add(word);
  }
  return [...known].flatMap((name) => byName.get(name) ?? []).sort((a, b) => a.from - b.from);
}
const codeOf = (script: string, { from, to }: Range): string => script.slice(from, to).replace(/#[^\n]*|"[^"]*"|'[^']*'/g, "");

/** Whether the part, or anything that it is made from, has a hole or a corner that is not sharp. */
export const isDelicate = (script: string, part: string): boolean => sourcesOf(script, part).some((statement) => DELICATE.test(codeOf(script, statement)));

/** A script that makes this part and nothing else of the scene. */
export function only(script: string, part: string): string {
  const settings = statements(script).filter(({ name, from, to }) => name === null && /^(?:units?|include)\b/.test(script.slice(from, to)));
  return [...settings, ...sourcesOf(script, part)].sort((a, b) => a.from - b.from).map(({ from, to }) => script.slice(from, to)).join("\n");
}

/** Whether every part is where its own statements put it. A group, a rig and a loop can change parts that they only name. */
export const isAlone = (script: string): boolean => statements(script).every(({ name, from, to }) => name !== null || /^(?:units?|include|camera|light|sun)\b/.test(script.slice(from, to)));

/** Where a person has their height. `argument` is `null` when the script leaves it to the engine. */
export function personOf(script: string, part: string): { argument: Argument | null; at: number; isAlone: boolean; isScaled: boolean } | null {
  let name: string | null = part;
  let isScaled = false;
  while (name) {
    const [first, ...rest] = stepsOf(script, makerOf(script, name)) ?? [];
    isScaled ||= rest.some((step) => step.name === "scale");
    if (first?.name === "person") {
      const { args } = first;
      const named = args.findIndex((argument) => argument.name !== null);
      const argument = args.find((one) => one.name === "height") ?? (args[1]?.name === null ? args[1] : null);
      // Before the arguments with a name, which start where their name does.
      const head = first.from + /^person\s*\(\s*/.exec(script.slice(first.from, first.to))![0].length;
      return { argument, at: named === 0 || !args.length ? head : args[(named < 0 ? args.length : named) - 1].to, isAlone: !args.length, isScaled };
    }
    name = earlierOf(script, name);
  }
  return null;
}

/** Whether the part is a person, also when the script made them under another name first. */
export function isPerson(script: string, part: string): boolean {
  const seen = new Set<string>();
  for (let name = part; !seen.has(name); ) {
    if (personOf(script, name)) return true;
    seen.add(name);
    const [first] = stepsOf(script, makerOf(script, name)) ?? [];
    if (first) name = script.slice(first.from, first.to).trim();
  }
  return false;
}

/** In metres, as `height=` always is, whatever the unit of the scene. */
const PERSON = 1.7;

/**
 * How tall the person is, or `null` for any other part. `metre` is how long that is in the script. It is
 * no number when the script does not say it: a formula, or a scale after it.
 */
export function heightOf(script: string, part: string, metre: number): number | null {
  const person = personOf(script, part);
  if (!person) return null;
  if (person.isScaled) return Number.NaN;
  return Number(((person.argument ? Number(person.argument.text) : PERSON) * metre).toPrecision(6));
}

/** The script with another height for a person, in metres, or `null` when a formula or a scale gives it. */
export function withHeight(script: string, part: string, height: string): string | null {
  const person = personOf(script, part);
  if (!person || person.isScaled) return null;
  const { argument, at, isAlone } = person;
  if (argument) return NUMBER.test(argument.text) ? script.slice(0, argument.from) + height + script.slice(argument.to) : null;
  const isFirst = /\(\s*$/.test(script.slice(0, at));
  return `${script.slice(0, at)}${isFirst ? "" : ", "}height=${height}${isFirst && !isAlone ? ", " : ""}${script.slice(at)}`;
}
