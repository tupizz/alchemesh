/** The numbers of the whole scene: the lines of a script that only give a name to a number, as in `gap = 0.2`. */
import { NUMBER, type Range } from "./reading.ts";
import { isDefinition, type Statement, statements } from "./statements.ts";

export interface SceneNumber extends Range {
  name: string;
  value: number;
  /** What the comment at the end of its line says. */
  about: string | null;
}

/** What only calculates. Anything else that is called makes a shape, places it or draws it. A test compares it with the reference. */
export const MATH = new Set(["abs", "acos", "asin", "atan", "atan2", "ceil", "clamp", "concat", "cos", "deg", "exp", "floor", "hypot", "len", "lerp", "linspace", "log", "max", "min", "pow", "rad", "rand", "rev", "round", "sign", "sin", "smoothstep", "sqrt", "sum", "tan", "range"]);
const SAID = /#[^\n]*|"[^"\n]*"|'[^'\n]*'/g;
/** A name that is read. `h=5` in a call is the name of an argument. */
const READ = /(?<![\w.])([A-Za-z_]\w*)(?!\w|\s*=[^=])/g;

/** Those that something in the scene uses, in the order of the script. */
export function numbersOf(script: string): SceneNumber[] {
  const all = statements(script);
  const numbers = new Map(all.flatMap((statement) => {
    const number = read(script, statement);
    return number ? [[statement, number]] : [];
  }));
  if (!numbers.size) return [];
  const used = usedIn(script, all, numbers);
  return [...numbers].filter(([statement]) => used.has(statement)).map(([, number]) => number);
}

/** Where that number is after somebody else changed the script. `null` when it is gone or has another value. */
export function findNumber(script: string, { name, value, from }: SceneNumber): SceneNumber | null {
  const alike = numbersOf(script).filter((number) => number.name === name && number.value === value);
  return alike.length === 1 ? alike[0] : (alike.find((number) => number.from === from) ?? null);
}

function read(script: string, { name, from, to }: Statement): SceneNumber | null {
  if (!name || isDefinition(script, from)) return null;
  const at = script.indexOf("=", from) + 1;
  const start = at + (/^\s*/.exec(script.slice(at, to))?.[0].length ?? 0);
  // A number is short, and a motion can have millions of characters.
  if (to - start > 40 || !NUMBER.test(script.slice(start, to))) return null;
  const about = /^[ \t]*#+[ \t]*([^\n]*)/.exec(script.slice(to, to + 400))?.[1].trim();
  return { name, value: Number(script.slice(start, to)), about: about || null, from: start, to };
}

/** Everything that leads to a part, a place, a light or a camera. */
function usedIn(script: string, all: readonly Statement[], numbers: ReadonlyMap<Statement, SceneNumber>): Set<Statement> {
  const makers = new Map<string, number[]>();
  all.forEach(({ name }, i) => name && makers.set(name, [...(makers.get(name) ?? []), i]));
  const texts = new Map<number, string>();
  const textOf = (i: number) => {
    const known = texts.get(i) ?? script.slice(all[i].from, all[i].to).replace(SAID, " ");
    texts.set(i, known);
    return known;
  };
  /** The statements that this one takes a name from. */
  const readBy = (i: number): number[] => {
    if (numbers.has(all[i])) return [];
    const isFunction = isDefinition(script, all[i].from);
    const own = isFunction ? new Set(/\(([^)]*)\)/.exec(textOf(i))?.[1].match(/[A-Za-z_]\w*(?=\s*(?:[=,]|$))/g)) : null;
    return [...new Set([...textOf(i).matchAll(READ)].map(([, name]) => name))].flatMap((name) => {
      if (own?.has(name)) return [];
      const places = makers.get(name) ?? [];
      // A function reads what its names have when it is called, and that can be later.
      return isFunction ? places : places.filter((at) => at < i).slice(-1);
    });
  };
  /** Whether it makes something to see, itself or through what it reads. */
  const shapes = new Map<number, boolean>();
  const isShape = (i: number): boolean => {
    const known = shapes.get(i);
    if (known !== undefined) return known;
    // A function that calls itself says nothing new about itself.
    shapes.set(i, false);
    const calls = [...textOf(i).matchAll(/([A-Za-z_]\w*)\s*\(/g)].map(([, called]) => called);
    const is = !numbers.has(all[i]) && (calls.some((called) => !MATH.has(called) && !makers.has(called) && called !== all[i].name) || readBy(i).some(isShape));
    shapes.set(i, is);
    return is;
  };
  const shows = ({ name, from }: Statement, i: number) => (name ? !name.startsWith("_") && !isDefinition(script, from) && isShape(i) : !/^assert\b/.test(textOf(i)));
  const used = new Set<Statement>();
  const next = all.flatMap((statement, i) => (shows(statement, i) ? [i] : []));
  for (let i = next.pop(); i !== undefined; i = next.pop()) {
    if (used.has(all[i])) continue;
    used.add(all[i]);
    next.push(...readBy(i));
  }
  return used;
}
