#!/usr/bin/env node
/**
 * Parts of three million triangles, through the programs that a person has. The small limits are in
 * `crates/alchemesh-lang/tests/large_parts.rs`.
 *
 * node tests/large_parts.mjs             the npm package and its programs
 * node tests/large_parts.mjs target/ci   also the native programs in that folder
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAlchemesh } from "../lib/index.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const NATIVE = process.argv[2] && resolve(process.argv[2]);
const PROGRAMS = {
  "npm alchemesh": [process.execPath, join(REPO, "bin/alchemesh.mjs")],
  ...(NATIVE && { alchemesh: [join(NATIVE, "alchemesh")] }),
};
/** Each division makes four squares from one, and a square is two triangles. */
const TRIANGLES = 2 * 6 * 4 ** 9;
const CUBE = "box(2, 2, 2) | subsurf(4) | subsurf(4) | subsurf(1)";
const MB = 2 ** 20;

const folder = mkdtempSync(join(tmpdir(), "alchemesh-large-"));
process.on("exit", () => rmSync(folder, { recursive: true, force: true }));

function run([command, ...first], args, input) {
  return new Promise((done) => {
    const child = spawn(command, [...first, ...args], { cwd: folder });
    const [out, err] = [[], []];
    child.stdout.on("data", (piece) => out.push(piece));
    child.stderr.on("data", (piece) => err.push(piece));
    child.on("close", (status) => done({ status, text: Buffer.concat(out).toString(), error: Buffer.concat(err).toString() }));
    child.stdin.end(input);
  });
}

function bytesOf(path, from, length) {
  const file = openSync(path, "r");
  const bytes = Buffer.alloc(length);
  readSync(file, bytes, 0, length, from);
  closeSync(file);
  return bytes;
}

/** How many triangles the file itself says that it has, and whether it is long enough for them. */
function trianglesIn(path) {
  if (path.endsWith(".stl")) {
    const count = bytesOf(path, 80, 4).readUInt32LE();
    assert.equal(statSync(path).size, 84 + 50 * count);
    return count;
  }
  const json = JSON.parse(bytesOf(path, 20, bytesOf(path, 12, 4).readUInt32LE()));
  assert.equal(statSync(path).size, bytesOf(path, 8, 4).readUInt32LE());
  // Two parts of the same shape share one mesh.
  const drawn = json.nodes.filter(({ mesh }) => mesh !== undefined).flatMap(({ mesh }) => json.meshes[mesh].primitives);
  return drawn.reduce((sum, { indices }) => sum + json.accessors[indices].count / 3, 0);
}

let failures = 0;
async function check(name, test) {
  const start = performance.now();
  try {
    await test();
    console.log(`ok ${name} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
  } catch (error) {
    failures++;
    console.error(`FAIL ${name}\n     ${error.message.replaceAll("\n", "\n     ")}`);
  }
}

await Promise.all(
  Object.entries(PROGRAMS).map(([who, program]) =>
    check(`${who} writes a cube that is divided 9 times, as a closed solid`, async () => {
      const files = ["glb", "stl"].map((format) => `${who.replace(" ", "-")}.${format}`);
      const { status, text, error } = await run(program, ["eval", "--strict", ...files.flatMap((file) => ["--out", file]), "-"], `part = ${CUBE}`);
      assert.equal(status, 0, error);
      assert.match(text, /F=1572864 WT=ok NM=0 B=0 g=0/);
      assert.doesNotMatch(text, /WARN/);
      assert.deepEqual(files.map((file) => trianglesIn(join(folder, file))), [TRIANGLES, TRIANGLES]);
    })
  )
);

await Promise.all(
  Object.entries(PROGRAMS).map(([who, program]) =>
    check(`${who} reads that STL of 150 MB again, paints it and moves it twice`, async () => {
      const own = who.replace(" ", "-");
      const { status, text, error } = await run(program, ["eval", "--strict", "--out", `${own}-again.glb`, "-"], `part = load("${own}.stl") | mat("clay", color=(0.7, 0.3, 0.2)) | move(1, 0, 0) | rot(0, 0, 90)`);
      assert.equal(status, 0, error);
      // The triangles, and one corner for each corner of the cube: 6 * 4^9 + 2.
      assert.match(text, /V=1572866 F=3145728 WT=ok NM=0 B=0 g=0/);
      assert.equal(trianglesIn(join(folder, `${own}-again.glb`)), TRIANGLES);
    })
  )
);

for (const [who, program] of Object.entries(PROGRAMS)) {
  await check(`${who} refuses one division more before it makes it`, async () => {
    const { status, error } = await run(program, ["eval", "--out", "ten.glb", "-"], `part = ${CUBE} | subsurf(1)`);
    assert.notEqual(status, 0);
    // 6 * 4^10
    assert.match(error, /line 1: .*6291456 faces.*4000000/);
    assert.throws(() => statSync(join(folder, "ten.glb")));
  });
}

await check("a short script that asks for twenty of them stops before it fills the memory", async () => {
  const engine = await loadAlchemesh(undefined, { fresh: true });
  const session = engine.createSession();
  session.eval("small = box(1, 1, 1)");
  assert.throws(() => session.eval(`_all = [${CUBE} | move(3 * i, 0, 0) for i in range(20)]`), /line 1: .*work budget/);
  assert.match(session.eval("").text, /small/, "the scene of before is still there");
  assert.ok(engine.memory.buffer.byteLength <= 817 * MB, `${engine.memory.buffer.byteLength / MB} MB`);
});

await check("two of them fit in one scene and in its GLB, and the scene of before comes back", async () => {
  const engine = await loadAlchemesh(undefined, { fresh: true });
  const session = engine.createSession();
  session.eval(`one = ${CUBE}`, { strict: false });
  session.eval("two = one | move(3, 0, 0)", { strict: false });
  const file = join(folder, "two.glb");
  writeFileSync(file, session.exportSceneBytes("glb"));
  assert.equal(trianglesIn(file), 2 * TRIANGLES);
  assert.match(session.tx("undo"), /^OK undo\n/);
  assert.doesNotMatch(session.eval("").text, /two/);
});

await check("a file that says it has four thousand million triangles is refused at once", async () => {
  const engine = await loadAlchemesh(undefined, { fresh: true });
  const session = engine.createSession();
  const stl = Buffer.alloc(84 + 50);
  stl.writeUInt32LE(0xffffffff, 80);
  session.insertAsset("lie.stl", stl);
  assert.throws(() => session.eval('a = load("lie.stl")'), /STL/);
  const ply = "ply\nformat binary_little_endian 1.0\nelement vertex 11999999\nproperty float x\nproperty float y\nproperty float z\nelement face 3999999\nproperty list uchar int vertex_indices\nend_header\n";
  session.insertAsset("lie.ply", Buffer.from(ply));
  assert.throws(() => session.eval('a = load("lie.ply")'), /PLY/);
  assert.ok(engine.memory.buffer.byteLength <= 32 * MB, `${engine.memory.buffer.byteLength / MB} MB`);
});

if (failures) process.exit(1);
