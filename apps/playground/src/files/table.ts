/** Reads a table as the engine does, and writes the line that loads it. */
import { free, namesIn, toName } from "../language/names.ts";

export type Cell = number | string;
/** The rows of a table when this separates its cells. */
export type Rows = (separator: string) => readonly (readonly Cell[])[];

export interface Table {
  /** With the names of the columns. */
  rows: Rows;
  hasHeader: boolean;
  separator: string;
}

/** A comma comes last, because it is also in the numbers and the names of tables that use another one. */
const SEPARATORS = ["\t", ";", ","];
/** Enough rows to see what separates the cells. */
const SAMPLE = 20;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const DECIMAL_COMMA = /^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/;
const NOT_A_ROW = /[^\S\n]*(?:#[^\n]*)?(?:\n|$)/y;

/** Fails with why the file is no table. The engine takes any text for one. */
export function readTable(file: Uint8Array): Table {
  const text = textOf(file);
  const read = new Map<string, Cell[][]>();
  const rows = (separator: string) => {
    if (!read.has(separator)) read.set(separator, rowsOf(text, separator));
    return read.get(separator)!;
  };
  const separator = SEPARATORS.find((one) => separates(rows, one)) ?? (hasDecimalComma(rows) ? ";" : ",");
  const [first, second] = rows(separator);
  if (!first) throw new Error("it has no rows.");
  const hasNumber = (row?: readonly Cell[]) => !!row?.some((cell) => typeof cell === "number");
  return { rows, hasHeader: !hasNumber(first) && hasNumber(second), separator };
}

function separates(rows: Rows, separator: string): boolean {
  try {
    const sample = rows(separator).slice(0, SAMPLE);
    return sample.length > 0 && sample.every((row) => row.length > 1);
  } catch {
    // A quote never closes when this is the separator.
    return false;
  }
}

/** A single column has no separator, so a comma in its numbers must not become one. */
const hasDecimalComma = (rows: Rows) => rows(";").some((row) => row.length === 1 && typeof row[0] === "number") && rows(",").some((row) => row.length > 1);

function textOf(bytes: Uint8Array): string {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch {}
  throw new Error("it is not text in UTF-8. In a spreadsheet, save it as CSV UTF-8.");
}

/** The same as `csv.rs` in the engine. */
function rowsOf(text: string, separator: string): Cell[][] {
  const other = separator.replace(/[\\\]^-]/g, "\\$&");
  const space = `[^\\S\\n${other}]*`;
  const cell = new RegExp(`${space}(?:"((?:[^"]|"")*)"([^${other}\\n]*)|(?!")([^${other}\\n]*))`, "y");
  const rows: Cell[][] = [];
  let at = 0;
  while (at < text.length) {
    NOT_A_ROW.lastIndex = at;
    if (NOT_A_ROW.test(text)) {
      at = NOT_A_ROW.lastIndex;
      continue;
    }
    const row: Cell[] = [];
    do {
      cell.lastIndex = at;
      const found = cell.exec(text);
      if (!found) throw new Error(`a quote opens in row ${rows.length + 1} and never closes.`);
      const [, quoted, rest, plain] = found;
      row.push(valueOf(quoted === undefined ? plain.trim() : quoted.replaceAll('""', '"') + rest.trim(), separator));
      at = cell.lastIndex + 1;
    } while (text[at - 1] === separator);
    rows.push(row);
  }
  return rows;
}

function valueOf(cell: string, separator: string): Cell {
  const written = cell.trim();
  const number = separator !== "," && DECIMAL_COMMA.test(written) ? written.replaceAll(".", "").replace(",", ".") : written;
  return NUMBER.test(number) && Number.isFinite(Number(number)) ? Number(number) : cell;
}

/** A table has no shape, so its line changes nothing in the scene. */
export function writeTable(script: string, name: string, { hasHeader, separator }: Table): { script: string; part: string } {
  const part = free(namesIn(script), toName(name.replace(/\.[^.]+$/, "")) || "table");
  const start = script && !script.endsWith("\n") ? `${script}\n` : script;
  const options = `${hasHeader ? ", header=true" : ""}${separator === "," ? "" : `, sep="${separator}"`}`;
  return { script: `${start}${part} = load_csv("${name}"${options})\n`, part };
}
