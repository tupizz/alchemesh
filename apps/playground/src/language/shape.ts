/** What the text of a part says about its measures, before anybody asks the engine. */
import { earlierOf, makerOf, PAINT, stepsOf } from "./change.ts";
import { free, namesIn } from "./names.ts";
import { type Argument, NUMBER, type Range, type Step } from "./reading.ts";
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

/** Tells the names of everything that a part is made from, its own among them. Each statement is read once, for all the parts that need it. */
export function namesBehind(script: string): (part: string) => ReadonlySet<string> {
  const byName = Map.groupBy(statements(script), ({ name }) => name);
  const words = new Map<string, string[]>();
  const wordsIn = (name: string) => {
    let found = words.get(name);
    if (!found) words.set(name, (found = (byName.get(name) ?? []).flatMap((statement) => codeOf(script, statement).match(/[A-Za-z_]\w*/g) ?? []).filter((word) => byName.has(word))));
    return found;
  };
  return (part) => {
    const known = new Set([part]);
    for (const name of known) for (const word of wordsIn(name)) known.add(word);
    return known;
  };
}

/** The statements that the part is made from, its own among them, in the order of the text. */
function sourcesOf(script: string, part: string): Statement[] {
  const known = namesBehind(script)(part);
  return statements(script).filter(({ name }) => name !== null && known.has(name));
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

const CUTS = new Set(["cut", "sub", "diff"]);

/** One hole for many. `body` is what the holes are cut from, and `tools` has a set of copies for each cut. */
export interface Drilled {
  body: string;
  tools: string[];
}

/**
 * The script with one hole wherever a part gets several, one after the other or in one list. The tools of all of
 * them are beside it. `null` when no part has that many.
 */
export function withOneHole(script: string, part: string): { script: string; drilled: Drilled[] } | null {
  const used = namesIn(script);
  const named = (wanted: string) => {
    const name = free(used, wanted);
    used.add(name);
    return name;
  };
  const drilled: Drilled[] = [];
  let text = script;
  // From the end, so that the places before it stay.
  for (const statement of sourcesOf(script, part).toReversed()) {
    const steps = stepsOf(script, statement) ?? [];
    const isCut = (step: Step | undefined) => CUTS.has(step?.name ?? "") && !!step!.args.length;
    const first = steps.findIndex((step, i) => i > 0 && isCut(step));
    if (first < 0) continue;
    const next = steps.findIndex((step, i) => i > first && !isCut(step));
    const cuts = steps.slice(first, next < 0 ? steps.length : next);
    const [{ from, to, args }] = cuts;
    const place = args.find(({ name }) => name === "at");
    // `(1, 2, 3)` is one place. Anything else can be a list of them.
    const isList = !!place && !place.text.startsWith("(");
    if (cuts.length === 1 && !isList) continue;
    const body = named("body");
    const tools = cuts.map(() => named("tool"));
    const copies = cuts.map(({ args }, i) => `${tools[i]} = inst(${script.slice(args[0].start, args.at(-1)!.to)}${args.some(({ name }) => name === "at") ? "" : ", at=(0, 0, 0)"}, name="${tools[i]}")\n`);
    const one = isList ? `${script.slice(from, place.to)}[0]${script.slice(place.to, to)}` : script.slice(from, to);
    const shape = script.slice(steps[0].from, steps[first - 1].to);
    text = `${text.slice(0, statement.from)}${body} = ${shape}\n${copies.join("")}${statement.name} = ${body} | ${one}${text.slice(cuts.at(-1)!.to)}`;
    drilled.push({ body, tools });
  }
  return drilled.length ? { script: text, drilled } : null;
}

/** The parts of the scene that read what the script says there, in their own lines or in those that they are made from. */
export const readersOf = (script: string, at: number, parts: Iterable<string>): string[] =>
  [...parts].filter((part) => sourcesOf(script, part).some(({ from, to }) => from <= at && at < to));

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
