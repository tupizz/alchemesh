/** Files on this machine for the npm programs: the WebAssembly engine cannot read the disk. */

import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";

const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

export async function readAsset(path) {
  const info = await stat(path).catch((err) => {
    throw new Error(`cannot read '${path}': ${err.message}`);
  });
  if (!info.isFile()) throw new Error(`'${path}' is not a regular file`);
  if (info.size > MAX_IMPORT_BYTES) throw new Error(`'${path}' exceeds max import size (${MAX_IMPORT_BYTES} bytes)`);
  return readFile(path);
}

/**
 * Evaluate a script that may load files from the current folder and include files beside itself.
 *
 * Meshes that the script names in quotes are attached first, so that a script with many of them runs
 * once. The engine names any other file it misses: a computed name, or an include. That file is
 * attached and the script runs again, on the same scene, because a refused script leaves no trace.
 *
 * `allow(path)` throws when the script may not read that path.
 */
export async function evalWithFiles(engine, session, code, options, { scriptDir = "", allow = () => {} } = {}) {
  const meshes = new Set(engine.formats().filter((f) => f.read).flatMap((f) => [...f.extensions, ...f.aliases]));
  const attached = new Set();
  const attach = async (name, path = name) => {
    attached.add(name);
    allow(path);
    session.insertAsset(name, await readAsset(path));
  };
  for (const [, double, single] of code.matchAll(/#.*|"([^"\n]*)"|'([^'\n]*)'/g)) {
    const name = double ?? single ?? "";
    if (attached.has(name) || !meshes.has(extname(name).slice(1).toLowerCase())) continue;
    await attach(name).catch(() => {}); // the script may never load it
  }
  attached.clear();
  for (;;) {
    try {
      return session.eval(code, options);
    } catch (err) {
      const missing = /filesystem import disabled in sandboxed mode; upload '(.*)' in request assets/.exec(err.message);
      if (!missing || attached.has(missing[1])) throw err;
      const included = err.message.includes("include(): ");
      try {
        await attach(missing[1], included ? join(scriptDir, missing[1]) : missing[1]);
      } catch (reason) {
        throw new Error(err.message.replace(missing[0], () => reason.message));
      }
    }
  }
}
