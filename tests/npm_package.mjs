/**
 * What a person gets from npm: this package, from a registry on this computer, in an empty folder.
 * Nothing is published and nothing outside a temporary folder changes.
 */
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

const isWindows = process.platform === "win32";
const home = realpathSync(mkdtempSync(join(tmpdir(), "alchemesh-npm-")));
const empty = join(home, "empty");
mkdirSync(empty);
const root = new URL("..", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));

let server;
try {
  // The release tests the same file that it publishes.
  if (!process.env.ALCHEMESH_TARBALL) execFileSync("npm", ["pack", "--pack-destination", home], { cwd: root, stdio: "ignore", shell: isWindows });
  const tarball = readFileSync(process.env.ALCHEMESH_TARBALL ?? join(home, readdirSync(home).find((name) => name.endsWith(".tgz"))));

  server = createServer(({ url }, response) => {
    if (url === "/a.tgz") return response.end(tarball);
    if (url !== "/alchemesh") return response.writeHead(404).end("{}");
    const dist = { tarball: `${registry}/a.tgz`, integrity: `sha512-${createHash("sha512").update(tarball).digest("base64")}` };
    response.end(JSON.stringify({ name: pkg.name, "dist-tags": { latest: pkg.version }, versions: { [pkg.version]: { ...pkg, dist } } }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const registry = `http://127.0.0.1:${server.address().port}`;
  // Nothing of the person who runs this reaches the programs.
  const system = isWindows ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, USERPROFILE: home, APPDATA: join(home, "AppData"), LOCALAPPDATA: join(home, "Local") } : {};
  const clean = { ...system, HOME: home, npm_config_registry: registry, npm_config_cache: join(home, "cache") };
  const env = { ...clean, PATH: process.env.PATH };
  const run = (command, args, { input = "", ...options }) =>
    new Promise((done) => {
      const child = execFile(command, args, { cwd: empty, ...options }, (error, stdout, stderr) => done({ status: error?.code ?? 0, stdout, stderr }));
      child.stdin.end(input);
    });
  const npx = (args, input) => run("npx", ["-y", "alchemesh", ...args], { env, input, shell: isWindows });

  assert.equal((await npx(["version"])).stdout.trim().split(" ").at(-1), pkg.version);
  const made = await npx(["eval", "--out", "box.glb", "-"], "p = box(1, 1, 1)");
  assert.match(made.stdout, /parts=1/, made.stderr);
  assert.deepEqual(readdirSync(empty), ["box.glb"]);

  const said = await npx(["setup", "cursor"], "y\n");
  assert.equal(said.status, 0, said.stdout + said.stderr);
  const entry = JSON.parse(readFileSync(join(home, ".cursor/mcp.json"), "utf8")).mcpServers.alchemesh;
  assert.ok(!JSON.stringify(entry).includes("_npx"), "npx empties that folder, so no setting has it");
  // An app that was not started from a terminal does not know where Node is.
  const bare = { ...clean, PATH: isWindows ? join(process.env.SystemRoot, "System32") : ["/usr/bin", "/bin"].join(delimiter) };
  const answer = await run(entry.command, entry.args, { env: { ...bare, ...entry.env }, input: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n' });
  assert.equal(JSON.parse(answer.stdout || "null")?.result.tools.length, 4, answer.stderr);
  assert.match((await npx(["setup", "cursor"], "y\n")).stdout, /already/);

  // Only what a person who uses the package needs, and nothing of this computer.
  const files = spawnSync("tar", ["-tzf", "-"], { input: tarball, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  assert.deepEqual(files.filter((name) => /^package\/docs\/[^/]*(REPORT|AUDIT|ABLATION|AUTORESEARCH)/.test(name)), []);
  const text = spawnSync("tar", ["-xzOf", "-"], { input: tarball, maxBuffer: 1 << 26 }).stdout;
  assert.ok(!text.includes(homedir()), "a path of this computer is in the package");
  console.log(`OK alchemesh ${pkg.version} from npm, ${files.length} files, ${tarball.length} bytes, Node ${process.version}`);
} finally {
  server?.close();
  rmSync(home, { recursive: true, force: true });
}
