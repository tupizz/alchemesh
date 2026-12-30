/** The function gets only the files that Vercel finds by following the code, out of the ones that `.vercelignore` lets through. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { nodeFileTrace } from "@vercel/nft";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));

/** Runs in the copied folder, so nothing of the repository is there to help. */
const ASK = `
const { default: service } = await import("./apps/mcp/api/index.mjs");
for (const script of ["a = box(1, 1, 1)", "ana = person()", 'sign = text3d("Ana", 1, 0.2, font="round")', 'sign = text3d("Ana", 1, 0.2, font="plain")']) {
  const response = await service.fetch(new Request("https://example.com/", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "make", arguments: { script } } }),
  }));
  console.log(await response.text());
}`;

test("the deployed files are enough for a scene, a person and the letters", async () => {
  const { fileList } = await nodeFileTrace([join(REPO, "apps/mcp/api/index.mjs")], { base: REPO });
  const files = [...fileList];
  const ours = files.filter((file) => !file.startsWith("node_modules/"));
  const kept = execFileSync("git", ["ls-files", "--cached", "--others", "--ignored", "--exclude-from=.vercelignore", ...ours], { cwd: REPO, encoding: "utf-8" });
  assert.equal(kept, "", "`.vercelignore` drops files that the service needs");

  const folder = mkdtempSync(join(tmpdir(), "alchemesh-deployed-"));
  for (const file of files) cpSync(join(REPO, file), join(folder, file), { dereference: true, recursive: true });
  writeFileSync(join(folder, "ask.mjs"), ASK);
  const said = execFileSync(process.execPath, ["ask.mjs"], { cwd: folder, encoding: "utf-8" });
  rmSync(folder, { recursive: true });

  assert.equal([...said.matchAll(/editor: https:/g)].length, 4, said);
});
