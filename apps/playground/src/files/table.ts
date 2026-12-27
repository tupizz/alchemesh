/** Reads what a script needs to know of a table, and writes the line that loads it. */
import { free, namesIn, toName } from "../language/names.ts";

export interface Table {
  /** What the script reads: the file, without the mark that Excel puts before the first cell. */
  bytes: Uint8Array;
  /** How many the script gets, without the names of the columns. */
  rows: number;
  /** All of them, with the names of the columns. */
  lines: string[];
  hasHeader: boolean;
  separator: string;
}

/** A comma comes last, because it is also in the numbers and the names of tables that use another one. */
const SEPARATORS = ["\t", ";", ","];
/** Enough rows to see what separates the cells. */
const SAMPLE = 20;
const DECIMAL_COMMA = /^[+-]?\d[\d.\s]*,\d+$/;
const QUOTED = /"(?:[^"]|"")*"/g;
const MARK = [0xef, 0xbb, 0xbf];

/** Fails with why the file is no table. The engine takes any text for one. */
export function readTable(file: Uint8Array): Table {
  const bytes = MARK.every((byte, i) => file[i] === byte) ? file.slice(MARK.length) : file;
  const lines = linesOf(textOf(bytes));
  if (!lines.length) throw new Error("it has no rows.");
  const sample = lines.slice(0, SAMPLE).map((line) => line.replace(QUOTED, ""));
  const separator = SEPARATORS.find((one) => sample.every((line) => line.includes(one))) ?? ",";
  refuseCut(lines, separator);
  refuseDecimalComma(lines, separator);
  const hasNumber = (line?: string) => !!line && cellsOf(line, separator).some((cell) => typeof cell === "number");
  const hasHeader = !hasNumber(lines[0]) && hasNumber(lines[1]);
  return { bytes, rows: lines.length - Number(hasHeader), lines, hasHeader, separator };
}

/** The engine cuts at every separator and at every line break, and the cells after it change places. */
function refuseCut(lines: readonly string[], separator: string): void {
  for (const [i, line] of lines.entries()) {
    const cells = line.split(separator);
    const at = cells.findIndex((cell) => cell.trim().startsWith('"') && cell.split('"').length % 2 === 0);
    if (at < 0) continue;
    const start = cells.slice(at).join(separator).trim();
    const [quoted] = start.match(QUOTED) ?? [];
    if (!quoted) throw new Error(`${short(start)} in row ${i + 1} has a line break inside quotes, and a script reads it as two rows. Take the line break out and save it again.`);
    throw new Error(`${short(quoted)} has its separator inside quotes, and a script reads it as two cells. Take it out, or save the table with another separator.`);
  }
}

/** The engine reads such a number as text. */
function refuseDecimalComma(lines: readonly string[], separator: string): void {
  // A single column has no separator, and its first row, with the name, has no comma.
  if (separator === "," && lines[0].includes(",")) return;
  for (const line of lines) {
    const found = (separator === "," ? [line] : line.split(separator)).map(bare).find((cell) => DECIMAL_COMMA.test(cell));
    if (found) throw new Error(`${short(found)} has a decimal comma, and a script reads it as text. Save the table with a decimal point.`);
  }
}

const short = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);
const bare = (cell: string) => cell.trim().replace(/^"+|"+$/g, "");

function textOf(bytes: Uint8Array): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch {}
  throw new Error("it is not text in UTF-8. In a spreadsheet, save it as CSV UTF-8.");
}

/** The lines that the engine reads. */
const linesOf = (text: string) => text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));

/** What the engine makes of a line. */
export const cellsOf = (line: string, separator: string): (number | string)[] =>
  line.split(separator).map((cell) => {
    const written = bare(cell);
    return written !== "" && written === written.trim() && Number.isFinite(Number(written)) ? Number(written) : written;
  });

/** A table has no shape, so its line changes nothing in the scene. */
export function writeTable(script: string, name: string, { hasHeader, separator }: Table): { script: string; part: string } {
  const part = free(namesIn(script), toName(name.replace(/\.[^.]+$/, "")) || "table");
  const start = script && !script.endsWith("\n") ? `${script}\n` : script;
  const options = `${hasHeader ? ", header=true" : ""}${separator === "," ? "" : `, sep="${separator}"`}`;
  return { script: `${start}${part} = load_csv("${name}"${options})\n`, part };
}
