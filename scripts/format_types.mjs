#!/usr/bin/env node
/**
 * Write the export formats of the engine into the TypeScript types.
 *
 *   node scripts/format_types.mjs          update lib/index.d.ts after `npm run build:wasm`
 *   node scripts/format_types.mjs --check  exit 1 when the types and the engine disagree
 */
import { readFile, writeFile } from "node:fs/promises";
import { loadAlchemesh } from "../lib/index.mjs";

const file = new URL("../lib/index.d.ts", import.meta.url);
const current = await readFile(file, "utf-8");
const formats = (await loadAlchemesh()).formats().filter((format) => format.write);
const names = formats.flatMap((format) => [...format.extensions, ...format.aliases]);
const line = `export type AlchemeshExportFormat = ${names.map((name) => `"${name}"`).join(" | ")};`;
const updated = current.replace(/^export type AlchemeshExportFormat = .*;$/m, line);

if (process.argv.includes("--check")) {
  if (updated !== current) {
    console.error("ERR: lib/index.d.ts is behind the format table. Run `node scripts/format_types.mjs`.");
    process.exit(1);
  }
} else {
  await writeFile(file, updated);
}
