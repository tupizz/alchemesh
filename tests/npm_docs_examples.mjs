// Run the documented examples against the packed npm tarball, the way an agent on the
// zero-install path (`npx -y alchemesh ...`) would. Catches docs that teach syntax the
// published package rejects (#372): it packs the package, installs nothing, and runs the
// tarball's own `bin/alchemesh.mjs` on every ```alchemesh block in SKILL.md plus the
// list-of-mesh forms SKILL.md documents.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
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
  const glb = readFileSync(join(tmp, "version.glb"));
  const { asset } = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
  assert.equal(asset.extras.sculta_version, pkgVersion, "stale packed WASM engine");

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

  // 6. The check of docs/agent-setup.md, as an agent runs it whose shell starts in the home folder.
  //    It only asks which tools there are, so the person's home folder stays as it was.
  const [check] = fencedBlocks(readFileSync(join(pkgDir, "docs", "agent-setup.md"), "utf8"), "sh")
    .filter((block) => block.includes("tools/list"));
  assert.ok(check, "docs/agent-setup.md has a check with tools/list");
  const home = join(tmp, "home");
  mkdirSync(home);
  const probe = spawnSync("sh", ["-c", check.replace("~/src/alchemesh", pkgDir)], {
    cwd: home,
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: "utf8",
  });
  assert.equal(probe.status, 0, probe.stderr);
  const { tools } = JSON.parse(probe.stdout.trim().split("\n")[1]).result;
  assert.deepEqual(tools.map((tool) => tool.name), ["eval", "inspect", "tx", "export"]);
  assert.deepEqual(readdirSync(home), [], "the check of docs/agent-setup.md leaves something in the home folder");

  console.log(`OK npm docs examples: alchemesh@${pkgVersion}, ${recipes.length} SKILL.md recipes, ${listForms.length} list-of-mesh forms, ${issue859Forms.length} #859 forms + --profile, the setup check`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
