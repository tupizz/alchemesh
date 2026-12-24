/**
 * Node.js Blender CLI bridge for the formats that only Blender writes, from glTF 2.0 (`.glb`) bytes.
 * Used only by CLI/MCP entrypoints in `bin/`; never imported by edge/browser bundles in `lib/`.
 */

import { execFile } from "node:child_process";
import { mkdir, realpath, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
let seq = 0;

/** The Blender operator that writes each format the engine cannot write alone. */
export const BLENDER_WRITERS = {
  blend: "bpy.ops.wm.save_as_mainfile",
  fbx: "bpy.ops.export_scene.fbx",
};

/** Convert `.glb` bytes into the format of `outPath` using a local Blender executable. */
export async function writeThroughBlender(glbBytes, outPath) {
  const ext = extname(outPath).slice(1).toLowerCase();
  // Resolve the folder on disk, as the --root check does: path.resolve would collapse a ".."
  // after a symlinked folder on paper and save somewhere else.
  await mkdir(dirname(outPath), { recursive: true });
  const absOut = join(await realpath(dirname(outPath)), basename(outPath));

  const tmpGlb = join(tmpdir(), `alchemesh_blend_bridge_${process.pid}_${++seq}.glb`);
  await writeFile(tmpGlb, glbBytes);

  const py =
    `import bpy; bpy.ops.wm.read_factory_settings(use_empty=True); ` +
    `bpy.ops.import_scene.gltf(filepath=${JSON.stringify(tmpGlb)}); ` +
    `${BLENDER_WRITERS[ext]}(filepath=${JSON.stringify(absOut)})`;

  const envBin = process.env.BLENDER_BIN?.trim();
  const candidates = envBin
    ? [envBin]
    : process.platform === "darwin"
      ? ["blender", "/Applications/Blender.app/Contents/MacOS/Blender"]
      : ["blender"];

  const timeoutMs = Math.min(
    600_000,
    Math.max(5_000, Number(process.env.BLENDER_TIMEOUT_SECS || 60) * 1000 || 60_000)
  );
  try {
    let lastErr = null;
    for (const bin of candidates) {
      try {
        await execFileAsync(bin, ["--background", "--factory-startup", "--python-exit-code", "1", "--python-expr", py], {
          timeout: timeoutMs,
        });
        return;
      } catch (err) {
        if (err && err.code === "ENOENT") {
          lastErr = err;
          continue;
        }
        if (err && err.killed) {
          throw new Error(`Blender .${ext} export timed out after ${Math.round(timeoutMs / 1000)}s (${bin})`);
        }
        const detail = (err?.stderr || err?.stdout || err?.message || String(err)).trim();
        throw new Error(`Blender .${ext} export failed (${bin}): ${detail}`);
      }
    }
    throw new Error(
      `Blender executable not found for .${ext} export (tried: ${candidates.join(", ")}; ` +
        `install Blender or set BLENDER_BIN=/path/to/blender)`
    );
  } finally {
    await unlink(tmpGlb).catch(() => {});
  }
}
