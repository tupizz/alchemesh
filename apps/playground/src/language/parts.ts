/**
 * Creates, copies, renames, deletes and moves whole parts by writing the script. The rest of the text
 * stays as it is, and so do the parts that nobody chose.
 */
import type { Vec3 } from "../engine/types.ts";
import { type Change, earlierOf, edit, makerOf, numberOf, setOf, splice, stepsOf, valueOf } from "./change.ts";
import { baseOf, COPIES, isSet } from "./copies.ts";
import { free, namesIn, toName } from "./names.ts";
import { takeOut } from "./one-copy.ts";
import { isDefinition, type Statement, statements } from "./statements.ts";

/** A name where a script uses it. */
interface Use {
  from: number;
  to: number;
  /** In a list of names, as `group("chair", ["leg"])` has. */
  isText: boolean;
  /** The steps of a person who takes it, from the last one: where they put it down, and where they take it. */
  steps?: { from: number; to: number }[];
}

/** The calls that name parts in quotes. */
const LISTS = new Set(["group"]);
const TOKENS = /#[^\n]*|"[^"]*"?|'[^']*'?|\d[\w.]*|[A-Za-z_]\w*|->|[=!<>]=|\S/g;

/** Every shape, with the size of its largest side. `at` is where it stands. A person is as large as in life. */
export const SHAPES = {
  box: (size, [x, y, z]) => `box(${list(size, size, size)}, at=(${list(x, y, z + size / 2)}))`,
  cylinder: (size, [x, y, z]) => `cyl(${list(size / 2, size)}, at=(${list(x, y, z + size / 2)}))`,
  sphere: (size, [x, y, z]) => `sphere(${write(size / 2)}, at=(${list(x, y, z + size / 2)}))`,
  cone: (size, [x, y, z]) => `cone(${list(size / 2, 0, size)}, at=(${list(x, y, z + size / 2)}))`,
  ring: (size, [x, y, z]) => `torus(${list(size * 0.4, size * 0.1)}, at=(${list(x, y, z + size * 0.1)}))`,
  text: (size, [x, y, z]) => `text3d("Text", ${list(size * 0.4, size * 0.1)}) | move(${list(x, y, z)})`,
  person: (_, at) => `person(at=(${list(...at)}))`,
} satisfies Record<string, (size: number, at: Vec3) => string>;

export type Shape = keyof typeof SHAPES;
export type PlaceOf = (part: string) => Vec3 | undefined;

interface Filled {
  min: Vec3;
  max: Vec3;
}

/** Where a new shape stands, and how large it is. */
interface Spot {
  size: number;
  at: Vec3;
  /** It stands on a part, so it needs no room beside one. */
  isOn?: boolean;
}

/** On top of a part, or next to everything that is there, on the same ground. It is small enough to be a part of the scene. */
export function spotFor(scene: Filled | null, under: Filled | null = null): Spot {
  if (!scene) return { size: 1, at: [0, 0, 0] };
  const { min, max } = scene;
  const quarter = Math.max(...max.map((value, i) => value - min[i]), 1e-6) / 4;
  const power = 10 ** Math.floor(Math.log10(quarter));
  const size = power * [5, 2, 1].find((step) => step * power <= quarter * (1 + 1e-9))!;
  const step = size / 10;
  const middle = ({ min, max }: Filled, axis: 0 | 1) => Math.round((min[axis] + max[axis]) / 2 / step) * step;
  if (under) return { size, at: [middle(under, 0), middle(under, 1), under.max[2]], isOn: true };
  return { size, at: [Math.ceil((max[0] + size) / step) * step, middle(scene, 1), min[2]] };
}

/** `metre` is how long a metre is in the script. */
export function add(script: string, shape: Shape, { size, at: [x, y, z], isOn }: Spot, metre = 1): { script: string; name: string } {
  const name = free(namesIn(script), `${shape}_1`);
  const start = script && !script.endsWith("\n") ? `${script}\n` : script;
  // Half a person is wider than the shapes that stand beside a small thing.
  const room = shape === "person" && !isOn ? Math.max(0, metre * 0.4 - size / 2) : 0;
  return { script: `${start}${name} = ${SHAPES[shape](size, [x + room, y, z])}\n`, name };
}

/** Another part for each of these, in the same place. */
export function copy(script: string, parts: readonly string[]): { script: string; names: string[] } {
  const names: string[] = [];
  let text = script;
  // The copy of one can get the name of another one that is gone, and is not that one.
  for (const part of parts.filter((name) => madeBy(script, name).length)) {
    const own = madeBy(text, part);
    const last = own.at(-1)!;
    // The copies of a set have its name and a number, so another set cannot have a number.
    const name = isSet(part) ? free(taken(text), `${baseOf(part)}_b`) : free(namesIn(text), part);
    // The lines before the last one changed the part, and the copy would do that twice.
    const value = isSet(part) ? textOf(...nameSet(text, last, name)) : own.length === 1 && !usesIn(text, part, last).some(({ from }) => from !== last.from) ? whole(text, part, last) : part;
    const end = text.indexOf("\n", last.to);
    const line = `${name} = ${value}`;
    text = end < 0 ? `${text}\n${line}` : `${text.slice(0, end + 1)}${line}\n${text.slice(end + 1)}`;
    names.push(isSet(part) ? name + COPIES : name);
  }
  return { script: text, names };
}

/** Gives the part the name that is closest to what a person wrote. */
export function rename(script: string, part: string, written: string): string {
  const name = toName(isSet(written) ? baseOf(written) : written);
  if (!name || name === part) return script;
  if (isSet(part)) {
    const maker = makerOf(script, part);
    if (!maker || name === baseOf(part)) return script;
    const next = free(taken(script), name);
    const [text] = nameSet(script, maker, next);
    return makerOf(script, baseOf(part)) === (maker.name === baseOf(part) ? maker : undefined) ? replace(text, baseOf(part), next) : text;
  }
  const earlier = earlierOf(script, part);
  const next = free(namesIn(script), name);
  const text = replace(script, part, next);
  return earlier ? replace(text, earlier, free(namesIn(text), `_${next}`)) : text;
}

/**
 * Takes the parts out of the scene. One that others are made from stays in the script, under a name
 * that starts with `_`, which the scene does not show. `placeOf` says where the scene has a copy of a set.
 */
export function remove(script: string, all: readonly string[], placeOf?: PlaceOf): string {
  const copies = all.filter((part) => numberOf(script, part) !== null);
  const parts = all.filter((part) => !copies.includes(part));
  let text = copies.reduce((text, copy) => takeOut(text, stepsOf(text, makerOf(text, copy)) ?? [], numberOf(text, copy)!, placeOf?.(copy)), script);
  const needed = neededOf(text, parts);
  const unused: string[] = [];
  for (const part of parts) {
    const earlier = earlierOf(text, part);
    const placed = isSet(part) ? makerOf(text, part) : undefined;
    // The name of the line stands for how many copies there are.
    if (placed?.name && usesOf(text, placed.name).length > 1) text = splice(text, valueOf(text, placed), "0");
    else if (needed.has(part)) text = replace(text, part, free(namesIn(text), `_${part}`), true);
    else {
      if (!isSet(part)) text = unlist(text, part);
      else if (!placed?.name || placed.name === baseOf(part)) text = unlist(text, baseOf(part));
      for (const statement of madeBy(text, part).toReversed()) text = cut(text, statement);
    }
    if (earlier) unused.push(earlier);
  }
  for (const name of unused) if (usesOf(text, name).length === 1) for (const statement of madeBy(text, name)) text = cut(text, statement);
  return text;
}

/**
 * Moves, turns or scales parts together. `null` when no statement makes one of them.
 *
 * A part can be made from another one: it stands on it, or it is cut by it. When both go, the one
 * that is made from the other must not go twice, so it keeps using what the other was before.
 * `change` is one for all of them, or gives each its own. `placeOf` says where the scene has a copy of a set.
 */
export function carry(script: string, parts: readonly string[], change: Change | ((part: string) => Change), placeOf?: PlaceOf): string | null {
  const start = parts.length > 1 ? apart(script, parts) : script;
  const all = statements(start);
  const makers = parts.map((part) => ({ part, maker: makerOf(start, part, all) }));
  // From the end, so that the statements before are still where they were.
  makers.sort((a, b) => (b.maker?.from ?? 0) - (a.maker?.from ?? 0));
  return makers.reduce((text: string | null, { part, maker }) => (text !== null && maker ? edit(text, part, typeof change === "function" ? change(part) : change, maker, placeOf?.(part)) : null), start);
}

/** Gives a part that others of these are made from a second name, for what it is before it goes. */
function apart(script: string, parts: readonly string[]): string {
  const all = statements(script).map((statement) => ({ ...statement, words: new Set(script.slice(statement.from, statement.to).match(/[A-Za-z_]\w*/g)) }));
  const sets = new Set(parts.filter((part) => isSet(part) || numberOf(script, part) !== null).map((part) => makerOf(script, part)?.from));
  // Another part, or something that the scene does not show, can stand between two of these. It stays where it is.
  const going = new Set(parts);
  const goes = ({ name, from }: Statement) => sets.has(from) || (name !== null && going.has(name));
  for (const one of all.toReversed()) if (goes(one)) for (const word of one.words) going.add(word);

  const used = namesIn(script);
  const pieces: { from: number; to: number; text: string }[] = [];
  for (const part of parts) {
    const last = all.findLastIndex(({ name }) => name === part);
    const users = all.slice(last + 1).filter((one) => goes(one) && one.words.has(part));
    const uses = users.flatMap((statement) => usesIn(script, part, statement)).filter(({ isText }) => !isText);
    if (last < 0 || !uses.length) continue;
    const earlier = free(used, `_${part}`);
    used.add(earlier);
    const { from, to } = all[last];
    const [rest] = /^[^\S\n]*(?:#[^\n]*)?(?=\n|$)/.exec(script.slice(to)) ?? [];
    const end = to + (rest?.length ?? 0);
    pieces.push({ from, to: from + part.length, text: earlier }, { from: end, to: end, text: `${rest === undefined ? "; " : "\n"}${part} = ${earlier}` });
    pieces.push(...uses.map((use) => ({ from: use.from, to: use.to, text: earlier })));
  }
  return pieces.toSorted((a, b) => b.from - a.from).reduce((text, { from, to, text: piece }) => text.slice(0, from) + piece + text.slice(to), script);
}

/** What makes the part, with what it was before in its place. */
function whole(script: string, part: string, statement: Statement): string {
  const value = textOf(script, statement);
  const earlier = earlierOf(script, part);
  const own = earlier ? madeBy(script, earlier) : [];
  const before = own.length === 1 ? textOf(script, own[0]) : "";
  return before && !/\b(?:if|for)\b/.test(before) ? before + value.slice(earlier!.length) : value;
}
const textOf = (script: string, statement: Statement): string => {
  const { from, to } = valueOf(script, statement);
  return script.slice(from, to);
};

/** The script with another name for the set that this statement places, and the statement in it. */
function nameSet(script: string, statement: Statement, name: string): [string, Statement] {
  const { args } = stepsOf(script, statement)![0];
  const given = args.find((one) => one.name === "name");
  const { to } = args.at(-1)!;
  const text = given ? splice(script, given, `"${name}"`) : splice(script, { from: to, to }, `, name="${name}"`);
  return [text, { ...statement, to: statement.to + text.length - script.length }];
}

/** The names that a new set cannot have. The one of a set can be only in quotes. */
const taken = (script: string): Set<string> => new Set([...namesIn(script), ...statements(script).flatMap((statement) => setOf(script, statement) ?? [])]);

/** Whether a joint holds the part, so that a move of the part alone would take it out of the joint. */
export const isJointed = (script: string, part: string): boolean =>
  statements(script).some(({ from, to }) => {
    const [, rest] = /^joint\s*\(\s*(?:"[^"]*"|'[^']*')\s*,([^]*)/.exec(script.slice(from, to)) ?? [];
    return rest !== undefined && (rest.includes(`"${part}"`) || rest.includes(`'${part}'`));
  });

/** The statements that make a part. */
export const madeBy = (script: string, part: string): Statement[] =>
  isSet(part) ? [makerOf(script, part) ?? []].flat() : statements(script).filter(({ name, from }) => name === part && !isDefinition(script, from));

// Reading

/** The parts that something needs which stays. */
function neededOf(script: string, parts: readonly string[]): Set<string> {
  const needed = new Set<string>();
  const sets = parts.filter(isSet).map((part) => makerOf(script, part));
  const all = statements(script).filter((statement) => !sets.includes(statement));
  for (let before = -1; before < needed.size; ) {
    before = needed.size;
    const staying = all.filter(({ name }) => !name || !parts.includes(name) || needed.has(name));
    for (const part of parts) if (staying.some((statement) => statement.name !== part && usesIn(script, part, statement).some(({ isText }) => !isText))) needed.add(part);
  }
  return needed;
}

/** Where a script says the name of the part, and means the part. */
export const usesOf = (script: string, part: string): Use[] => statements(script).flatMap((statement) => usesIn(script, part, statement));

function usesIn(script: string, part: string, statement: Statement): Use[] {
  const text = script.slice(statement.from, statement.to);
  // A macro that calls its own argument like this does not know the part.
  if (/^def\b/.test(text) && new RegExp(`^def\\s+\\w+\\s*\\([^)]*\\b${part}\\b`).test(text)) return [];
  const uses: Use[] = [];
  const tokens = [...text.matchAll(TOKENS)];
  const calls: string[] = [];
  tokens.forEach(({ 0: token, index }, i) => {
    const next = tokens[i + 1]?.[0];
    const from = statement.from + index;
    if ("([{".includes(token)) calls.push(token === "(" ? (tokens[i - 1]?.[0] ?? "") : (calls.at(-1) ?? ""));
    else if (")]}".includes(token)) calls.pop();
    else if (token === part) {
      const isArgument = next === "=" && calls.length > 0;
      if (!isArgument && next !== "(") uses.push({ from, to: from + token.length, isText: false });
    } else if (token.slice(1, -1) === part && /^["']/.test(token) && isStep(tokens, i - 3, "take")) {
      const put = tokens.findIndex((_, at) => at > i && (isStep(tokens, at, "put") || isStep(tokens, at, "take")));
      const steps = [i - 3, ...(isStep(tokens, put, "put") ? [put] : [])].map((at) => ({ from: statement.from + tokens[at].index, to: statement.from + endOf(tokens, at) }));
      uses.push({ from: from + 1, to: from + token.length - 1, isText: true, steps: steps.toReversed() });
    } else if (token.slice(1, -1) === part && /^["']/.test(token) && LISTS.has(calls.at(-1) ?? "") && tokens[i - 1]?.[0] !== "(") {
      uses.push({ from: from + 1, to: from + token.length - 1, isText: true });
    }
  });
  return uses;
}

/** Whether a step such as `("take", "cup")` of the moves of a person starts here. */
const isStep = (tokens: RegExpExecArray[], at: number, name: string): boolean => tokens[at]?.[0] === "(" && tokens[at + 1]?.[0].slice(1, -1) === name && tokens[at + 2]?.[0] === ",";

/** Where what this bracket opens ends in the text. */
function endOf(tokens: RegExpExecArray[], open: number): number {
  let depth = 0;
  const close = tokens.findIndex(({ 0: token }, at) => at >= open && (depth += "([{".includes(token) ? 1 : ")]}".includes(token) ? -1 : 0) === 0);
  return close < 0 ? tokens[open].index + 1 : tokens[close].index + 1;
}

/** Takes the part out of the lists of names, and out of the hands of everybody. */
function unlist(script: string, part: string): string {
  let text = script;
  for (let use; (use = usesOf(text, part).findLast(({ isText }) => isText)); ) {
    for (const { from, to } of use.steps ?? [{ from: use.from - 1, to: use.to + 1 }]) {
      const after = /^\s*,\s*/.exec(text.slice(to))?.[0].length ?? 0;
      const before = after ? 0 : (/,\s*$/.exec(text.slice(0, from))?.[0].length ?? 0);
      // One move can be there without a list around it.
      const isAlone = use.steps && /=\s*$/.test(text.slice(0, from));
      text = isAlone ? `${text.slice(0, from)}()${text.slice(to)}` : text.slice(0, from - before) + text.slice(to + after);
    }
  }
  return text;
}

// Writing

/** `isHidden` takes the part out of the lists, which only know what the scene shows. */
function replace(script: string, part: string, name: string, isHidden = false): string {
  let text = isHidden ? unlist(script, part) : script;
  for (const { from, to } of usesOf(text, part).toReversed()) text = text.slice(0, from) + name + text.slice(to);
  return text;
}

/** Removes a statement, with its line when it has one for itself. */
function cut(script: string, { from, to }: Statement): string {
  const next = /^[ \t]*;[ \t]*/.exec(script.slice(to));
  if (next) return script.slice(0, from) + script.slice(to + next[0].length);
  const previous = /[ \t]*;[ \t]*$/.exec(script.slice(0, from));
  if (previous) return script.slice(0, previous.index) + script.slice(to);
  const end = script.indexOf("\n", to);
  return script.slice(0, from) + (end < 0 ? "" : script.slice(end + 1));
}

/** Short, and without the noise of floating point. */
const write = (value: number): string => String(Number(value.toPrecision(6)));
const list = (...values: number[]): string => values.map(write).join(", ");
