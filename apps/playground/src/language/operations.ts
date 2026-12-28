/**
 * What the page says about each operation of the language. Almost nothing is written here by hand: the names
 * come from the reference pages in `docs/`, and how to write a call from the engine itself.
 */

/** One operation, as the reference pages list it. */
export interface Row {
  /** The first one is the one that we teach. */
  names: string[];
  usage: string;
  /** Each argument, with every name that it has. */
  keywords: string[][];
  /** The names that it has only as a function, where the first argument is what a step gets from the chain. */
  first: string[];
  about: string;
}

export interface Operation {
  names: string[];
  /** How to write it, or "" when no reference shows it. */
  usage: string;
  /** One sentence, or "" when no reference has one. */
  about: string;
  /** What each argument is, by its place in the call. */
  places: string[];
  /** The same for a step in a chain. */
  piped: string[];
  /** What each argument is, by any of its names. */
  words: Map<string, string>;
}

export type Operations = ReadonlyMap<string, Operation>;

const LONGEST_ABOUT = 140;

/** Reads the table of all operations, and the sentences about the shapes that everything starts with. */
export function readRows(operations: string, language: string): Row[] {
  const about = new Map<string, string>();
  for (const [name, , notes] of table(section(language, /^## Core .* primitives$/m))) about.set(ticks(name)[0], sentence(notes));
  const rows = table(operations.split(/^## Arguments that/m)[0]).map(([names, , usage, keywords]): Row => {
    const all = ticks(names);
    return {
      names: all,
      // Some have more than one form, and the first one is enough to begin.
      usage: (ticks(usage)[0] ?? "").replaceAll("\\|", "|").split(/(?<=\)) (?:\||or) /)[0],
      keywords: keywords.split(/, |<br>/).map(ticks).filter((group) => group.length > 0),
      first: firstOf(keywords),
      about: all.map((name) => about.get(name)).find(Boolean) ?? "",
    };
  });
  if (!rows.length || !about.size) throw new Error("The reference pages of the operations changed their form.");
  return rows;
}

/** Every name of every operation, with what the engine adds about it. */
export function describe(rows: Row[], reference: string): Operations {
  const calls = new Map<string, string>();
  for (const [call, name, list] of reference.matchAll(/\b([a-z]\w*)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g)) {
    if (!calls.has(name) || calls.get(name) === `${name}()`) calls.set(name, list ? call : `${name}()`);
  }
  const lines = new Map<string, string>();
  for (const [, start, text] of reference.matchAll(/^- (`.*?`(?: \([^)]*\))?(?:(?:, | or | \/ )`.*?`)*) — (.*)$/gm)) {
    const names = ticks(start).map((one) => /^\w+/.exec(one)?.[0] ?? "");
    // A line about two operations says what both do together, and that is wrong for each of them.
    if (new Set(names).size === 1 && !lines.has(names[0])) lines.set(names[0], sentence(text));
  }
  const all = new Map<string, Operation>();
  for (const { names, usage, keywords, first, about } of rows) {
    const call = spaced(usage || (names.map((name) => calls.get(name)).find(Boolean) ?? ""));
    const words = new Map(keywords.flatMap((group) => group.map((name) => [name, readable(group)] as const)));
    const own = argumentsOf(call).map((argument, i) => /^[A-Za-z_]\w*(?=\s*(?:[=[]|$))/.exec(argument)?.[0] ?? keywords[i]?.[0]);
    const places = own.map((name) => (name ? (words.get(name) ?? readable([name])) : ""));
    const operation = { names, usage: call, about: about || (names.map((name) => lines.get(name)).find(Boolean) ?? ""), places, piped: first.includes(own[0]) ? places.slice(1) : places, words };
    for (const name of names) all.set(name, operation);
  }
  return all;
}

/** The names of the first argument, when a step does not have it: "function: `points`/`pts`, `z0`<br>step: `z0`". */
function firstOf(keywords: string): string[] {
  const [, asFunction, asStep] = /^function: (.*)<br>step: (.*)$/.exec(keywords) ?? [];
  if (!asFunction) return [];
  const [first] = asFunction.split(", ").map(ticks);
  const others = ticks(asStep);
  return first.some((name) => others.includes(name)) ? [] : first;
}

/** What the heights are that a shape starts and ends at. Their names in the script say nothing to anybody else. */
const HEIGHTS: Record<string, string> = { z0: "bottom", z1: "top" };

/** The name of an argument that says the most: `r` is also `radius`. The first one is the one that we teach. */
export function readable(names: string[]): string {
  const [taught] = names;
  if (HEIGHTS[taught]) return HEIGHTS[taught];
  const longest = (some: string[]) => some.reduce((best, name) => (name.length > best.length ? name : best), "");
  const whole = longest(names.filter((name) => !name.includes("_") && abbreviates(taught, name)));
  if (whole.length > taught.length) return whole;
  const name = taught.length > 2 ? taught : longest(names.filter((one) => /[A-Za-z]{3}/.test(one))) || taught;
  return name.replaceAll("_", " ");
}

const abbreviates = (short: string, long: string): boolean => {
  let at = 0;
  for (const letter of long) if (letter === short[at]) at++;
  return at === short.length;
};

function section(page: string, title: RegExp): string {
  const [, after = ""] = page.split(title);
  return after.split(/^## /m)[0];
}

/** The rows of the tables in a page, without their heads. */
function table(page: string): string[][] {
  return [...page.matchAll(/^\| `.*\|$/gm)].map(([line]) =>
    line
      .slice(1, -1)
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim()),
  );
}

const ticks = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map(([, inside]) => inside);

/** The first sentence, without the marks of the page and what is in brackets. */
function sentence(text: string): string {
  // It is about an argument, and not about the operation.
  if (text.startsWith("`")) return "";
  const plain = text.replace(/`|\*\*|\\/g, "");
  const first = plain.split(/ \(|; |: |\. |\.$/)[0].trim();
  if (first.length > LONGEST_ABOUT) return "";
  return first.charAt(0).toUpperCase() + first.slice(1);
}

const spaced = (call: string) => call.replace(/,(?=[^\s"])/g, ", ");

/** What stands between the commas that are not inside of something else. */
function argumentsOf(call: string): string[] {
  const inside = call.slice(call.indexOf("(") + 1, call.lastIndexOf(")"));
  const found: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i <= inside.length; i++) {
    if ("([{".includes(inside[i] ?? " ")) depth++;
    else if (")]}".includes(inside[i] ?? " ")) depth--;
    else if ((i === inside.length || inside[i] === ",") && depth === 0) {
      if (i > from) found.push(inside.slice(from, i).trim());
      from = i + 1;
    }
  }
  return found;
}
