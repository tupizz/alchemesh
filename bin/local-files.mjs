/** Files on this machine for the npm programs: the WebAssembly engine cannot read the disk. */

import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { lettersIn, loadLetters } from "../lib/letters.mjs";
import { loadPeople, personIn } from "../lib/person.mjs";
import { BLENDER_WRITERS } from "./blender-bridge.mjs";

let maxImportBytes = 0;

/** The value of the variable `ALCHEMESH_<name>`. */
export function setting(name) {
  return process.env[`ALCHEMESH_${name}`];
}

/** The number in `text`, or undefined when it is not a positive integer. */
export function positiveInteger(text) {
  return /^\+?\d+$/.test(text) && Number(text) > 0 ? Number(text) : undefined;
}

/**
 * Limit what scripts load. The environment has the limits that `options` does not, and a value there
 * that is not a positive integer is ignored, as in the native programs.
 */
export function limitImports(engine, options = {}) {
  const inEnvironment = (name) => positiveInteger(setting(name)?.trim());
  const { maxBytes = inEnvironment("MAX_IMPORT_BYTES"), maxFaces = inEnvironment("MAX_FACES") } = options;
  engine.setImportLimits({ maxBytes, maxFaces });
  maxImportBytes = engine.maxFileBytes;
}

/** What to do with the error of the file system about `path`. */
export function cannotRead(path) {
  return (err) => {
    const hint = err.code === "ENOENT" ? ". Check the path, including the file name and extension." : "";
    throw new Error(`cannot read '${path}': ${err.message}${hint}`);
  };
}

export async function readAsset(path) {
  const info = await stat(path).catch(cannotRead(path));
  if (!info.isFile()) throw new Error(`'${path}' is not a regular file`);
  if (info.size > maxImportBytes) throw new Error(`'${path}' exceeds max import size (${maxImportBytes} bytes)`);
  return readFile(path);
}

/**
 * The first path in a format that cannot be written, and why. Ask before writing any of them, so
 * that a request leaves all its files or none.
 */
export function unsupportedPath(engine, session, paths, scene) {
  const written = engine.formats().filter((f) => f.write).flatMap((f) => [...f.extensions, ...f.aliases]);
  for (const path of paths) {
    const format = extname(path).slice(1).toLowerCase();
    if (written.includes(format) || format in BLENDER_WRITERS) continue;
    try {
      if (scene) session.exportSceneBytes(format);
      else session.exportBytes(format);
    } catch (err) {
      return [path, err.message];
    }
  }
}

let people;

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
  const run = () => session.eval(code, options);
  for (;;) {
    try {
      return people ? people.during(session, run) : run();
    } catch (err) {
      if (!people && personIn(err)) {
        people = await loadPeople();
        continue;
      }
      const letters = lettersIn(err);
      if (letters) {
        session.insertAsset(letters, await loadLetters(letters));
        continue;
      }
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
