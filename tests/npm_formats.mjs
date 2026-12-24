/** The npm package offers every format of the engine's table, in the library, the CLI, MCP and the types. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BLENDER_WRITERS } from "../bin/blender-bridge.mjs";
import { loadAlchemesh } from "../lib/index.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PART = "part = box(4, 2, 1)\n";
const env = { ...process.env, BLENDER_BIN: join(ROOT, "tests", "fixtures", "blender-stand-in.sh") };
const tmp = mkdtempSync(join(tmpdir(), "alchemesh-npm-formats-"));

try {
  const engine = await loadAlchemesh();
  const formats = engine.formats();
  const spellings = (list) => list.flatMap((format) => [...format.extensions, ...format.aliases]);
  const alone = formats.filter((format) => format.write);
  const throughBlender = formats.filter((format) => !format.write);

  assert.deepEqual(spellings(throughBlender), Object.keys(BLENDER_WRITERS), "a Blender operator for each format the engine cannot write");

  const session = engine.createSession();
  session.eval(PART);
  for (const ext of spellings(alone)) {
    assert.ok(session.exportBytes(ext).length > 0, `library, part .${ext}`);
    assert.ok(session.exportSceneBytes(ext).length > 0, `library, scene .${ext}`);
  }
  session.free();

  // All in one command, which also checks the names before it writes the first file.
  const outputs = spellings(formats).map((ext) => join(tmp, `cli.${ext}`));
  for (const flags of [[], ["--scene"]]) {
    execFileSync(process.execPath, [join(ROOT, "bin", "alchemesh.mjs"), "eval", ...flags, "--out", outputs.join(","), "-"], { input: PART, env });
    for (const path of outputs) {
      assert.ok(statSync(path).size > 0, path);
      rmSync(path);
    }
  }

  const calls = spellings(formats).map((ext) => ({ name: "export", arguments: { path: `mcp.${ext}`, inline: false } }));
  const requests = [
    { method: "tools/list" },
    { method: "tools/call", params: { name: "eval", arguments: { code: PART } } },
    ...calls.map((params) => ({ method: "tools/call", params })),
  ];
  const mcp = spawnSync(process.execPath, [join(ROOT, "bin", "alchemesh-mcp.mjs"), "--root", tmp], {
    input: requests.map((request, id) => JSON.stringify({ jsonrpc: "2.0", id, ...request })).join("\n") + "\n",
    encoding: "utf-8",
    env,
  });
  const [list, , ...exported] = mcp.stdout.trim().split("\n").map((line) => JSON.parse(line).result);
  const { description } = list.tools.find((tool) => tool.name === "export");
  for (const ext of formats.flatMap((format) => format.extensions)) {
    assert.match(description, new RegExp(`\\.${ext}\\b`), "the export tool names every format");
  }
  exported.forEach((result, i) => {
    assert.ok(!result.isError, result.content[0].text);
    assert.ok(statSync(join(tmp, calls[i].arguments.path)).size > 0);
  });

  execFileSync(process.execPath, [join(ROOT, "scripts", "format_types.mjs"), "--check"], { stdio: "inherit" });
  console.log(`PASS: ${formats.length} formats in the library, the CLI, MCP and the types`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
