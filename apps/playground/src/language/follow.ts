/**
 * Finds where a script writes a value that a step takes from somewhere else: a variable, an item of a
 * list, or what a call gives to a function of the script. Only what gets there as it is counts. After
 * any calculation there is no single place that a person could change instead.
 */
import { cellsOf } from "../files/table.ts";
import { call, NUMBER, type Range, split, type Step } from "./reading.ts";
import { isDefinition, statements } from "./statements.ts";

/** The rows of the tables that a script loads, by the name of the file. */
export type Tables = ReadonlyMap<string, readonly string[]>;

export interface Written extends Range {
  value: number | string;
  /** How the script calls the place, such as `leg_h` or `rows[5][1]`, when it is not where the step is. */
  variable?: string;
  /** The file that has it. The script cannot change it there. */
  file?: string;
}

/** What each argument of a function is where it was called. `null` for the shape that comes through `|`. */
export type Scope = ReadonlyMap<string, { range: Range; scope: Scope } | null>;
export const OUTSIDE: Scope = new Map();

interface Place {
  range: Range;
  scope: Scope;
  variable?: string;
  /** In a table that comes from a file: the row, and then the value. */
  file?: { name: string; row: (number | string)[]; value?: number | string };
}
interface Macro {
  params: { name: string; otherwise: Range | null }[];
  body: Range;
}

const TEXT = /^(?:"[^"\n]*"|'[^'\n]*')$/;
const NAME = /^[A-Za-z_]\w*$/;
/** What `"" + 5` starts with, to write a number as text. */
const NOTHING = /^(?:""|'')$/;
/** Names that lead to each other have no end. */
const DEEPEST = 16;

export class Follower {
  #script: string;
  #tables: Tables;
  /** Where the value of each name is. One that the script changes later on has several. */
  #values = new Map<string, Range[]>();
  #macros = new Map<string, Macro>();

  constructor(script: string, tables: Tables = new Map()) {
    this.#script = script;
    this.#tables = tables;
    for (const { name, from, to } of statements(script)) {
      if (!name) continue;
      if (isDefinition(script, from)) this.#define(name, { from, to });
      else {
        const [head] = /^\w+\s*=\s*/.exec(script.slice(from, to)) ?? [""];
        this.#values.set(name, [...(this.#values.get(name) ?? []), { from: from + head.length, to }]);
      }
    }
  }

  #define(name: string, { from, to }: Range): void {
    const start = this.#script.indexOf(name, from + 3);
    const equals = split(this.#script, { from: start, to }, "=")[0];
    const { name: called, args } = call(this.#script, equals);
    if (!called) return;
    const params = args.map((argument) => (argument.name === null ? { name: argument.text, otherwise: null } : { name: argument.name, otherwise: argument }));
    const after = this.#script.indexOf("=", equals.to) + 1;
    if (after) this.#macros.set(name, { params, body: { from: after, to } });
  }

  /** The number or the words that this ends up as. `null` when that is written in no single place. */
  find(range: Range, scope: Scope = OUTSIDE): Written | null {
    const place = this.#go({ range, scope }, 0);
    if (!place) return null;
    const { range: at, variable, file } = place;
    if (file) return file.value === undefined ? null : { ...at, value: file.value, variable, file: file.name };
    const text = this.#script.slice(at.from, at.to);
    const value = NUMBER.test(text) ? Number(text) : TEXT.test(text) ? text.slice(1, -1) : null;
    return value === null ? null : { ...at, value, ...(variable !== undefined && { variable }) };
  }

  /** The same for what a text says: `"" + rows[5][1]` writes a number as it is. */
  words(range: Range, scope: Scope = OUTSIDE): Written | null {
    const said = split(this.#script, range, "+").filter(({ from, to }) => !NOTHING.test(this.#script.slice(from, to)));
    return said.length === 1 ? this.find(said[0], scope) : null;
  }

  /** What a function of the script does, with what this call gives to it. */
  inside({ name, args }: Step, scope: Scope, isPiped: boolean): { body: Range; scope: Scope } | null {
    const macro = name !== null && !scope.has(name) ? this.#macros.get(name) : undefined;
    if (!macro) return null;
    const given = new Map<string, { range: Range; scope: Scope } | null>(macro.params.map(({ name, otherwise }) => [name, otherwise && { range: otherwise, scope: OUTSIDE }]));
    const places = this.names(name, isPiped);
    args.forEach((argument, i) => {
      const param = argument.name ?? places[i];
      if (given.has(param)) given.set(param, { range: argument, scope });
    });
    return { body: macro.body, scope: given };
  }

  /** What a function of the script calls the arguments that have no name in the call. */
  names(macro: string | null, isPiped: boolean): string[] {
    return (this.#macros.get(macro ?? "")?.params ?? []).map(({ name }) => name).slice(isPiped ? 1 : 0);
  }

  /** The value of a name, when the script gives it one only once. */
  valueOf(name: string): Range | null {
    const values = this.#values.get(name) ?? [];
    return values.length === 1 ? values[0] : null;
  }

  /** Follows names and items until something is written there. */
  #go({ range, scope, variable }: Place, depth: number): Place | null {
    if (depth > DEEPEST) return null;
    const text = this.#script.slice(range.from, range.to);
    if (NAME.test(text)) {
      if (scope.has(text)) {
        const given = scope.get(text);
        return given ? this.#go({ ...given, variable }, depth + 1) : null;
      }
      const values = this.#values.get(text);
      const last = values?.at(-1);
      // The last number is the one that the panel always had. A list that changes on the way can have been another one.
      if (!last || (values!.length > 1 && !NUMBER.test(this.#script.slice(last.from, last.to)))) return null;
      return this.#go({ range: last, scope: OUTSIDE, variable: text }, depth + 1);
    }
    const item = this.#item(range);
    if (!item) return { range, scope, variable };
    const list = this.#go({ range: item.list, scope }, depth + 1);
    const at = this.#index(item.index, scope, depth);
    if (!list || at === null) return null;
    const next = `${list.variable ?? ""}[${at}]`;
    if (list.file) {
      const value = list.file.value === undefined ? list.file.row[at] : undefined;
      return value === undefined ? null : { ...list, variable: next, file: { ...list.file, value } };
    }
    const table = this.#table(list.range);
    if (table) {
      const row = table.row(at);
      return row && { ...list, variable: next, file: { name: table.name, row } };
    }
    const items = this.#items(list.range);
    if (!items?.[at]) return null;
    return this.#go({ range: items[at], scope: list.scope, variable: next }, depth + 1);
  }

  /** `rows[i][1]` is the item `1` of `rows[i]`. */
  #item({ from, to }: Range): { list: Range; index: Range } | null {
    if (this.#script[to - 1] !== "]") return null;
    const head = /^[A-Za-z_]\w*/.exec(this.#script.slice(from, to))?.[0];
    if (!head) return null;
    let [at, last] = [from + head.length, from + head.length];
    while (at < to) {
      const end = this.#script[at] === "[" ? this.#closing(at, to) : -1;
      if (end < 0) return null;
      [last, at] = [at, end + 1];
    }
    return { list: { from, to: last }, index: { from: last + 1, to: to - 1 } };
  }

  #closing(from: number, to: number): number {
    let depth = 0;
    for (let i = from; i < to; i++) {
      const c = this.#script[i];
      if (c === '"' || c === "'") while (++i < to && this.#script[i] !== c);
      else if ("([{".includes(c)) depth++;
      else if (")]}".includes(c) && --depth === 0) return i;
    }
    return -1;
  }

  /** Which item it is can be calculated, because that changes no value. */
  #index(range: Range, scope: Scope, depth: number): number | null {
    const [, left, sign, by] = /^(.+?)\s*([+-])\s*(\d+)\s*$/s.exec(this.#script.slice(range.from, range.to)) ?? [];
    const place = this.#go({ range: left ? { from: range.from, to: range.from + left.length } : range, scope }, depth + 1);
    const text = place && this.#script.slice(place.range.from, place.range.to);
    if (!text || !/^\d+$/.test(text)) return null;
    const at = Number(text) + (left ? Number(`${sign}${by}`) : 0);
    return at >= 0 ? at : null;
  }

  /** The rows that `load_csv` gives. */
  #table(range: Range): { name: string; row: (at: number) => (number | string)[] | null } | null {
    const { name: called, args } = call(this.#script, range);
    if (called !== "load_csv") return null;
    const given = (names: string[], place: number) => args.find(({ name }) => name && names.includes(name)) ?? (args[place]?.name === null ? args[place] : undefined);
    const text = (argument?: Range) => argument && this.find(argument)?.value;
    const [file, separator = ","] = [text(given(["path", "file"], 0)), text(given(["sep", "delimiter"], 2))];
    const lines = this.#tables.get(String(file));
    const header = given(["header"], 1)?.text ?? "false";
    // An option that is calculated can be anything.
    if (!lines || typeof separator !== "string" || !/^(?:true|false)$/i.test(header)) return null;
    const first = /^true$/i.test(header) ? 1 : 0;
    return { name: String(file), row: (at) => (lines[at + first] === undefined ? null : cellsOf(lines[at + first], separator)) };
  }

  /** `null` for a list that a loop makes. */
  #items({ from, to }: Range): Range[] | null {
    if (!"[(".includes(this.#script[from]) || this.#closing(from, to) !== to - 1) return null;
    const items = split(this.#script, { from: from + 1, to: to - 1 }, ",");
    return items.some((item) => /\bfor\b/.test(this.#script.slice(item.from, item.to).replace(/"[^"]*"|'[^']*'/g, ""))) ? null : items;
  }
}
