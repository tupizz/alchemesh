// A drawing with too much to compare is refused in the module that people load. The engine counts there with
// 32 bits, so a count that is right in the Rust tests can start again from zero here and let the drawing in.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "alchemesh.mjs");
const tmp = mkdtempSync(join(tmpdir(), "alchemesh-npm-drawings-"));
const drawing = (count, rect) => `<svg xmlns="http://www.w3.org/2000/svg">${Array.from({ length: count }, (_, i) => rect(i)).join("")}</svg>`;

// Each stripe has 7 * count pairs of sides that reach the same X, so 25,000 have 4,374,950,000: 80 million more than
// 32 bits hold, and 80 million is a count that the engine takes.
const stripes = drawing(25_000, (i) => `<rect y="${i}" width="1000" height="0.5"/>`);
// All of these stand on one line, and each corner cuts the sides of every wider one.
const nested = drawing(3_000, (i) => `<rect x="${i}" width="${6_000 - 2 * i}" height="50"/>`);

try {
  for (const [name, svg, colors, why] of [
    ["stripes", stripes, "", /too many long lines side by side/],
    ["stripes", stripes, ", colors=true", /too many long lines side by side/],
    ["nested", nested, ", colors=true", /cross in too many places/],
  ]) {
    writeFileSync(join(tmp, `${name}.svg`), svg);
    // Without the limit it does not end, so the process is stopped.
    const run = spawnSync(process.execPath, [CLI, "eval", "--out", join(tmp, "part.stl"), "-"], {
      cwd: tmp, encoding: "utf8", input: `part = load("${name}.svg"${colors})\n`, timeout: 60_000,
    });
    assert.equal(run.error, undefined, `${name}${colors} did not end in a minute`);
    assert.match(run.stdout + run.stderr, why, `${name}${colors}`);
    assert.notEqual(run.status, 0, `${name}${colors} was taken`);
  }
  console.log("PASS: drawings with too much to compare are refused in the module");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
