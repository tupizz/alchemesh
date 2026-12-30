// The letters of font="round" and font="plain" in the npm package: the engine asks for a font, and the package has it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAlchemesh } from "alchemesh";
import { lettersIn, loadLetters } from "alchemesh/letters";

const engine = await loadAlchemesh();
for (const font of ["round", "plain"]) {
  const session = engine.createSession();
  const script = `units("mm")\nsign = text3d("Hi", 20, 3, font="${font}")`;
  // Without the font the engine says what it needs and where to get it.
  let asked;
  assert.throws(() => session.run(script), (error) => {
    asked = lettersIn(error);
    return /alchemesh\/letters/.test(error.message);
  });
  assert.equal(asked, `letters:${font}`);

  session.insertAsset(asked, await loadLetters(asked));

  const { parts, warnings } = session.run(script, { strict: true });
  const { bbox_min: low, bbox_max: high } = parts.sign;
  assert.ok(Math.abs(high[2] - low[2] - 3) < 1e-6 && Math.abs(low[2]) < 1e-6, `${font}: from ${low[2]} to ${high[2]}`);
  assert.deepEqual(warnings, []);
  session.free();
}
assert.equal(lettersIn(new Error("attach 'person:height=1.7;pose=sit'")), null);
await assert.rejects(loadLetters("letters:bold"), /letters:round and letters:plain/);

// The programs of the package find them alone.
const folder = mkdtempSync(join(tmpdir(), "alchemesh-letters-"));
const out = join(folder, "sign.stl");
const program = new URL("../bin/alchemesh.mjs", import.meta.url).pathname;
const made = spawnSync(process.execPath, [program, "eval", "--out", out, "-"], { input: 'a = text3d("Ana", 20, 3, font="round")\n', encoding: "utf8" });
assert.equal(made.status, 0, made.stderr);
assert.ok(readFileSync(out).length > 10_000, "the letters are curves, not bars");
rmSync(folder, { recursive: true });
console.log("OK: letters");
