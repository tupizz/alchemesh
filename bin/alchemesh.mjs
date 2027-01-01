#!/usr/bin/env node
/**
 * alchemesh CLI — cross-platform pure-WASM headless 3D polyhedral modeling engine.
 */

import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { loadAlchemesh } from "../lib/index.mjs";
import { linkOf } from "./editor-link.mjs";
import { BLENDER_WRITERS, writeThroughBlender } from "./blender-bridge.mjs";
import { cannotRead, evalWithFiles, limitImports, readAsset, unsupportedPath } from "./local-files.mjs";

const VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf-8")
).version;

const scriptOptions = "[--dialect|-d pipe|compact] [--unit|-u UNIT] [--strict|--no-strict] [--json] [--critique] [--profile general|mechanical|print] [--raw-box] [--scene] [--laid-flat] [--pivot origin|center|base] [--smooth DEG] [--editor-link]";
const previewOptions = "[--size PX] [--view quad|front|back|right|left|top|iso]";
const scriptUsage = `${scriptOptions} [--out|-o FILE] [--render PNG] [--draw SVG] ${previewOptions} [file|-]`;
const commandUsage = new Map([
  ["eval", `alchemesh eval ${scriptUsage}`],
  ["lint", `alchemesh lint ${scriptUsage}`],
  ["render", `alchemesh render ${scriptOptions} (--out|-o|--render) PNG [--draw SVG] ${previewOptions} [file|-]`],
  ["draw", `alchemesh draw ${scriptOptions} (--out|-o|--draw) SVG [--render PNG] ${previewOptions} [file|-]`],
  ["inspect", "alchemesh inspect [--unit|-u UNIT] [--yup|--no-yup] [--json] <file>"],
  ["spec", "alchemesh spec [--dialect|-d pipe|compact] [--topic|-t TOPIC | TOPIC] [--gbnf]"],
  ["mcp", "alchemesh mcp [--root DIR]... [--log FILE] [--max-faces N] [--max-import-bytes N] [--editor-link=local|full|off | --no-editor-link]"],
  ["setup", "alchemesh setup claude-desktop|codex|cursor|vscode|antigravity|grok|gemini|opencode"],
  ["version", "alchemesh version | alchemesh --version | alchemesh -V"],
]);

function printHelp() {
  process.stdout.write(
    `alchemesh ${VERSION} (WASM) — pure-Rust headless 3D polyhedral modeling engine for AI agents\n\n` +
      `USAGE:\n  ${[...commandUsage.values()].join("\n  ")}\n` +
      `  alchemesh help [subcommand]\n  alchemesh --help\n\n` +
      `KEY OPTIONS:\n` +
      `  --scene               Export/render/draw ALL named parts together\n` +
      `                        (default without --scene exports ONLY the last-modified part)\n` +
      `  --laid-flat           For a 3D printer: ALL named parts, each on its best side, beside the others\n` +
      `  --out, -o FILE        Write a mesh or PNG. Repeat or separate paths with commas for eval and lint.\n` +
      `  --render PNG          Render studio preview PNG (combine with --scene for full assembly)\n` +
      `  --view VIEW           Preview angle: quad|front|back|right|left|top|iso (default: quad)\n` +
      `  --size PX             Preview PNG size in pixels (default: 512)\n` +
      `  --draw SVG            Emit 3-view orthographic blueprint SVG (combine with --scene for full assembly)\n` +
      `  --unit, -u UNIT       Model unit: m|cm|mm|um|in|ft (default: m)\n` +
      `  --strict/--no-strict  Enforce watertight manifold geometry and reject perturbed Boolean results (default: --strict)\n` +
      `  --critique            Run deterministic craftsmanship lint & assembly contact checks\n` +
      `  --profile PROFILE     Lint threshold profile: general|mechanical|print (default: general)\n` +
      `  --editor-link         Print a link that opens a copy of the scene in the online editor\n` +
      `  --json                Emit machine-readable JSON observation to stdout\n\n` +
      `EXAMPLES:\n` +
      `  alchemesh eval --scene --out scene.glb --render preview.png scene.alchemesh\n` +
      `  alchemesh spec --topic deform   # also: curves, uv, remesh, scene\n\n` +
      `EXIT CODES:\n` +
      `  0  Success\n` +
      `  1  Script, I/O, or export error\n` +
      `  2  Invalid CLI usage or flag\n` +
      `  3  Strict manifold/invariant check failed\n`
  );
}

class UsageError extends Error {}

function usageErr(msg) {
  throw new UsageError(msg);
}

function requireVal(args, i, flag, hint) {
  const value = args[i + 1];
  if (value === undefined || value.trim() === "" || /^(?:--|-[A-Za-z]$)/.test(value)) {
    usageErr(`${flag} requires ${hint}`);
  }
  return value;
}

function requireDialect(engine, args, i, flag) {
  const dialect = requireVal(args, i, flag, "value (pipe|compact)");
  try {
    engine.spec({ dialect });
  } catch (err) {
    usageErr(err.message);
  }
  return dialect;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf-8");
}

function isHelp(arg) {
  return arg === "--help" || arg === "-h";
}

function unknownCommand(cmd) {
  if (cmd === "docs") {
    usageErr("unknown subcommand 'docs'. Run `alchemesh spec` for the language reference or `alchemesh --help` for usage.");
  }
  usageErr(`unknown subcommand '${cmd}'. Run \`alchemesh --help\`.`);
}

async function main() {
  const args = process.argv.slice(2);
  const [cmd, topic] = args;
  if (cmd === undefined || isHelp(cmd) || (cmd === "help" && (topic === undefined || isHelp(topic) || topic === "help"))) {
    printHelp();
    return;
  }

  const end = args.indexOf("--", 1);
  const helpFlag = args.slice(1, end === -1 ? args.length : end).some(isHelp);
  if (cmd === "help" || (cmd !== "--version" && cmd !== "-V" && helpFlag)) {
    const command = cmd === "help" ? topic : cmd;
    const usage = commandUsage.get(command);
    if (usage === undefined) unknownCommand(command);
    process.stdout.write(`USAGE:\n  ${usage}\n\n  -h, --help  Print this help\n`);
    return;
  }

  if (cmd === "version" || cmd === "--version" || cmd === "-V") {
    process.stdout.write(`alchemesh ${VERSION}\n`);
    return;
  }

  if (!commandUsage.has(cmd)) unknownCommand(cmd);
  if (cmd === "mcp") {
    await import("./alchemesh-mcp.mjs");
    return;
  }
  if (cmd === "setup") {
    const { setup } = await import("./setup.mjs");
    if (args.length > 2) usageErr(`unexpected argument '${args[2]}' for 'alchemesh setup'`);
    process.exitCode = await setup(args[1]).catch((error) => usageErr(error.message));
    return;
  }

  const engine = await loadAlchemesh();
  limitImports(engine);

  if (cmd === "spec") {
    let dialect = "pipe";
    let gbnf = false;
    let topic = null;
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (a === "--dialect" || a === "-d") {
        dialect = requireDialect(engine, args, i++, a);
      } else if (a === "--topic" || a === "-t") {
        topic = requireVal(args, i++, a, "value (deform|curves|uv|remesh|scene)");
      } else if (a === "--gbnf") {
        gbnf = true;
      } else if (a.startsWith("-")) {
        usageErr(`unknown flag '${a}' for 'alchemesh spec'. Run 'alchemesh --help'.`);
      } else if (topic === null) {
        topic = a;
      } else {
        usageErr(`unexpected argument '${a}' for 'alchemesh spec'. Run 'alchemesh --help'.`);
      }
    }
    try {
      const out = topic !== null ? engine.specTopic(topic) : engine.spec({ dialect, gbnf });
      process.stdout.write(out + "\n");
      return;
    } catch (err) {
      usageErr(err instanceof Error ? err.message : String(err));
    }
  }

  if (cmd === "inspect") {
    let unit = null;
    let yup = null;
    let asJson = false;
    let filePath = null;
    let optionsEnded = false;
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (!optionsEnded && a === "--") {
        optionsEnded = true;
        continue;
      }
      if (!optionsEnded && (a === "--unit" || a === "-u")) {
        unit = requireVal(args, i++, a, "value (m|cm|mm|um|in|ft)");
      } else if (!optionsEnded && a === "--yup") {
        yup = true;
      } else if (!optionsEnded && a === "--no-yup") {
        yup = false;
      } else if (!optionsEnded && a === "--json") {
        asJson = true;
      } else if (!optionsEnded && a.startsWith("-")) {
        usageErr(`unknown flag '${a}' for 'alchemesh inspect'. Run 'alchemesh --help'.`);
      } else if (filePath === null) {
        filePath = a;
      } else {
        usageErr(`unexpected extra argument '${a}' for 'alchemesh inspect'`);
      }
    }
    if (!filePath) usageErr("'alchemesh inspect' requires an input file path");
    let session;
    try {
      const bytes = await readAsset(filePath);
      session = engine.createSession();
      if (unit !== null) {
        try {
          session.setUnit(unit);
        } catch (err) {
          usageErr(err instanceof Error ? err.message : String(err));
        }
      }
      session.insertAsset(filePath, bytes);
      const yupArg = yup === null ? "" : `, yup=${yup ? "true" : "false"}`;
      const obs = session.eval(`mesh = load(${JSON.stringify(filePath)}${yupArg})`, {
        dialect: "pipe",
        strict: false,
      });
      const detail = session.inspectPart("mesh");
      const inv = session.invariants("mesh");
      if (asJson) {
        process.stdout.write(
          JSON.stringify({
            ok: true,
            file: filePath,
            invariants: inv,
            text: detail,
            warnings: obs.warnings ?? [],
          }) + "\n"
        );
      } else {
        process.stdout.write(detail + "\n");
      }
    } catch (err) {
      if (err instanceof UsageError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (asJson) {
        process.stdout.write(JSON.stringify({ ok: false, error: msg }) + "\n");
      } else {
        process.stderr.write(`ERR: ${msg}\n`);
      }
      process.exitCode = 1;
    } finally {
      session?.free();
    }
    return;
  }

  const isLintCmd = cmd === "lint";
  let dialect = "pipe";
  let unit = null;
  let strict = true;
  let critique = isLintCmd;
  let lintProfile = "general";
  let includeRawBox = false;
  let asJson = false;
  let exportScene = false;
  let laidFlat = false;
  let pivot = null;
  let smoothDeg = null;
  let editorLink = false;
  const outPaths = [];
  let renderPath = null;
  let drawPath = null;
  let renderSize = 512;
  let renderView = "quad";
  let inFile = null;
  let optionsEnded = false;

  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (!optionsEnded && a === "--") {
      optionsEnded = true;
      continue;
    }
    if (optionsEnded) {
      if (inFile !== null) usageErr(`unexpected extra input file '${a}' (only one script file is accepted)`);
      inFile = a;
      continue;
    }
    if (a === "--dialect" || a === "-d") {
      dialect = requireDialect(engine, args, i++, a);
    } else if (a === "--unit" || a === "-u") {
      unit = requireVal(args, i++, a, "value (m|cm|mm|um|in|ft)");
    } else if (a === "--out" || a === "-o") {
      const val = requireVal(args, i++, a, "output path");
      if (cmd === "render") renderPath = val;
      else if (cmd === "draw") drawPath = val;
      else {
        for (const part of val.split(",")) {
          const trimmed = part.trim();
          if (!trimmed) usageErr(`--out list contains an empty path ('${val}')`);
          outPaths.push(trimmed);
        }
      }
    } else if (a === "--render") {
      renderPath = requireVal(args, i++, a, "PNG path");
    } else if (a === "--draw") {
      drawPath = requireVal(args, i++, a, "SVG path");
    } else if (a === "--size") {
      const raw = requireVal(args, i++, a, "positive pixel integer");
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 0xffffffff || String(parsed) !== raw.trim()) {
        usageErr(`invalid --size '${raw}': expected positive integer up to 4294967295`);
      }
      renderSize = Math.min(Math.max(parsed, 128), 2048);
      if (renderSize !== parsed) {
        process.stderr.write(`WARN: --size ${parsed} clamped to ${renderSize} (supported range 128..=2048)\n`);
      }
    } else if (a === "--view") {
      renderView = requireVal(args, i++, a, "value (quad|front|back|right|left|top|iso)");
    } else if (a === "--strict") {
      strict = true;
    } else if (a === "--no-strict") {
      strict = false;
    } else if (a === "--critique") {
      critique = true;
    } else if (a === "--profile") {
      lintProfile = requireVal(args, i++, a, "value (general|mechanical|print)").trim().toLowerCase();
      if (!["general", "mechanical", "print"].includes(lintProfile)) {
        usageErr(`unknown lint profile '${lintProfile}' (expected general, mechanical, or print)`);
      }
    } else if (a === "--raw-box") {
      includeRawBox = true;
    } else if (a === "--json") {
      asJson = true;
    } else if (a === "--editor-link") {
      editorLink = true;
    } else if (a === "--scene") {
      exportScene = true;
    } else if (a === "--laid-flat") {
      laidFlat = true;
      exportScene = true;
    } else if (a === "--pivot") {
      pivot = requireVal(args, i++, a, "value (origin|center|base)").trim().toLowerCase();
      if (!["origin", "world", "center", "centre", "base", "bottom"].includes(pivot)) {
        usageErr(`unknown pivot '${pivot}' (expected origin, center, base)`);
      }
    } else if (a === "--smooth") {
      const raw = requireVal(args, i++, a, "angle in degrees (e.g. 35; 0 = flat)");
      smoothDeg = Number(raw);
      if (raw.trim() === "" || !Number.isFinite(smoothDeg) || smoothDeg < 0) {
        usageErr(`--smooth requires an angle in degrees (e.g. 35; 0 = flat), got '${raw}'`);
      }
    } else if (a.startsWith("-") && a !== "-") {
      usageErr(`unknown flag '${a}'. Run 'alchemesh --help'.`);
    } else if (inFile !== null) {
      usageErr(`unexpected extra input file '${a}' (only one script file is accepted)`);
    } else {
      inFile = a;
    }
  }

  if (inFile === "") usageErr("empty input path (use - for stdin)");
  if (cmd === "render" && !renderPath) {
    usageErr("'alchemesh render' requires '--out preview.png'");
  }
  if (cmd === "draw" && !drawPath) {
    usageErr("'alchemesh draw' requires '--out blueprint.svg'");
  }
  // The render path always gets PNG bytes and the draw path always gets SVG, whatever the file is called.
  const requireExt = (flag, p, ext) => {
    if (extname(p).toLowerCase() !== `.${ext}`) usageErr(`${flag} expects a .${ext} path (got '${p}')`);
  };
  if (renderPath) requireExt(cmd === "render" ? "--out" : "--render", renderPath, "png");
  if (drawPath) requireExt(cmd === "draw" ? "--out" : "--draw", drawPath, "svg");

  let session;
  let obs;
  try {
    const src = !inFile || inFile === "-" ? await readStdin() : await readFile(inFile, "utf-8").catch(cannotRead(inFile));
    session = engine.createSession();
    if (unit !== null) {
      try {
        session.setUnit(unit);
      } catch (err) {
        usageErr(err instanceof Error ? err.message : String(err));
      }
    }
    // --pivot / --smooth set scene export defaults; `pivot(...)` / `smooth(...)` in the script override them.
    const exportDefaults = [];
    if (pivot !== null) exportDefaults.push(`pivot("${pivot}")`);
    if (smoothDeg !== null) exportDefaults.push(smoothDeg > 0 ? `smooth(${Math.min(smoothDeg, 180)})` : "flat()");
    if (exportDefaults.length > 0) session.eval(exportDefaults.join("\n") + "\n", { dialect: "pipe", strict });
    const scriptDir = inFile && inFile !== "-" ? dirname(inFile) : "";
    obs = await evalWithFiles(engine, session, src, { dialect, strict }, { scriptDir });

    const refused = outPaths.length > 1 && unsupportedPath(engine, session, outPaths, exportScene);
    if (refused) throw new Error(refused.join(": "));

    const partCount = Object.keys(obs.parts ?? {}).length;
    const sync = session.syncStatus();
    const instMatch = /\binsts=(\d+)/.exec(obs.text ?? "");
    const instCount = Number(sync.instances ?? (instMatch ? Number.parseInt(instMatch[1], 10) : 0));
    const totalObjs = partCount + instCount;
    const wroteAny = outPaths.length > 0 || Boolean(renderPath || drawPath);
    if (!exportScene && wroteAny && partCount > 0 && totalObjs > 1) {
      const last = sync.last_part || "last";
      const omitted = Array.isArray(sync.omitted_parts) ? sync.omitted_parts : [];
      const omittedCount = Number(sync.omitted_count ?? totalObjs - 1);
      const omittedNote = omitted.length > 0
        ? ` (omitted: ${omittedCount > omitted.length ? `${omitted.join(", ")}, ... (+${omittedCount - omitted.length} more)` : omitted.join(", ")})`
        : "";
      const note = `scene has ${totalObjs} objects, but exported/rendered only the last part ('${last}') because --scene was not set${omittedNote}. Pass --scene to export/render all ${totalObjs} objects together.`;
      process.stderr.write(`NOTE: ${note}\n`);
      // A caller that reads only the JSON on stdout must see it too.
      if (asJson) (obs.warnings ??= []).push(note);
    }
    if (exportScene && wroteAny) {
      const helpers = session.syncStatus().consumed_helpers;
      if (Array.isArray(helpers) && helpers.length > 0) {
        process.stderr.write(
          `NOTE: --scene includes ${helpers.length} consumed helper part(s) [${helpers.join(", ")}]; prefix helpers with '_' or call del() to omit them from multi-part exports.\n`
        );
      }
    }

    // The files and the pictures are of this scene. The answer and the link are about the script.
    const shown = laidFlat ? session.laidFlat() : session;
    const isStep = outPaths.some((path) => /\.(step|stp)$/i.test(path));
    for (const note of [laidFlat && shown.largerThanBed(), isStep && shown.facetedInStep({ scene: exportScene }), shown.materialNote(outPaths, { scene: exportScene })].filter(Boolean)) {
      process.stderr.write(`NOTE: ${note}\n`);
      if (asJson) (obs.warnings ??= []).push(note);
    }

    if (renderPath) outPaths.push(renderPath);
    // Render PNG bytes before writing any file so an invalid --view never clobbers earlier outputs (#842).
    let pngBytes;
    if (outPaths.some((p) => extname(p).replace(/^\./, "").toLowerCase() === "png")) {
      pngBytes = exportScene
        ? shown.exportScenePngBytes(renderSize, renderView)
        : shown.exportBytes("png", { size: renderSize, view: renderView });
    }
    for (const outPath of outPaths) {
      const ext = extname(outPath).replace(/^\./, "").toLowerCase();
      if (ext === "png") {
        await writeFile(outPath, pngBytes);
      } else {
        const throughBlender = ext in BLENDER_WRITERS;
        const format = throughBlender ? "glb" : ext;
        const bytes = exportScene ? shown.exportSceneBytes(format) : shown.exportBytes(format);
        if (throughBlender) await writeThroughBlender(bytes, outPath);
        else await writeFile(outPath, bytes);
      }
    }
    if (drawPath) {
      const svgData = exportScene ? shown.exportSceneSvg() : shown.exportBytes("svg");
      await writeFile(drawPath, svgData);
    }

    // The options of this command are lines of the script there.
    const inEditor = editorLink && await editorLinkOf(session, dialect, [...(unit === null ? [] : [`units("${unit}")`]), ...exportDefaults, src].join("\n"));
    const lintRep = critique ? session.lint({ includeRawBox, profile: lintProfile }) : null;
    if (isLintCmd) {
      if (asJson) {
        process.stdout.write(JSON.stringify({ ...lintRep, warnings: obs.warnings, boolean_approximate: obs.boolean_approximate, ...(inEditor && { editor: inEditor }) }) + "\n");
      } else {
        process.stdout.write((lintRep.text ?? "") + "\n");
        for (const warning of obs.warnings ?? []) process.stderr.write(`WARN: ${warning}\n`);
      }
    } else if (asJson) {
      const payload = { ...obs, ...(lintRep && { lint: lintRep }), ...(inEditor && { editor: inEditor }) };
      process.stdout.write(JSON.stringify(payload) + "\n");
    } else {
      process.stdout.write(obs.text + "\n");
      if (lintRep?.critique) process.stdout.write(lintRep.critique + "\n");
    }
    if (inEditor && !asJson) {
      if (inEditor.link) process.stdout.write(`editor: ${inEditor.link}\n`);
      if (inEditor.files?.length) process.stdout.write(`drop in the editor: ${inEditor.files.join(", ")}\n`);
      if (inEditor.why) process.stderr.write(`NOTE: no editor link for this scene: ${inEditor.why}\n`);
    }
    if (strict && !obs.ok) {
      process.exitCode = 3;
    }
  } catch (err) {
    if (err instanceof UsageError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    const warnings = Array.isArray(obs?.warnings) ? obs.warnings : [];
    if (asJson) {
      const payload = warnings.length > 0 ? { ok: false, error: msg, warnings } : { ok: false, error: msg };
      process.stdout.write(JSON.stringify(payload) + "\n");
    } else {
      for (const warning of warnings) process.stderr.write(`WARN: ${warning}\n`);
      process.stderr.write(`ERR: ${msg}\n`);
    }
    process.exitCode = session && strict && msg.includes("invariant violation on '") ? 3 : 1;
  } finally {
    session?.free();
  }
}

async function editorLinkOf(session, dialect, script) {
  if (!/pipe$/.test(dialect)) return { why: "the editor reads only the pipe dialect" };
  return linkOf(session, script).catch((error) => ({ why: error.message }));
}

main().catch((err) => {
  process.stderr.write(`ERR: ${err instanceof Error ? err.message : String(err)}\n`);
  // Let Node finish closing the redirected streams, including on Windows.
  process.exitCode = err instanceof UsageError ? 2 : 1;
});
