/** What somebody writes in a script while another person changes it: whole statements, one by one. */
import { ChangeSet, Text } from "@codemirror/state";
import { differences } from "./diff.ts";
import { type Replaced, replaceOnce } from "./replace.ts";
import { isDefinition, type Statement, statements } from "./statements.ts";

const GONE = /^del\(\s*(["'])([A-Za-z_]\w*)\1\s*\)$/;

const endOfLine = (text: string, at: number): number => (text.indexOf("\n", at) + 1 || text.length + 1) - 1;
/** Where the line of a place starts, with the lines above that are only a comment. */
const above = (text: string, at: number): number => at - /(?:^[ \t]*#[^\n]*\n)*[ \t]*$/m.exec(text.slice(0, at))![0].length;
const called = (text: string, wanted: string | null): Statement[] => (wanted === null ? [] : statements(text).filter(({ name }) => name === wanted));

/** Whether a statement starts from what its own name had. The name of an argument and a word in quotes are not that. */
function goesOn(text: string, name: string): boolean {
  const value = text.slice(text.indexOf("=") + 1).replace(/#[^\n]*|"[^"\n]*"|'[^'\n]*'/g, " ");
  return new RegExp(`(?<![\\w.])${name}(?!\\w|\\s*=[^=])`).test(value);
}

/**
 * Puts the statements of `code` in the script. One with the name of another takes its place, one that starts from its
 * own name goes after it, and a new one goes before the statement that follows it in `code`, or to the end.
 * `replace` is the exact text that all of `code` takes the place of.
 */
export function place(script: string, code: string, replace?: string): Replaced {
  if (replace !== undefined) return replaceOnce(script, replace, code, "replace");
  const all = statements(code);
  let text = script;
  let fresh = "";
  for (const [i, { name, from, to }] of all.entries()) {
    const written = code.slice(from, to);
    const gone = GONE.exec(written)?.[2] ?? null;
    if (gone !== null && called(text, gone).length) {
      for (const one of called(text, gone).toReversed()) text = text.slice(0, one.from) + text.slice(endOfLine(text, one.to) + 1);
      continue;
    }
    const line = endOfLine(code, to);
    const own = all[i + 1]?.from < line ? to : line;
    const old = called(text, name);
    if (!old.length) {
      fresh += `${code.slice(above(code, from), own).trim()}\n`;
      continue;
    }
    const last = old.at(-1)!;
    if (!isDefinition(code, from) && goesOn(written, name!)) {
      const at = endOfLine(text, last.to);
      text = `${text.slice(0, at)}\n${code.slice(from, own)}${text.slice(at)}`;
      continue;
    }
    if (old.length > 1) return { error: `${name} is made in ${old.length} steps. Put the text of one of them in replace:\n${old.map(({ from, to }) => text.slice(from, to)).join("\n")}` };
    // The comment of the line stays, unless there is a new one.
    const end = code.slice(to, own).trim() ? endOfLine(text, last.to) : last.to;
    const at = above(text, last.from);
    text = text.slice(0, at) + fresh + text.slice(at, last.from) + code.slice(from, end === last.to ? to : own) + text.slice(end);
    fresh = "";
  }
  return { script: fresh && text && !text.endsWith("\n") ? `${text}\n${fresh}` : text + fresh };
}

/**
 * Brings what `mine` changed in `base` into `now`, which somebody else made from the same `base`. A statement that both
 * changed is an error with its text of now. With `mine` and `base` the other way round, this takes a change back.
 */
export function merge(base: string, mine: string, now: string): Replaced {
  const [ours, theirs] = [mine, now].map((text) => ChangeSet.of(differences(base, text), base.length));
  const lines = statements(base).map(({ name, from, to }) => ({ name, from, to: endOfLine(base, to) }));
  const touched = (changes: ChangeSet) => {
    const found = new Set<number>();
    changes.iterChangedRanges((from, to) => {
      // Text that only comes in before or after a line changes nothing of that line.
      for (const [i, line] of lines.entries()) if (from === to ? line.from < from && from < line.to : from < line.to && to > line.from) found.add(i);
    });
    return found;
  };
  const other = touched(theirs);
  const both = [...touched(ours)].filter((i) => other.has(i)).map((i) => now.slice(theirs.mapPos(lines[i].from, -1), theirs.mapPos(lines[i].to, 1)).trim() || `${lines[i].name ?? "A line"} is not there any more.`);
  // Both can give a new part the same name.
  const count = (text: string, name: string | null) => called(text, name).length;
  for (const { name, from, to } of statements(now)) if (name && !count(base, name) && count(mine, name)) both.push(now.slice(from, to));
  if (both.length) return { error: `This is not what it was any more, and it is now:\n${both.join("\n")}` };
  return { script: ours.map(theirs).apply(Text.of(now.split("\n"))).toString() };
}
