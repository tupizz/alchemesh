/** What stands in a line as one thing: a number, a colour, a place. Half of one means nothing. */
import { type Difference, difference } from "./replace.ts";

const NUMBER = String.raw`(?:(?<![\w)\].])-)?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;
const STRING = String.raw`"[^"\n]*"|'[^'\n]*'`;
/** `(1, 2, 3)`, but not what a call takes. */
const TUPLE = String.raw`(?<!\w)\(\s*${NUMBER}(?:\s*,\s*${NUMBER})+\s*,?\s*\)`;
/** A step that says one thing about the part, with its bar. */
const STEP = String.raw`[ \t]*\|[ \t]*(?:color|mat|material|move|rot|scale)\((?:${STRING}|\([^()\n]*\)|[^()"'\n])*\)`;
const TOKEN = new RegExp(String.raw`${STEP}|${TUPLE}|${STRING}|[A-Za-z_]\w*|${NUMBER}|\s|[^\s]`, "gu");
const VALUE = new RegExp(`^(?:${STEP}|${TUPLE}|${STRING}|${NUMBER})$`);
const NEW_STEP = new RegExp(String.raw`^\n?${STEP}\n?$`);

/** Whether one value takes the place of another, or a step comes or goes. */
export const isValue = (before: string, after: string): boolean => (before && after ? VALUE.test(before) && VALUE.test(after) : NEW_STEP.test(before || after));

/** What a new step is about: two people who give one part a colour mean the same thing, and a colour and a place are two. */
export const kindOf = (step: string): string => /^\s*\|\s*(\w+)/.exec(step)?.[1] ?? "";

/** Whether both say the same thing about the same place, maybe with other numbers. */
export const isSame = (a: string, b: string) => a === b || (isValue(a, b) && kindOf(a) === kindOf(b));
export const isStep = (token: string) => NEW_STEP.test(token);
/** Whether a step of the same kind as this one is in the text. */
export const isSameStep = (step: string, text: string): boolean => isStep(step) && tokensOf(text).some((token) => isStep(token) && isSame(step, token));

/** More pieces than this in one line are not from a hand that holds a value or two. */
const MOST = 8;
/** To look for the values in a longer line takes too long while a hand waits. */
const LONGEST = 20_000;

export const tokensOf = (text: string): string[] => text.match(TOKEN) ?? [];

/** Puts the values of two lines beside each other. Steps may come and go between them. `null` when more than that is new. */
function pairs(old: string[], now: string[]): [before: string, after: string][] | null {
  const found: [string, string][] = [];
  let [i, j] = [0, 0];
  while (i < old.length || j < now.length) {
    const [a, b] = [old[i] ?? "", now[j] ?? ""];
    if (a && b && isSame(a, b)) found.push([old[i++], now[j++]]);
    else if (isStep(b) && !(isStep(a) && old.slice(i).some((step) => isStep(step) && isSame(step, b)))) found.push(["", now[j++]]);
    else if (isStep(a)) found.push([old[i++], ""]);
    else return null;
  }
  return found;
}

const WORD = /^[^\W\d]\w*$/;

/** One piece for all of it. A word can start or end in the middle, because somebody else can write in the rest of it. */
function inWords(old: string[], now: string[], at: number): Difference {
  const [was, is] = [old.join(""), now.join("")];
  const { from, to } = difference(was, is);
  const start = [old[0], now[0]].every((token) => token && WORD.test(token)) ? from : 0;
  const end = [old.at(-1), now.at(-1)].every((token) => token && WORD.test(token)) ? was.length - to : 0;
  return { from: at + start, to: at + was.length - end, insert: is.slice(start, is.length - end) };
}

/** The pieces to replace in `before` to get `after`, none of which starts or ends inside a value. */
export function wholes(before: string, after: string): Difference[] {
  if (before.length > LONGEST || after.length > LONGEST) return before === after ? [] : [difference(before, after)];
  const [a, b] = [before, after].map(tokensOf);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [old, now] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  let at = a.slice(0, start).join("").length;
  const found = pairs(old, now);
  if (!found || found.filter(([was, is]) => was !== is).length > MOST) return [inWords(old, now, at)];
  return found.flatMap(([was, is]) => {
    const piece = { from: at, to: at + was.length, insert: is };
    at = piece.to;
    return was === is ? [] : [piece];
  });
}
