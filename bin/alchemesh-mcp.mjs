#!/usr/bin/env node
/**
 * alchemesh-mcp — Compact stdio JSON-RPC 2.0 MCP server (4 tools, ~1,000 o200k tokens).
 * Powered by Alchemesh's bundled pure-Rust WebAssembly engine (zero external dependencies).
 * Full parity with native `alchemesh-mcp`: fused `eval(out=[...])`, batched `export(paths=[...])`,
 * named `view`, single-part `inspect(part=...)`, staleness tracking, and `--log`/`ALCHEMESH_MCP_LOG`.
 */

import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { appendFile, mkdir, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir, userInfo } from "node:os";
import { delimiter, dirname, extname, isAbsolute, join, parse, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { loadAlchemesh } from "../lib/index.mjs";
import { BLENDER_WRITERS, writeThroughBlender } from "./blender-bridge.mjs";
import { EditorLink, editorLinkMode, INSTRUCTIONS } from "./editor-link.mjs";
import { evalWithFiles, limitImports, positiveInteger, setting, unsupportedPath } from "./local-files.mjs";

const VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf-8")
).version;

const SPEC_RESOURCE_TOPICS = [
  ["deform", "Deform, solidify, noise displacement, and smooth SDF booleans"],
  ["curves", "2D sketches, 2D booleans, bezier/NURBS paths, and sweeps"],
  ["uv", "Smooth normals, MikkTSpace/radial tangents, LSCM UVs, and vcolor"],
  ["normals", "Smooth normals, tangents, UVs, and vertex color baking"],
  ["remesh", "Voxel remesh, topology repair, plane bisect, and asset load"],
  ["scene", "Multi-part hierarchy, assertions, lint intents, and instancing"],
];

function buildPromptsList() {
  return [
    {
      name: "print-ready-part",
      description:
        "Design and verify a watertight 3D-printable part in mm with wall-thickness, lint, and .3mf/.png output.",
      arguments: [
        { name: "part", description: "Optional part description or name", required: false },
      ],
    },
    {
      name: "visual-review",
      description:
        "Inspect geometry invariants/features and render multi-angle quad, iso, and cutaway section previews.",
      arguments: [{ name: "part", description: "Optional target part name", required: false }],
    },
    {
      name: "assembly-check",
      description:
        "Verify a multi-part assembly with clearance/grounded/connected assertions, full lint, and scene export.",
      arguments: [
        { name: "parts", description: "Optional comma-separated part names", required: false },
      ],
    },
  ];
}

function getPrompt(name, args) {
  const target = (key, fallback) => {
    const v = args && typeof args[key] === "string" ? args[key].trim() : "";
    return v.length > 0 ? v : fallback;
  };
  if (name === "print-ready-part") {
    const part = target("part", "the target part");
    return {
      ok: true,
      result: {
        description: "Build and verify a 3D-printable part in millimetres",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Design ${part} in Alchemesh-Pipe using units("mm"). Enforce strict=true, verify WT=ok NM=0 B=0 and wall thickness via inspect(part=..., lint=true), and export both a studio preview PNG and a .3mf file in one eval(out=[...]) call.`,
            },
          },
        ],
      },
    };
  }
  if (name === "visual-review") {
    const part = target("part", "the current scene");
    return {
      ok: true,
      result: {
        description: "Render diagnostic views and inspect invariants/features",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Inspect ${part} with inspect(lint=true), render a quad shaded preview and a section cutaway (mode="section") via export(paths=[...]), and verify dimensions, features, and visual symmetry before final export.`,
            },
          },
        ],
      },
    };
  }
  if (name === "assembly-check") {
    const parts = target("parts", "all named parts");
    return {
      ok: true,
      result: {
        description: "Audit multi-part assembly contacts, clearances, and scene export",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Verify ${parts} as a multi-part assembly: check grounded(), connected(), and clearance() assertions, run inspect(lint=true) to confirm zero unintended PART_INTERSECTION or GRAZING_GAP findings, and export/render with scene=true.`,
            },
          },
        ],
      },
    };
  }
  return {
    ok: false,
    message: `unknown prompt '${name}' (valid: print-ready-part, visual-review, assembly-check)`,
  };
}

function buildResourcesList() {
  return [
    {
      uri: "alchemesh://spec",
      name: "Alchemesh-Pipe compact specification",
      description: "Compact zero-shot Alchemesh-Pipe language reference",
      mimeType: "text/plain",
    },
    ...SPEC_RESOURCE_TOPICS.map(([topic, description]) => ({
      uri: `alchemesh://spec/${topic}`,
      name: `Alchemesh-Pipe topic: ${topic}`,
      description,
      mimeType: "text/plain",
    })),
  ];
}

function readResource(uri, specPipe, engine) {
  if (uri === "alchemesh://spec") {
    return {
      ok: true,
      result: {
        contents: [{ uri, mimeType: "text/plain", text: specPipe }],
      },
    };
  }
  if (typeof uri === "string" && uri.startsWith("alchemesh://spec/")) {
    const topic = uri.slice("alchemesh://spec/".length);
    if (SPEC_RESOURCE_TOPICS.some(([t]) => t === topic)) {
      return {
        ok: true,
        result: {
          contents: [{ uri, mimeType: "text/plain", text: engine.specTopic(topic) }],
        },
      };
    }
  }
  const valid = ["alchemesh://spec", ...SPEC_RESOURCE_TOPICS.map(([t]) => `alchemesh://spec/${t}`)];
  return {
    ok: false,
    message: `unknown resource URI '${uri}' (valid: ${valid.join(", ")})`,
  };
}

/**
 * The real folders of `--root DIR` and `ALCHEMESH_MCP_ROOT`, read as the native server does.
 * A value that names no folder is an error: dropping it would leave another limit than the one asked for.
 */
function parseRoots(argv, envRoot) {
  // The variable had another name. Ignoring it would open a folder that nobody asked for.
  if (envRoot === undefined && process.env.SCULTA_MCP_ROOT !== undefined) {
    throw new Error("SCULTA_MCP_ROOT is not read anymore: name the folders in ALCHEMESH_MCP_ROOT");
  }
  if (envRoot?.trim() === "") {
    throw new Error("ALCHEMESH_MCP_ROOT is empty: name a folder, or unset it to stay in the start folder");
  }
  const given = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--root") {
      if (i + 1 === argv.length) throw new Error("--root needs a folder");
      given.push(argv[++i]);
    } else if (argv[i].startsWith("--root=")) {
      given.push(argv[i].slice("--root=".length));
    }
  }
  if (envRoot !== undefined) given.push(...envRoot.split(delimiter));
  return given.map((value) => {
    const dir = value.trim();
    if (!dir || !statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`--root '${dir}' is not a folder`);
    }
    const real = realPath(dir);
    if (real === null) throw new Error(`--root '${dir}' cannot be resolved`);
    return real;
  });
}

/** The folder that a server makes for itself where the start folder is no limit. */
const WORKSPACE = "alchemesh-workspace";

const isInside = (path, dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/** The real home folder, or null when there is none. An empty HOME is no answer, as in the native server. */
function homeFolder() {
  try {
    const home = homedir() || userInfo().homedir;
    return isAbsolute(home) ? realpathSync.native(home) : null;
  } catch {
    return null;
  }
}

/**
 * The root of a server that was given none: the folder it was started in, as in the native server.
 * Some clients start their servers in `/` or in the home folder. A whole disk, or a folder that has
 * the home folder in it, limits nothing, so there the server gets a folder of its own and says where.
 */
function defaultRoot() {
  let start;
  try {
    start = realpathSync.native(process.cwd());
  } catch (err) {
    throw new Error(`cannot resolve the start folder: ${err.message}`);
  }
  const home = homeFolder();
  const tooWide = (dir) => dir === parse(dir).root || (home !== null && isInside(home, dir));
  if (!tooWide(start)) return start;
  let own = null;
  try {
    if (home !== null) {
      mkdirSync(join(home, WORKSPACE), { recursive: true });
      own = realpathSync.native(join(home, WORKSPACE));
    }
  } catch {
    // The home folder has no place for it: a read-only disk, or a file with that name.
  }
  // A new folder that only this user can open: others can write in the temporary one.
  if (own === null || tooWide(own)) {
    try {
      own = realpathSync.native(mkdtempSync(join(tmpdir(), `${WORKSPACE}-`)));
    } catch (err) {
      throw new Error(`cannot make a folder for the files: ${err.message}. Start with --root <folder>`);
    }
  }
  process.stderr.write(
    `WARN: no --root, and the start folder '${start}' is too wide to be the limit: ` +
      `files are read and written only in '${own}'. Start with --root <folder> to choose another.\n`
  );
  return own;
}

/** Most symlinks followed while resolving one path, as Linux's own limit. */
const MAX_LINK_HOPS = 40;

/**
 * Where `p` really points: symlinks (dangling ones too) resolved on the nearest existing
 * ancestor, then the missing tail appended. Returns null for a symlink loop, an unreadable
 * link, or a ".." after a missing folder: collapsing that on paper would skip any symlink
 * before it, so the caller refuses it rather than guess. Uses realpath(3), not Node's
 * JS realpath, which collapses ".." before looking at the disk.
 *
 * A path is checked, then opened again by name, so a symlink swapped inside a root between
 * the two can escape. Exploiting that needs a second writer inside the root.
 */
function realPath(p, hops = 0) {
  // A drive-relative path ("D:foo" on Windows) is relative to that drive's own folder, not ours.
  if (!isAbsolute(p) && parse(p).root !== "") return null;
  const abs = isAbsolute(p) ? p : process.cwd() + sep + p;
  // Split by hand: path.join and path.resolve would collapse ".." on paper.
  const top = parse(abs).root;
  const parts = abs
    .slice(top.length)
    .split(sep === "\\" ? /[\\/]/ : "/")
    .filter((s) => s !== "" && s !== ".");
  const tail = [];
  for (;;) {
    const cur = top + parts.join(sep);
    try {
      return join(realpathSync.native(cur), ...tail);
    } catch {
      // Not resolvable as it stands: a dangling link, or a part that does not exist yet.
    }
    let isLink = false;
    try {
      isLink = lstatSync(cur).isSymbolicLink();
    } catch {
      // Does not exist yet.
    }
    if (isLink) {
      if (hops >= MAX_LINK_HOPS) return null;
      let target;
      try {
        target = readlinkSync(cur);
      } catch {
        return null;
      }
      if (!isAbsolute(target) && parse(target).root !== "") return null;
      // A rooted target with no drive (\foo on Windows) stays on the link's drive.
      const noDrive = sep === "\\" && /^[\\/](?![\\/])/.test(target);
      const next = !isAbsolute(target)
        ? top + [...parts.slice(0, -1), target].join(sep)
        : noDrive
          ? top.replace(/[\\/]+$/, "") + target
          : target;
      return realPath([next, ...tail].join(sep), hops + 1);
    }
    if (parts.length === 0 || parts[parts.length - 1] === "..") return null;
    tail.unshift(parts.pop());
  }
}

/** Options that cannot be understood stop the server before it answers anything. */
function startOrExit(read) {
  try {
    return read();
  } catch (err) {
    process.stderr.write(`ERR: ${err.message}\n`);
    process.exit(2);
  }
}

const LIMIT_FLAGS = new Map([["--max-faces", "maxFaces"], ["--max-import-bytes", "maxBytes"]]);

function parseLimits(argv) {
  const limits = {};
  for (let i = 0; i < argv.length; i++) {
    const [flag, value] = argv[i].split(/=(.*)/s);
    const limit = LIMIT_FLAGS.get(flag);
    if (!limit) continue;
    const raw = value ?? argv[++i];
    if (raw === undefined) throw new Error(`${flag} requires a positive integer`);
    limits[limit] = positiveInteger(raw);
    if (!limits[limit]) throw new Error(`${flag} must be a positive integer (got '${raw}')`);
  }
  return limits;
}

const LIMITS = startOrExit(() => parseLimits(process.argv.slice(2)));

// File-access roots: `--root DIR`, repeatable, and `ALCHEMESH_MCP_ROOT=DIR[:DIR]`, or else `defaultRoot`.
const ROOTS = startOrExit(() => {
  const given = parseRoots(process.argv.slice(2), setting("MCP_ROOT"));
  return given.length > 0 ? given : [defaultRoot()];
});

const LINK_MODE = startOrExit(() => editorLinkMode(process.argv.slice(2)));

const insideRoots = (real) => real !== null && ROOTS.some((root) => isInside(real, root));

function assertInsideRoots(p, what) {
  if (insideRoots(realPath(p))) return;
  throw new Error(`${what} '${p}' is outside the allowed --root folder(s): ${ROOTS.join(", ")}`);
}

function parseLogPath(argv, envLog) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--log" && i + 1 < argv.length) {
      const val = argv[i + 1].trim();
      if (val) return val;
    } else if (argv[i].startsWith("--log=")) {
      const val = argv[i].slice("--log=".length).trim();
      if (val) return val;
    }
  }
  const envVal = typeof envLog === "string" ? envLog.trim() : "";
  return envVal || null;
}

function collectEvalOutPaths(args) {
  if (args?.out == null) return [];
  if (typeof args.out === "string") {
    const s = args.out.trim();
    if (!s) throw new Error("'out' path must be non-empty");
    return [s];
  }
  if (!Array.isArray(args.out)) {
    throw new Error("'out' must be a path string or array of path strings");
  }
  const out = [];
  for (const item of args.out) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error("every entry in 'out' must be a non-empty string");
    }
    const s = item.trim();
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

function collectExportPaths(args) {
  const out = [];
  if (args?.path !== undefined) {
    if (typeof args.path !== "string" || !args.path.trim()) {
      throw new Error("'path' must be a non-empty string");
    }
    out.push(args.path.trim());
  }
  if (args?.paths !== undefined) {
    if (!Array.isArray(args.paths)) {
      throw new Error("'paths' must be an array of non-empty strings");
    }
    for (const item of args.paths) {
      if (typeof item !== "string" || !item.trim()) {
        throw new Error("every entry in 'paths' must be a non-empty string");
      }
      const s = item.trim();
      if (!out.includes(s)) out.push(s);
    }
  }
  if (out.length === 0) {
    throw new Error("missing 'path' or non-empty 'paths'");
  }
  return out;
}

const ARG_KINDS = {
  boolean: ["a boolean", (v) => typeof v === "boolean"],
  string: ["a string", (v) => typeof v === "string"],
  size: ["an integer", Number.isInteger],
};

/**
 * An optional argument: absent or null is undefined; any other value must be of `kind`, so
 * `"scene": "true"` is an error instead of quietly meaning the default (as in the native server).
 */
function optArg(args, key, kind) {
  const v = args?.[key];
  if (v == null) return undefined;
  const [what, ok] = ARG_KINDS[kind];
  if (!ok(v)) throw new Error(`'${key}' must be ${what}, got ${JSON.stringify(v)}`);
  return v;
}

/** A non-empty trimmed string, or undefined. */
function optStr(args, key) {
  const s = optArg(args, key, "string")?.trim();
  return s ? s : undefined;
}

function pngDimensions(bytes, fallback) {
  if (
    bytes instanceof Uint8Array &&
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return [view.getUint32(16, false), view.getUint32(20, false)];
  }
  return [fallback, fallback];
}

async function exportSinglePath(session, p, { part, isScene, size, view, mode = "shaded" }) {
  const parent = dirname(p);
  if (parent && parent !== ".") {
    await mkdir(parent, { recursive: true });
  }
  const ext = extname(p).replace(/^\./, "").toLowerCase();
  const modeTag = mode === "shaded" ? "" : ` [${mode}]`;
  if (isScene) {
    const partsCount = Object.keys(session.inspect().parts ?? {}).length;
    if (ext === "png") {
      const t0 = performance.now();
      const deferMark = typeof session.canMarkRendered === "function" && session.canMarkRendered();
      const bytes = session.exportViewPngBytes({ size, view, mode, scene: true, markRendered: !deferMark });
      await writeFile(p, bytes);
      if (deferMark) session.markRendered();
      const [w, h] = pngDimensions(bytes, size);
      const ms = performance.now() - t0;
      return [
        `OK rendered ${w}x${h} scene ${view}${modeTag} preview '${p}' (parts=${partsCount}) [${ms.toFixed(2)}ms]`,
        bytes,
      ];
    }
    if (ext === "svg") {
      const t0 = performance.now();
      const svg = session.exportSceneSvg();
      await writeFile(p, svg, "utf-8");
      const ms = performance.now() - t0;
      return [
        `OK drew scene engineering blueprint '${p}' (parts=${partsCount}) [${ms.toFixed(2)}ms]`,
        null,
      ];
    }
    if (ext in BLENDER_WRITERS) {
      await writeThroughBlender(session.exportSceneBytes("glb"), p);
      const byteLen = (await stat(p)).size;
      return [`OK exported multi-node scene '${p}' (${byteLen} bytes, parts=${partsCount})`, null];
    }
    const bytes = session.exportSceneBytes(ext);
    await writeFile(p, bytes);
    return [`OK exported multi-node scene '${p}' (${bytes.length} bytes, parts=${partsCount})`, null];
  }

  const t0 = performance.now();
  if (ext === "png") {
    const deferMark = typeof session.canMarkRendered === "function" && session.canMarkRendered();
    const bytes = session.exportViewPngBytes({ part, size, view, mode, scene: false, markRendered: !deferMark });
    await writeFile(p, bytes);
    if (deferMark) session.markRendered();
    const [w, h] = pngDimensions(bytes, size);
    const ms = performance.now() - t0;
    return [`OK rendered ${w}x${h} ${view}${modeTag} preview '${p}' [${ms.toFixed(2)}ms]`, bytes];
  }
  if (ext in BLENDER_WRITERS) {
    await writeThroughBlender(session.exportBytes("glb", { part }), p);
  } else {
    const writtenBytes = session.exportBytes(ext, { part, size });
    await writeFile(p, writtenBytes);
  }
  const ms = performance.now() - t0;
  if (ext === "svg") {
    return [`OK drew engineering blueprint '${p}' [${ms.toFixed(2)}ms]`, null];
  }
  const inv = session.invariants(part);
  const volume = Number(inv.volume);
  const volumeText = volume > 0 && volume < 0.001 ? volume.toExponential(2) : volume.toFixed(3);
  return [
    `OK exported '${p}' V=${inv.verts} F=${inv.faces} WT=${inv.watertight ? "ok" : "BAD"} NM=${inv.non_manifold_edges} vol=${volumeText}`,
    null,
  ];
}

function formatOmittedList(omitted, totalOmitted) {
  if (!Array.isArray(omitted) || omitted.length === 0) return "";
  if (totalOmitted > omitted.length) {
    return `${omitted.join(", ")}, ... (+${totalOmitted - omitted.length} more)`;
  }
  return omitted.join(", ");
}

function multiPartSingleExportNote(session, part, isScene) {
  if (isScene || part) return null;
  const sync = session.syncStatus();
  const count = Number(sync.parts ?? 0);
  const insts = Number(sync.instances ?? 0);
  const last = sync.last_part;
  const totalOmitted = Number(sync.omitted_count ?? (last ? Math.max(0, count - 1) + insts : 0));
  if (!last || totalOmitted <= 0) return null;
  const omittedStr = formatOmittedList(sync.omitted_parts, totalOmitted);
  const suffix = omittedStr ? ` [omitted: ${omittedStr}]` : "";
  if (insts === 0) {
    return `NOTE: exported last part '${last}' only (parts=${count}); pass scene=true for all parts${suffix}`;
  }
  return `NOTE: exported last part '${last}' only (parts=${count}, instances=${insts}); pass scene=true for all parts${suffix}`;
}

function consumedHelperExportNote(session, isScene) {
  if (!isScene) return null;
  const helpers = session.syncStatus().consumed_helpers;
  if (!Array.isArray(helpers) || helpers.length === 0) return null;
  return `note: scene includes ${helpers.length} consumed helper(s) [${helpers.join(", ")}]; prefix with '_' or del() to omit`;
}

function facetedNote(session, paths, { part, isScene }) {
  const told = paths.some((path) => /\.(step|stp)$/i.test(path)) && session.facetedInStep({ part, scene: isScene });
  return told ? `NOTE: ${told}` : null;
}

const renderViews = new Set(["quad", "all", "front", "f", "back", "b", "right", "r", "left", "l", "top", "t", "iso", "hero"]);
const renderModes = new Map([
  ["shaded", "shaded"], ["default", "shaded"], ["studio", "shaded"],
  ["section", "section"], ["cutaway", "section"], ["cross", "section"],
  ["wire", "wire"], ["wireframe", "wire"], ["clay", "wire"],
  ["scale", "scale"], ["ruler", "scale"], ["dim", "scale"], ["dimensioned", "scale"],
]);

function exportOptions(args, paths) {
  const part = optStr(args, "part") ?? "";
  const isScene = optArg(args, "scene", "boolean") ?? false;
  const inline = optArg(args, "inline", "boolean") ?? true;
  if (paths.length && part && isScene) throw new Error("Choose 'part' or 'scene=true' for export, not both");
  const size = optArg(args, "size", "size") ?? 512;
  const view = optArg(args, "view", "string")?.trim() ?? "quad";
  const modeRaw = (optArg(args, "mode", "string")?.trim() ?? "shaded").toLowerCase();
  const mode = renderModes.get(modeRaw);
  if (!mode) {
    throw new Error(`unknown render mode '${modeRaw}' (expected shaded|section|wire|scale)`);
  }
  if (paths.some((path) => extname(path).toLowerCase() === ".png")) {
    if (size < 0 || size > 0xffffffff) {
      throw new Error(`'size' must be a non-negative 32-bit integer, got ${size}`);
    }
    if (!renderViews.has(view.toLowerCase())) {
      throw new Error("'view' must name a preview angle: quad, front, back, right, left, top, or iso");
    }
  }
  return { part, isScene, size, view, mode, inline };
}

/** The page of a paired session sends the lightest type that its browser can write. */
function imageType(bytes) {
  return bytes[0] === 0x52 ? "image/webp" : bytes[0] === 0xff ? "image/jpeg" : "image/png";
}

/**
 * Refuse an argument the tool does not declare, so a typo (`stirct`) or an option the tool
 * does not have (`camera`) is an error instead of being ignored. Same text as native.
 */
function unknownArgumentError(tools, name, args) {
  const valid = tools.find((t) => t.name === name)?.inputSchema.properties;
  if (!valid) return null;
  if (typeof args !== "object" || Array.isArray(args)) return "ERR: tool arguments must be an object";
  const unknown = Object.keys(args).sort().find((k) => !Object.hasOwn(valid, k));
  if (unknown === undefined) return null;
  return `ERR: ${name}: unknown argument '${unknown}' (valid: ${Object.keys(valid).sort().join(", ")})`;
}

/** The tools, with the way into an open page. The engine does not know about pages, so its list does not have it. */
const withEditor = (tools, description) =>
  tools.map((tool) => (tool.name === "inspect" ? { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, editor: { type: "string", description } } } } : tool));

/** For a client that does not ask for the list of tools again. */
const pairedNews = (tools) =>
  ["These tools work in the open scene of the person now:", ...tools.map(({ name, description, inputSchema }) => `${name}(${Object.keys(inputSchema.properties).join(", ")}): ${description}`)].join("\n");

/** Write `paths` and add a line for each to `lines`, which has the evaluation when there was one. */
async function exportPaths(engine, session, paths, options, lines) {
  const context = lines.length ? ` after eval succeeded (scene at r${session.syncStatus().rev})` : "";
  const failed = (path, why) => [true, [...lines, `ERR: export '${path}' failed${context}: ${why}`].join("\n"), []];
  const refused = unsupportedPath(engine, session, paths, options.isScene);
  if (refused) return failed(...refused);
  const pngs = [];
  for (const path of paths) {
    try {
      const [line, png] = await exportSinglePath(session, path, options);
      lines.push(line);
      if (options.inline && png) pngs.push(png);
    } catch (err) {
      return failed(path, err instanceof Error ? err.message : String(err));
    }
  }
  const material = session.materialNote(paths, { part: options.part, scene: options.isScene });
  const notes = [
    multiPartSingleExportNote(session, options.part, options.isScene),
    consumedHelperExportNote(session, options.isScene),
    facetedNote(session, paths, options),
    material && `NOTE: ${material}`,
  ];
  return [false, [...lines, ...notes.filter(Boolean)].join("\n"), pngs];
}

/** The answer of a tool, with a line about the parts that nothing holds when there is news. */
async function callTool(engine, session, name, args) {
  const [isError, text, pngs] = await handleToolCall(engine, session, name, args);
  const asks = name === "inspect" && args?.lint === true && !args.topic;
  const line = !isError && (name === "eval" || asks) ? session.adrift({ all: asks }) : null;
  return [isError, line ? `${text}\n${line}` : text, pngs];
}

async function handleToolCall(engine, session, name, args) {
  try {
    if (name === "eval") {
      if (typeof args?.code !== "string") {
        return [true, "ERR: missing 'code' string", []];
      }
      const outPaths = collectEvalOutPaths(args);
      for (const p of outPaths) assertInsideRoots(p, "output path");
      const options = exportOptions(args, outPaths);
      const strict = optArg(args, "strict", "boolean") ?? true;
      const allow = (path) => assertInsideRoots(path, "filesystem import path");
      const obs = await evalWithFiles(engine, session, args.code, { strict }, { allow });
      const lines = [obs.text];
      const critique = session.lint().critique;
      if (typeof critique === "string" && critique.length > 0) {
        lines.push(critique);
      }
      if (outPaths.length === 0) return [false, lines.join("\n"), []];
      return exportPaths(engine, session, outPaths, options, lines);
    }
    if (name === "inspect") {
      const topic = optStr(args, "topic");
      const lint = optArg(args, "lint", "boolean") ?? false;
      const partName = optStr(args, "part");
      if (topic) {
        return [false, engine.specTopic(topic), []];
      }
      if (lint) {
        return [false, session.lint().text, []];
      }
      if (partName) {
        const obsText = session.inspectPart(partName);
        const featText = session.features(partName).text;
        return [false, `${obsText}\n${featText}`, []];
      }
      const obs = session.inspect();
      return [false, obs.text, []];
    }
    if (name === "tx") {
      const action = optArg(args, "action", "string") ?? "";
      const tag = optStr(args, "tag") ?? "";
      const msg = session.tx(action, tag);
      return [false, msg, []];
    }
    if (name === "export") {
      const paths = collectExportPaths(args);
      for (const p of paths) assertInsideRoots(p, "output path");
      const options = exportOptions(args, paths);
      return exportPaths(engine, session, paths, options, []);
    }
    return [true, `ERR: unknown tool '${name}' (valid: eval, inspect, tx, export)`, []];
  } catch (err) {
    return [true, `ERR: ${err instanceof Error ? err.message : String(err)}`, []];
  }
}

function journalSync(session) {
  try {
    return session.syncStatus();
  } catch {
    // Keep the standalone journal's fallback if the session trapped.
    return { rev: 0, stale_render: false, stale_export: false };
  }
}

async function appendJournal(logPath, recSeq, tool, args, sync, isError, text, pngs, ms, isRetry = false) {
  try {
    const parent = dirname(logPath);
    if (parent && parent !== ".") {
      await mkdir(parent, { recursive: true });
    }
    const argsBytes = Buffer.byteLength(JSON.stringify(args ?? {}), "utf-8");
    const codeBytes = typeof args?.code === "string" ? Buffer.byteLength(args.code, "utf-8") : 0;
    const textStr = String(text || "");
    const respTextBytes = Buffer.byteLength(textStr, "utf-8");
    let imageBytes = 0;
    const imageDims = [];
    if (!isError && Array.isArray(pngs)) {
      for (const pngBytes of pngs) {
        if (pngBytes instanceof Uint8Array && pngBytes.length > 0) {
          imageBytes += pngBytes.length;
          imageDims.push(pngDimensions(pngBytes, 512));
        }
      }
    }
    const entry = {
      rec: `r${recSeq}`,
      tool,
      rev: sync.rev,
      ms: Math.round(ms * 100) / 100,
      ok: !isError,
      stale_render: sync.stale_render,
      stale_export: sync.stale_export,
      images: isError ? 0 : pngs.length,
      args,
      summary: textStr.split("\n")[0] || "",
      text,
      telemetry: {
        args_bytes: argsBytes,
        code_bytes: codeBytes,
        resp_text_bytes: respTextBytes,
        image_bytes: imageBytes,
        image_dims: imageDims,
        is_retry: Boolean(isRetry),
      },
    };
    await appendFile(logPath, JSON.stringify(entry) + "\n", "utf-8");
    return null;
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
}

const MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** The lines of `stream`. A line over `limit` bytes is dropped as it arrives, and `null` takes its place. */
async function* readLines(stream, limit) {
  let pieces = [];
  let size = 0;
  for await (const chunk of stream) {
    for (let start = 0; start < chunk.length; ) {
      const end = chunk.indexOf("\n", start) + 1 || chunk.length;
      size += end - start;
      if (size > limit) pieces = [];
      else pieces.push(chunk.subarray(start, end));
      if (chunk[end - 1] === 0x0a) {
        yield size > limit ? null : Buffer.concat(pieces).toString();
        pieces = [];
        size = 0;
      }
      start = end;
    }
  }
  if (size > 0) yield size > limit ? null : Buffer.concat(pieces).toString();
}

async function runServer() {
  let logPath = parseLogPath(process.argv.slice(2), setting("MCP_LOG"));
  if (!insideRoots(realPath(process.cwd()))) {
    // Keep relative logs in the launch folder. Preserve symlinks followed by "..".
    if (logPath && !isAbsolute(logPath)) logPath = process.cwd() + sep + logPath;
    startOrExit(() => process.chdir(ROOTS[0]));
  }
  let engine = await loadAlchemesh();
  limitImports(engine, LIMITS);
  const specPipe = engine.spec({ dialect: "pipe", gbnf: false });
  const flag = process.argv.slice(2).find(arg => arg.startsWith("--editor="));
  const bridge = flag && await import("./editor-session.mjs");
  let editor = bridge && await bridge.connectEditor(flag.slice("--editor=".length), process.cwd());
  const ownTools = withEditor(engine.mcpTools(), "Code of an open editor page.");
  let tools = bridge ? bridge.editorTools : ownTools;
  let session = engine.createSession();
  // A paired session works in the editor itself.
  const link = new EditorLink(bridge ? "off" : LINK_MODE, (path) => assertInsideRoots(path, "filesystem import path"));
  /** Who asks. A paired page shows the name beside each change. */
  let client;
  let recSeq = 0;
  let journalWarningShown = false;
  let prevCallFailed = false;

  const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");

  /** Works in the open page that has this code from now on, or in the scene of this server again without one. */
  const goTo = async (code) => {
    if (typeof code !== "string") throw Error("editor is a text.");
    if (code) {
      // Node 18 has this only in a module.
      globalThis.crypto ??= (await import("node:crypto")).webcrypto;
      const [{ pairEditor }, { callsOver, editorTools }] = await Promise.all([import("./editor-pairing.mjs"), import("./editor-session.mjs")]);
      const call = callsOver(await pairEditor(code));
      editor = { close() {}, call: (...args) => call(...args).catch(error => { throw error.isOver ? Error(`${error.message} To go back to your own scene, call inspect with an empty editor.`) : error; }) };
      tools = withEditor(editorTools, "Another code, or nothing to go back to your own scene.");
    } else {
      editor = null;
      tools = ownTools;
    }
    send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
  };

  for await (const line of readLines(process.stdin, MAX_FRAME_BYTES)) {
    if (line === null) {
      const message = `request exceeds ${MAX_FRAME_BYTES}-byte frame limit`;
      send({ jsonrpc: "2.0", id: null, error: { code: -32600, message } });
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;

    let req;
    try {
      req = JSON.parse(trimmed);
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: `parse error: ${err.message}` },
      });
      continue;
    }

    if (!req || typeof req !== "object" || Array.isArray(req)) continue;
    if (req.id === undefined) continue;
    const { id, method } = req;

    if (method === "initialize") {
      client = req.params?.clientInfo;
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: { ...(!bridge && { listChanged: true }) }, prompts: {}, resources: {} },
          serverInfo: { name: "alchemesh-mcp", version: VERSION },
          ...(!bridge && LINK_MODE !== "off" && { instructions: INSTRUCTIONS }),
        },
      });
    } else if (method === "ping") {
      send({ jsonrpc: "2.0", id, result: {} });
    } else if (method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools } });
    } else if (method === "prompts/list") {
      send({ jsonrpc: "2.0", id, result: { prompts: buildPromptsList() } });
    } else if (method === "prompts/get") {
      const name = typeof req.params?.name === "string" ? req.params.name : "";
      const got = getPrompt(name, req.params?.arguments ?? {});
      if (got.ok) {
        send({ jsonrpc: "2.0", id, result: got.result });
      } else {
        send({ jsonrpc: "2.0", id, error: { code: -32602, message: got.message } });
      }
    } else if (method === "resources/list") {
      send({ jsonrpc: "2.0", id, result: { resources: buildResourcesList() } });
    } else if (method === "resources/read") {
      const uri = typeof req.params?.uri === "string" ? req.params.uri : "";
      const read = readResource(uri, specPipe, engine);
      if (read.ok) {
        send({ jsonrpc: "2.0", id, result: read.result });
      } else {
        send({ jsonrpc: "2.0", id, error: { code: -32602, message: read.message } });
      }
    } else if (method === "tools/call") {
      const name = req.params?.name ?? "";
      let args = req.params?.arguments ?? {};
      recSeq += 1;
      const t0 = performance.now();
      let argError = unknownArgumentError(tools, name, args);
      let news = "";
      if (!bridge && name === "inspect" && args?.editor !== undefined) {
        const { editor: code, ...rest } = args;
        // The code never gets into the journal.
        args = rest;
        if (!argError) try {
          await goTo(code);
          if (code) news = pairedNews(tools);
        } catch (error) {
          argError = "ERR: " + error.message;
        }
      }
      const [isError, text, pngs, editorVersion = null] = argError
        ? [true, argError, []]
        : editor
          ? await editor.call(name, args, path => assertInsideRoots(path, "output path"), client?.title ?? client?.name).catch(error => [true, "ERR: " + error.message, []])
          : await callTool(engine, session, name, args);
      if (engine._trapped) {
        engine = await loadAlchemesh(undefined, { fresh: true });
        limitImports(engine, LIMITS);
        session = engine.createSession();
        link.forget();
      }
      const ms = performance.now() - t0;
      const isRetry = prevCallFailed && !isError;
      prevCallFailed = Boolean(isError);
      if (logPath) {
        const error = await appendJournal(
          logPath,
          recSeq,
          name,
          args,
          // Only the tab knows its revision. No paired reply reports render or export freshness.
          editor ? { rev: editorVersion, stale_render: null, stale_export: null } : journalSync(session),
          isError,
          text,
          pngs,
          ms,
          isRetry
        );
        if (error && !journalWarningShown) {
          journalWarningShown = true;
          process.stderr.write(`WARN: Alchemesh could not write the MCP journal '${logPath}': ${error.message}\n`);
        }
      }
      const content = [{ type: "text", text }];
      if (!isError && Array.isArray(pngs)) {
        for (const pngBytes of pngs) {
          if (pngBytes instanceof Uint8Array && pngBytes.length > 0) {
            content.push({
              type: "image",
              data: Buffer.from(pngBytes).toString("base64"),
              mimeType: imageType(pngBytes),
            });
          }
        }
      }
      if (news && !isError) content.push({ type: "text", text: news });
      const editorLine = editor ? null : await link.after(session, name, args, { failed: isError, ms });
      if (editorLine) content.push({ type: "text", text: editorLine });
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content,
          isError,
        },
      });
    } else {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `method not found: ${method}` },
      });
    }
  }
  editor?.close();
  link.close();
  session.free();
}

runServer().catch((err) => {
  process.stderr.write(`ERR: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
