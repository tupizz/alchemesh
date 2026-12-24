import assert from "node:assert/strict";
import { copyFile, cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = await mkdtemp(join(tmpdir(), "alchemesh-loader-retry-"));
try {
  await cp(new URL("../lib/", import.meta.url), join(root, "lib"), { recursive: true });
  const { loadAlchemesh, AlchemeshEngine } = await import(pathToFileURL(join(root, "lib", "index.mjs")));
  // The policy check still runs first on unrelated modules.
  const emptyModule = await WebAssembly.compile(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
  for (const source of [emptyModule, new WebAssembly.Instance(emptyModule)]) {
    await assert.rejects(loadAlchemesh(source), /ALCHEMESH_WASM_POLICY_MISMATCH/);
  }
  // A matching policy alone does not guarantee that sessions can be created.
  const exports = { alchemesh_boolean_nudge_policy_version: () => 2 };
  assert.throws(() => new AlchemeshEngine({ exports }), /export 'memory'/);
  exports.memory = new WebAssembly.Memory({ initial: 1 });
  assert.throws(() => new AlchemeshEngine({ exports }), /export 'alchemesh_session_new'/);
  await assert.rejects(loadAlchemesh(), { code: "ENOENT" });
  await mkdir(join(root, "wasm"));
  await copyFile(new URL("../wasm/alchemesh.wasm", import.meta.url), join(root, "wasm", "alchemesh.wasm"));
  const [first, second] = await Promise.all([loadAlchemesh(), loadAlchemesh()]);
  assert.equal(first, second);
  assert.match(first.spec(), /Alchemesh-Pipe/);

  const path = join(root, "engine #1.wasm");
  await copyFile(join(root, "wasm", "alchemesh.wasm"), path);
  const url = pathToFileURL(path);
  for (const source of [path, url, url.href]) {
    const engine = await loadAlchemesh(source);
    assert.equal(engine.spec(), first.spec());
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
