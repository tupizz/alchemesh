/** Reads a table as people save it, and writes it as the engine reads it. */

export interface Table {
  /** With commas between the cells, a point in the numbers, and a first row of names or none. */
  text: string;
  hasNames: boolean;
  /** The column that the bars show, and what it has. */
  column: number;
  values: number[];
}

/** `null` when no column has a number in every row. */
export function tidy(text: string): Table | null {
  const rows = read(text.replace(/^\uFEFF/, ""));
  const width = Math.max(0, ...rows.map((row) => row.length));
  const isDecimalComma = rows.flat().some((cell) => /\d,\d{1,2}$/.test(cell.trim())) && !rows.flat().some((cell) => /\d,\d{3}\.\d/.test(cell));
  const columns = Array.from({ length: width }, (_, column) => {
    const cells = rows.map((row) => toNumber(row[column] ?? "", isDecimalComma));
    const hasNames = cells[0] === null;
    const values = cells.slice(hasNames ? 1 : 0).filter((value) => value !== null);
    return { column, hasNames, values, isWhole: values.length > 0 && values.length === rows.length - Number(hasNames) };
  }).filter(({ isWhole }) => isWhole);
  const chosen = columns.find(({ values }) => !counts(values)) ?? columns[0];
  if (!chosen) return null;
  // The engine knows no quotes, and a comma always ends a cell.
  const lines = rows.map((row) => Array.from({ length: width }, (_, i) => toNumber(row[i] ?? "", isDecimalComma) ?? (row[i] ?? "").replace(/[,"\n#]+/g, " ").trim()).join(","));
  return { text: `${lines.join("\n")}\n`, hasNames: chosen.hasNames, column: chosen.column, values: chosen.values };
}

/** Years, or the number of each row. */
const counts = (values: number[]) => values.length > 1 && values.every((value, i) => i === 0 || value === values[i - 1] + 1);

function read(text: string): string[][] {
  const [first = ""] = text.split("\n");
  const separator = [",", ";", "\t"].map((one) => ({ one, count: first.split(one).length })).reduce((a, b) => (b.count > a.count ? b : a)).one;
  const rows: string[][] = [[]];
  let cell = "";
  let isQuoted = false;
  const endCell = () => {
    rows.at(-1)!.push(cell);
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (isQuoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else isQuoted = false;
    } else if (c === '"' && !cell) isQuoted = true;
    else if (c === separator) endCell();
    else if (c === "\n") {
      endCell();
      rows.push([]);
    } else if (c !== "\r") cell += c;
  }
  endCell();
  return rows.filter((row) => row.some((cell) => cell.trim()));
}

function toNumber(cell: string, isDecimalComma: boolean): number | null {
  // Money and percent are numbers for a person.
  const text = cell.trim().replace(/^(-?)\s*(?:[A-Z]{0,2}\$|€|£)\s*/, "$1").replace(/\s*[%€£]$/, "");
  const plain = isDecimalComma ? text.replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", ".") : text.replace(/,(?=\d{3}(?:\D|$))/g, "");
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(plain) ? Number(plain) : null;
}
