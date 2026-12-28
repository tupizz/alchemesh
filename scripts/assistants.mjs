#!/usr/bin/env node
/**
 * Writes the setups of docs/assistants.json in the pages that show them, and the language in that file.
 *
 * node scripts/assistants.mjs           writes them
 * node scripts/assistants.mjs --check   fails when a page or the language is not the same
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pasteOf } from "../docs/assistants.mjs";
import { loadAlchemesh } from "../lib/index.mjs";

const DATA = "docs/assistants.json";
const PAGES = ["docs/how-to/connect-ai-agents.md", "docs/agent-setup.md", "README.md"];
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function section(data, one) {
  const paste = pasteOf(data, one);
  const isChat = one.id === "browser";
  return `#### ${one.name}\n\n\`\`\`${isChat ? "text" : "bash"}\n${paste}\n\`\`\`\n\n${one.where.replaceAll(". ", ".\n")}\nIt works when ${one.works.replace(/^The /, "the ")}\n${one.remote ? `\n${remote(data, one.remote)}` : ""}`;
}

/** The line for a computer without Node, for the assistants that were tried with the address. */
const remote = (data, one) => `##### ${one.name}\n\n\`\`\`bash\n${pasteOf(data, one)}\n\`\`\`\n\nIn a terminal.\n${data.limit}\nIt works when ${one.works}\n`;

const wanted = new Map();
const data = JSON.parse(read(DATA));
data.language = (await loadAlchemesh()).spec().trim();
wanted.set(DATA, JSON.stringify(data, null, 2) + "\n");
for (const page of PAGES) {
  const text = read(page).replace(/(<!-- assistants:(\S+) -->\n)[\s\S]*?(<!-- end of assistants -->)/g, (_, start, ids, end) => {
    const which = ids === "all" ? data.assistants : ids.split(",").map((id) => data.assistants.find((one) => one.id === id));
    return `${start}\n${ids === "all" ? which.map((one) => section(data, one)).join("\n") : `\`\`\`bash\n${which.map((one) => pasteOf(data, one)).join("\n")}\n\`\`\`\n`}\n${end}`;
  });
  if (!text.includes("<!-- assistants:")) throw new Error(`${page} has no place for the setups`);
  wanted.set(page, text);
}

const old = [...wanted].filter(([path, text]) => read(path) !== text);
if (process.argv.includes("--check")) {
  for (const [path] of old) console.error(`${path} is not the same as ${DATA}. Run: node scripts/assistants.mjs`);
  process.exitCode = old.length ? 1 : 0;
  if (!old.length) console.log(`OK ${data.assistants.length} setups in ${PAGES.length} pages`);
} else {
  for (const [path, text] of old) writeFileSync(new URL(`../${path}`, import.meta.url), text);
}
