// Run the documented examples against the packed npm tarball, the way an agent on the
// zero-install path (`npx -y alchemesh ...`) would. Catches docs that teach syntax the
// published package rejects (#372): it packs the package, installs nothing, and runs the
// tarball's own `bin/alchemesh.mjs` on the README models, the SKILL.md recipes and the
// list-of-mesh forms SKILL.md documents.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, parse } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "alchemesh-npm-docs-"));

function alchemesh(pkgDir, args, input) {
  const r = spawnSync(process.execPath, [join(pkgDir, "bin", "alchemesh.mjs"), ...args], {
    input,
    encoding: "utf8",
    cwd: tmp,
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

function fencedBlocks(markdown, lang) {
  const re = new RegExp("^```" + lang + "\\s*\\n([\\s\\S]*?)^```", "gm");
  return [...markdown.matchAll(re)].map((m) => m[1]);
}

try {
  // 1. Pack exactly what `npm publish` would ship, and unpack it.
  const tarball = process.env.ALCHEMESH_TARBALL || join(tmp,
    execFileSync("npm", ["pack", "--silent", "--pack-destination", tmp], {
      cwd: ROOT,
      encoding: "utf8",
      shell: process.platform === "win32",
    }).trim()
  );
  execFileSync("tar", ["-xzf", tarball, "-C", tmp]);
  const pkgDir = join(tmp, "package");

  // 2. The packed version, the CLI's reported version, and Cargo.toml must agree.
  const pkgVersion = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version;
  const cargoVersion = readFileSync(join(ROOT, "Cargo.toml"), "utf8").match(/^version\s*=\s*"([^"]+)"/m)[1];
  assert.equal(pkgVersion, cargoVersion, "package.json and Cargo.toml versions differ");
  const v = alchemesh(pkgDir, ["--version"]);
  assert.equal(v.code, 0, v.out);
  assert.equal(v.out.trim(), `alchemesh ${pkgVersion}`);
  // The CLI reads package.json. Check the compiled engine independently via its GLB stamp.
  const exported = alchemesh(pkgDir, ["eval", "--strict", "--out", "version.glb"], "a = box(1,1,1)");
  assert.equal(exported.code, 0, exported.out);
  function readGlb(file) {
    const glb = readFileSync(join(tmp, file));
    return JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
  }
  const { asset } = readGlb("version.glb");
  assert.equal(asset.extras.alchemesh_version, pkgVersion, "stale packed WASM engine");

  // Use the README's export flags. A successful eval can still omit parts and animation.
  const readme = readFileSync(join(pkgDir, "README.md"), "utf8");
  const models = fencedBlocks(readme, "alchemesh");
  const commands = fencedBlocks(readme, "bash");
  const prefix = "npx -y alchemesh ";
  for (const names of [["ana", "cup", "table"], ["mug", "coaster"]]) {
    const [name] = names;
    const script = models.find((code) => code.includes(`${name} =`));
    const command = commands.find((line) => line.startsWith(`${prefix}eval ${name}.alchemesh `));
    assert.ok(script && command, `README.md needs the script and export command for ${name}.alchemesh`);
    writeFileSync(join(tmp, `${name}.alchemesh`), script);
    const r = alchemesh(pkgDir, command.slice(prefix.length).trim().split(/\s+/));
    assert.equal(r.code, 0, `README.md example failed:\n${script}\n---\n${r.out}`);
    const { nodes, animations } = readGlb(`${name}.glb`);
    for (const part of names) {
      assert.ok(nodes.some((node) => node.name === part && node.mesh != null), `missing ${part} mesh`);
    }
    if (name === "ana") {
      assert.ok(animations?.some(({ channels }) => channels.some(({ target }) =>
        nodes[target.node].name === "cup" && target.path === "translation")), "the cup must move with Ana");
    }
  }

  // 3. Every ```alchemesh recipe in the shipped skills/alchemesh/SKILL.md evaluates strictly.
  const skill = readFileSync(join(pkgDir, "skills", "alchemesh", "SKILL.md"), "utf8");
  const recipes = fencedBlocks(skill, "alchemesh");
  assert.ok(recipes.length >= 5, `expected >=5 alchemesh recipes in SKILL.md, found ${recipes.length}`);
  for (const [i, code] of recipes.entries()) {
    const r = alchemesh(pkgDir, ["eval", "--strict", "-"], code);
    assert.equal(r.code, 0, `SKILL.md recipe #${i + 1} failed:\n${code}\n---\n${r.out}`);
    assert.ok(r.out.startsWith("OK"), `SKILL.md recipe #${i + 1}:\n${r.out}`);
  }

  // 4. "A list of meshes acts as its boolean union wherever a mesh is expected" (SKILL.md, #372).
  const listForms = [
    "a = union([sphere(0.1, at=(k*0.15,0,0)) for k in range(3)])",
    "a = sphere(0.1) | add([sphere(0.1, at=(k*0.15,0,0)) for k in range(1,3)])",
    "a = [sphere(0.1, at=(k*0.15,0,0)) for k in range(3)] | flat()",
    "a = [cyl(0.1, 1, at=(i, 0, 0)) for i in range(5)] | flat()",
    "_holes = [cyl(0.2, 1, at=(-0.6,0,0)), box(0.3,0.3,1, at=(0.6,0,0))]\nplate = box(2, 1, 0.2) | cut(_holes)",
  ];
  for (const code of listForms) {
    const r = alchemesh(pkgDir, ["eval", "--strict", "-"], code);
    assert.equal(r.code, 0, `list-of-mesh form failed:\n${code}\n---\n${r.out}`);
  }

  // 5. Issue #859: site/example Pipe aliases (`bevel(..., select=...)`, `thread(major=..., length=...)`,
  //    `cut(..., rot=...)`) and `alchemesh lint --profile print` must all work on the packed npm CLI.
  const issue859Forms = [
    'units("mm")\nbody = box(90,60,32) | bevel(4, select="vertical")\n',
    'units("mm")\nshank = thread(major=10, pitch=1.5, length=24)\n',
    'units("mm")\nbody = box(90,60,32) | shell(3) | cut(cyl(6, 12), at=[(0, -30, 14)], rot=(90, 0, 0))\n',
  ];
  for (const code of issue859Forms) {
    const r = alchemesh(pkgDir, ["eval", "--strict", "-"], code);
    assert.equal(r.code, 0, `issue #859 example failed:\n${code}\n---\n${r.out}`);
    assert.ok(r.out.startsWith("OK"), `issue #859 example:\n${r.out}`);
  }
  const lintPrint = alchemesh(pkgDir, ["lint", "--profile", "print", "-"], 'units("mm")\np = box(40,40,10)\n');
  assert.equal(lintPrint.code, 0, `lint --profile print failed:\n${lintPrint.out}`);
  const lintBadProfile = alchemesh(pkgDir, ["lint", "--profile", "nope", "-"], 'p = box(1,1,1)\n');
  assert.equal(lintBadProfile.code, 2, `expected exit 2 on bad --profile, got ${lintBadProfile.code}`);

  // 6. The check of docs/agent-setup.md asks the MCP server for its tools. An agent may copy it from any
  //    folder, so it has to name a folder that limits the server, and leave the home folder as it was.
  //    The text is read, and never given to a shell: only this one command is known here.
  const setup = readFileSync(join(pkgDir, "docs", "agent-setup.md"), "utf8");
  const check = fencedBlocks(setup, "sh").find((block) => block.includes("tools/list"));
  const parts = check?.replaceAll("\\\n", " ").trim().match(
    /^printf '%s\\n%s\\n'\s+'([^']+)'\s+'([^']+)'\s+\| (?:env -i ((?:\w+="\$\w+" )+))?node ~\/(\S+\/alchemesh-mcp\.mjs)(?: --root (\S+))?$/
  );
  assert.ok(parts, `docs/agent-setup.md: the check has another form, so change this test with it:\n${check}`);
  const [, initialize, listTools, kept, server, root] = parts;
  assert.match(root ?? "(none)", /^~\/\w/, "docs/agent-setup.md: --root of the check names a folder of its own");

  // A person with a space in the path, and the clone where the guide puts it.
  const home = join(tmp, "home of a person");
  const project = join(home, "project");
  const clone = join(home, "src", "alchemesh");
  mkdirSync(project, { recursive: true });
  cpSync(pkgDir, clone, { recursive: true });
  const homeBefore = readdirSync(home);
  // The server adds the folders of ALCHEMESH_MCP_ROOT to --root, and an empty one stops it. A terminal that
  // has the variable gets the same answers, because the command of the page passes on only what it names.
  const other = join(tmp, "other");
  mkdirSync(other);
  const starts = [
    { cwd: project },
    { cwd: home },
    { cwd: parse(home).root },
    { cwd: project, variable: other },
    { cwd: project, variable: "" },
  ];
  for (const { cwd, variable } of starts) {
    const where = `started in ${cwd}, with ALCHEMESH_MCP_ROOT=${variable ?? "(not set)"}`;
    // The terminal of the person: made here, so nothing from the one that runs this test gets in.
    const terminal = { HOME: home, USERPROFILE: home };
    if (variable !== undefined) terminal.ALCHEMESH_MCP_ROOT = variable;
    const names = kept?.match(/\w+(?==)/g) ?? Object.keys(terminal);
    const env = Object.fromEntries(names.filter((name) => name in terminal).map((name) => [name, terminal[name]]));
    const ask = (...requests) => {
      const args = [join(home, server), "--root", join(home, root.slice(2))];
      const r = spawnSync(process.execPath, args, { cwd, env, input: `${requests.join("\n")}\n`, encoding: "utf8" });
      assert.equal(r.status, 0, `${where}: ${r.stderr}`);
      return r.stdout.trim().split("\n").map((line) => JSON.parse(line).result);
    };
    const [, { tools }] = ask(initialize, listTools);
    assert.deepEqual(tools.map((tool) => tool.name), ["eval", "inspect", "tx", "export"], where);

    // Which folders are open: a file outside the clone is refused, and the answer names the only limit.
    for (const folder of [home, other]) {
      const params = { name: "eval", arguments: { code: "p = box(1, 1, 1)", out: [join(folder, "outside.glb")] } };
      const [answer] = ask(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }));
      assert.equal(answer.isError, true, `${where}, the check lets the server write in ${folder}`);
      assert.ok(answer.content[0].text.trimEnd().endsWith(`: ${realpathSync.native(clone)}`), answer.content[0].text);
    }
    assert.deepEqual(readdirSync(home), homeBefore, `${where}, the check changes the home folder`);
    assert.deepEqual(readdirSync(other), [], `${where}, the check writes in another folder`);
  }

  console.log(`OK npm docs examples: alchemesh@${pkgVersion}, README scenes, ${recipes.length} SKILL.md recipes, ${listForms.length} list-of-mesh forms, ${issue859Forms.length} #859 forms + --profile, the setup check`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
