#!/usr/bin/env node
/**
 * `alchemesh setup PROGRAM`, in a home folder of its own: what the person sees, what the file has after it,
 * and that the program written there answers with its four tools.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const { assistants } = JSON.parse(readFileSync(join(REPO, "docs/assistants.json"), "utf8"));
const withFile = assistants.filter(({ setup }) => setup);
const home = mkdtempSync(join(tmpdir(), "alchemesh-setup-"));

/** Only the folders of this test, also when the computer has settings of its own. */
const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData") };
const setup = (program, answer = "", more = {}) =>
  spawnSync(process.execPath, [join(REPO, "bin/alchemesh.mjs"), "setup", ...(program ? [program] : [])], { input: answer, encoding: "utf8", env: { ...env, ...more } });
const fileOf = ({ setup }) => (setup.file ?? setup[process.platform] ?? setup.linux).replace("~", home).replace("%APPDATA%", env.APPDATA);
const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const by = (id) => assistants.find((one) => one.id === id);

/** What the program that the file names says when an assistant asks for its tools. */
function tools(command, args) {
  // An app that starts from the dock has no folder of the person in its PATH.
  const child = spawnSync(command, args, { input: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n', encoding: "utf8", cwd: home, env: { HOME: home, PATH: "/usr/bin:/bin" } });
  return JSON.parse(child.stdout).result.tools.map(({ name }) => name).sort();
}
const written = (text, format) => {
  if (format === "toml") {
    const table = /\[mcp_servers\.alchemesh\]\ncommand = (".*")\nargs = (\[.*\])/.exec(text);
    return [JSON.parse(table[1]), JSON.parse(table[2])];
  }
  const all = JSON.parse(text);
  if (format === "opencode") {
    const [command, ...args] = all.mcp.servers.alchemesh.command;
    return [command, args];
  }
  return [all.mcpServers.alchemesh.command, all.mcpServers.alchemesh.args];
};

try {
  for (const one of withFile) {
    const file = fileOf(one);
    rmSync(home, { recursive: true });
    mkdirSync(home);

    // Without a yes there is only the question.
    for (const answer of ["", "n\n", "\n"]) {
      const { status, stdout } = setup(one.id, answer);
      assert.equal(status, 1, one.id);
      assert.ok(stdout.includes(file), `${one.id}: the person sees which file changes`);
      assert.match(stdout, /alchemesh-mcp\.mjs/);
      assert.deepEqual(readdirSync(home), [], `${one.id}: nothing changes without a yes`);
    }

    const { status, stdout } = setup(one.id, "y\n");
    assert.equal(status, 0, stdout);
    const [command, args] = written(readFileSync(file, "utf8"), one.setup.format);
    assert.deepEqual(tools(command, args), ["eval", "export", "inspect", "tx"], one.id);

    // The second time there is nothing to do.
    const before = readFileSync(file, "utf8");
    const again = setup(one.id, "y\n");
    assert.equal(again.status, 0);
    assert.match(again.stdout, /already/);
    assert.equal(readFileSync(file, "utf8"), before);
  }

  // What the person already has stays, and a copy of the old file too.
  const cursor = fileOf(by("cursor"));
  const old = '{\n    "mcpServers": {\n        "other": { "command": "other", "env": { "KEY": "secret" } }\n    },\n    "more": [1, 2]\n}\n';
  put(cursor, old);
  const shown = setup("cursor", "y\n").stdout;
  assert.ok(!shown.includes("secret"), "the screen shows only what is new");
  const now = JSON.parse(readFileSync(cursor, "utf8"));
  assert.deepEqual({ ...now, mcpServers: { other: now.mcpServers.other } }, JSON.parse(old));
  assert.equal(readFileSync(`${cursor}.before-alchemesh`, "utf8"), old);

  const codex = fileOf(by("codex"));
  const toml = '# mine\nmodel = "x"\n\n[mcp_servers.other]\ncommand = "other"';
  put(codex, toml);
  setup("codex", "y\n");
  assert.ok(readFileSync(codex, "utf8").startsWith(toml + "\n"), "the old lines of the TOML stay as they were");

  // An older setup of ours: the person sees both, and a yes changes it.
  put(cursor, '{"mcpServers":{"alchemesh":{"command":"node","args":["/old/alchemesh-mcp.mjs"]}}}');
  const changed = setup("cursor", "y\n");
  assert.match(changed.stdout, /\/old\/alchemesh-mcp\.mjs/);
  assert.ok(!readFileSync(cursor, "utf8").includes("/old/"));

  // Files that this command cannot change safely stay as they are, and the person gets the lines.
  for (const [id, text] of [
    ["cursor", '{\n  // mine\n  "mcpServers": {}\n}'],
    ["cursor", '{"mcpServers": []}'],
    ["codex", '[mcp_servers.alchemesh]\ncommand = "old"\n'],
    ["codex", 'mcp_servers = { other = { command = "other" } }\n'],
    ["codex", '[mcp_servers]\nalchemesh = { command = "old" }\n'],
    ["codex", '[ mcp_servers ] # mine\nalchemesh.command = "old"\n'],
    ["codex", '["mcp_servers"]\n"alchemesh" = { command = "old" }\n'],
    ["codex", '["mcp_servers"."alchemesh"]\ncommand = "old"\n'],
  ]) {
    const file = fileOf(by(id));
    put(file, text);
    const { status, stdout, stderr } = setup(id, "y\n");
    assert.equal(status, 1, text);
    assert.equal(readFileSync(file, "utf8"), text);
    assert.match(stdout + stderr, /by hand/);
    assert.match(stdout + stderr, /alchemesh-mcp\.mjs/);
  }

  // Many people keep their settings in another folder, with a link to it.
  if (process.platform !== "win32") {
    rmSync(dirname(cursor), { recursive: true });
    mkdirSync(dirname(cursor));
    put(join(home, "dotfiles/mcp.json"), "{}");
    symlinkSync(join(home, "dotfiles/mcp.json"), cursor);
    setup("cursor", "y\n");
    assert.ok(lstatSync(cursor).isSymbolicLink());
    assert.match(readFileSync(join(home, "dotfiles/mcp.json"), "utf8"), /alchemesh/);
  }

  // A folder that the program itself takes from the environment.
  assert.equal(setup("codex", "y\n", { CODEX_HOME: join(home, "elsewhere") }).status, 0);
  assert.ok(existsSync(join(home, "elsewhere/config.toml")));

  // A wrong name gets the right ones.
  const wrong = setup("emacs");
  assert.equal(wrong.status, 2);
  for (const { id } of withFile) assert.ok(wrong.stderr.includes(id));
  assert.match(setup("claude-code").stdout + setup("claude-code").stderr, /claude plugin install alchemesh --marketplace tupizz\/alchemesh/);
} finally {
  rmSync(home, { recursive: true, force: true });
}

console.log(`OK alchemesh setup, ${withFile.length} programs`);
