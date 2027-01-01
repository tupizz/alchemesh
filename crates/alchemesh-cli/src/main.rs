//! alchemesh: Unix-composable headless 3D modeling CLI for AI agents.

use alchemesh_app::{editor_link, export_file, faceted_in_files, has_extension, omitted_parts, unsupported_path, Omitted, Preview, Selection};
use alchemesh_core::fs_roots::{parse_roots_from, root_env};
use alchemesh_core::{Format, LintOptions, LintProfile, MeshInvariants, PreviewOptions, Scene, Unit};
use alchemesh_lang::{
    eval_script_typed, spec_topic, with_limits, Dialect, SPEC_COMPACT, SPEC_PIPE, SPEC_PIPE_GBNF,
};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process;

mod camera;
mod convert_cmd;
mod ledger;

const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Write one line to stdout, returning `false` cleanly when a downstream pipe (`head`, `grep -q`, etc.) closes early.
pub(crate) fn write_stdout_line(line: &str) -> bool {
    let mut out = io::stdout().lock();
    match writeln!(out, "{line}").and_then(|()| out.flush()) {
        Ok(()) => true,
        Err(e) if e.kind() == io::ErrorKind::BrokenPipe => false,
        Err(e) => {
            eprintln!("ERR: stdout write failed: {e}");
            process::exit(1);
        }
    }
}

/// Says why nothing was made: in JSON for `--json`, and to a person otherwise.
pub(crate) fn say_error(as_json: bool, why: &str) {
    if as_json {
        write_stdout_line(&serde_json::json!({ "ok": false, "error": why }).to_string());
    } else {
        eprintln!("ERR: {why}");
    }
}

const SCRIPT_OPTIONS: &str = "[--dialect|-d pipe|compact] [--unit|-u UNIT] [--chord-tol LEN] [--strict|--no-strict] [--no-fs] [--allow-import-dir|--fs-root DIR] [--json] [--critique] [--profile general|mechanical|print] [--raw-box] [--contact-tolerance LEN] [--report-disjoint] [--scene] [--laid-flat] [--pivot origin|center|base] [--smooth DEG] [--editor-link]";
const PREVIEW_OPTIONS: &str =
    "[--size PX] [--view quad|front|back|right|left|top|iso] [--mode shaded|section|wire|scale] [--aa]";
const DRAW_FORMATS: &str = "SVG|PDF|DXF";
const DRAW_OPTIONS: &str = "[--callouts] [--fit SPEC]";

fn command_usage(cmd: &str) -> Option<String> {
    let options = match cmd {
        "eval" | "lint" => format!(
            "{SCRIPT_OPTIONS} [--out|-o FILE] [--render PNG] [--draw {DRAW_FORMATS}] {DRAW_OPTIONS} {PREVIEW_OPTIONS} [file|-]"
        ),
        "render" => format!(
            "{SCRIPT_OPTIONS} ((--out|-o|--render) PNG [{PREVIEW_OPTIONS} | --camera FILE] | --turntable N [--size PX] [--out DIR]) [--draw {DRAW_FORMATS}] {DRAW_OPTIONS} [file|-]"
        ),
        "draw" => format!(
            "{SCRIPT_OPTIONS} (--out|-o|--draw) {DRAW_FORMATS} {DRAW_OPTIONS} [--render PNG] {PREVIEW_OPTIONS} [file|-]"
        ),
        "inspect" => format!(
            "[--unit|-u m|cm|mm|um|in|ft] [--yup|--no-yup] [--json] <file.({})>",
            Format::IMPORT_EXTENSIONS.join("|")
        ),
        "convert" => "[--from FMT] [--to FMT] [--dialect|-d pipe|compact] [--from-unit UNIT] [--to-unit|--unit|-u UNIT] [--from-up auto|y|z] [--to-up auto|y|z] [--merge] [--repair] [--ascii|--binary] [--extrude DEPTH] [--section Z] [--voxel-res N] [--pivot origin|center|base] [--smooth DEG] [--size PX] [--view quad|front|back|right|left|top|iso] [--json] [--out|-o FILE]... <input> [output]".into(),
        "ledger" => "[--json] [--schema-tokens N] [--skill-file FILE]... [--transcript FILE]... [--vision-tokens-per-image N] [session.jsonl|-]".into(),
        "spec" => "[--dialect|-d pipe|compact] [--topic|-t TOPIC | TOPIC] [--gbnf]".into(),
        "doctor" => "[--json]".into(),
        "version" => return Some("alchemesh version | alchemesh --version | alchemesh -V".into()),
        _ => return None,
    };
    Some(format!("alchemesh {cmd} {options}"))
}

fn print_help() {
    let general_gap = LintOptions::for_profile(LintProfile::General).grazing_ratio;
    let mechanical_gap = LintOptions::for_profile(LintProfile::Mechanical).grazing_ratio;
    let usage = [
        "eval", "lint", "render", "draw", "inspect", "convert", "ledger", "spec", "doctor",
        "version",
    ]
    .iter()
    .filter_map(|cmd| command_usage(cmd))
    .collect::<Vec<_>>()
    .join("\n  ");
    write_stdout_line(&format!(
        "alchemesh {VERSION} — pure-Rust headless 3D polyhedral modeling engine for AI agents\n\n\
         USAGE:\n  {usage}\n  alchemesh help [subcommand]\n  alchemesh --help\n\n\
         KEY OPTIONS:\n\
           --scene               Export/render/draw ALL named parts together\n\
                                 (default without --scene exports ONLY the last-modified part)\n\
           --laid-flat           For a 3D printer: ALL named parts, each on its best side, beside the others\n\
           --out, -o FILE        Write a mesh or PNG. Repeat or separate paths with commas for eval and lint.\n\
           --render PNG          Render studio preview PNG (combine with --scene for full assembly)\n\
           --view VIEW           Preview angle: quad|front|back|right|left|top|iso (default: quad)\n\
           --mode MODE           Preview mode: shaded|section|wire|scale (default: shaded)\n\
           --aa                  Enable 2x supersampled antialiasing on PNG previews\n\
           --size PX             Preview PNG size in pixels (default: 512)\n\
           --camera FILE         Render one JSON camera frame (eye, target, up, width, height,\n\
                                 and ortho_height or fov_y_degrees)\n\
           --turntable N         Render 1 to 3600 PNG frames in the --out directory (default: frames)\n\
           --draw FILE           Write an SVG, PDF or DXF drawing (combine with --scene for all parts)\n\
           --callouts            Opt-in Ø bore and bolt-circle callouts on SVG and PDF blueprints\n\
           --fit SPEC            Attach designer-supplied fit designation (e.g. H7 or 20=H7; repeatable, implies --callouts)\n\
           --unit, -u UNIT       Model unit: m|cm|mm|um|in|ft (default: m)\n\
          --chord-tol LEN       Max radial chord error for circular features in model units (#880)\n\
           --strict/--no-strict  Enforce watertight manifold geometry and reject perturbed Boolean results (default: --strict)\n\
           --critique            Run deterministic craftsmanship lint & assembly contact checks\n\
           --contact-tolerance L Absolute NEAR_GAP window in model units\n\
                                 (default: {general_gap:e} * each pair's bounding-box diagonal, {mechanical_gap:e} with --profile mechanical|print)\n\
           --report-disjoint     Also list DISJOINT pairs in the contact graph\n\
           --json                Emit machine-readable JSON observation to stdout\n\
           --pivot MODE          glTF node origin for every part: origin|center|base (default: origin)\n\
           --smooth DEG          Default auto-smooth angle for parts that never call smooth()/flat() (0 = flat)\n\
           --editor-link         Print a link that opens a copy of the scene in the online editor\n\
         \n\
         EXAMPLES:\n\
           alchemesh eval --scene --out scene.glb --render preview.png scene.alchemesh\n\
           alchemesh convert part.3mf part.glb\n\
           alchemesh convert --from-unit in --to-unit mm --from-up y model.obj -o model.stl,preview.png\n\
           alchemesh spec --topic deform     # also: curves, uv, remesh, scene, stdlib\n\
         \n\
         EXIT CODES:\n\
           0  Success\n\
           1  Script, I/O, or export error\n\
           2  Invalid CLI usage or flag\n\
           3  Strict manifold/invariant check failed"
    ));
}

// A following flag cannot be an option value. Leave negative numbers and "-" alone.
pub(crate) fn option_value(args: &[String], i: usize) -> Option<&str> {
    let value = args.get(i + 1)?;
    if value.starts_with("--") || matches!(value.as_bytes(), [b'-', c] if c.is_ascii_alphabetic()) {
        return None;
    }
    Some(value)
}

fn missing_file_hint(missing: bool) -> &'static str {
    if missing {
        ". Check the path, including the file name and extension."
    } else {
        ""
    }
}

fn read_error(path: &str, error: &io::Error) -> String {
    let hint = missing_file_hint(error.kind() == io::ErrorKind::NotFound);
    format!("cannot read '{path}': {error}{hint}")
}

fn set_input_file(input: &mut Option<String>, arg: &str) {
    if input.is_some() {
        eprintln!("ERR: unexpected extra input file '{arg}' (only one script file is accepted)");
        process::exit(2);
    }
    *input = Some(arg.to_string());
}

fn is_help(arg: &str) -> bool {
    matches!(arg, "--help" | "-h")
}

fn unknown_command(cmd: &str) -> ! {
    if cmd == "docs" {
        eprintln!("ERR: unknown subcommand 'docs'. Run `alchemesh spec` for the language reference or `alchemesh --help` for usage.");
    } else {
        eprintln!("ERR: unknown subcommand '{cmd}'. Run `alchemesh --help`.");
    }
    process::exit(2);
}

fn main() {
    alchemesh_core::import::apply_env_import_limits();
    alchemesh_app::made::invite();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(cmd) = args.first().map(String::as_str) else {
        print_help();
        return;
    };
    if is_help(cmd)
        || (cmd == "help" && args.get(1).is_none_or(|arg| is_help(arg) || arg == "help"))
    {
        print_help();
        return;
    }
    let help_flag = args[1..]
        .iter()
        .take_while(|arg| arg.as_str() != "--")
        .any(|arg| is_help(arg));
    if cmd == "help" || (!matches!(cmd, "--version" | "-V") && help_flag) {
        let topic = if cmd == "help" { &args[1] } else { cmd };
        let usage = command_usage(topic).unwrap_or_else(|| unknown_command(topic));
        write_stdout_line(&format!(
            "USAGE:\n  {usage}\n\n  -h, --help  Print this help"
        ));
        return;
    }

    match cmd {
        "version" | "--version" | "-V" => {
            write_stdout_line(&format!("alchemesh {VERSION}"));
            return;
        }
        "doctor" => {
            let mut as_json = false;
            for arg in args.iter().skip(1) {
                match arg.as_str() {
                    "--json" => as_json = true,
                    other => {
                        eprintln!(
                            "ERR: unknown argument '{other}' for `alchemesh doctor`. Usage: alchemesh doctor [--json]"
                        );
                        process::exit(2);
                    }
                }
            }
            let exe_path = std::env::current_exe().ok();
            let probe_tool = |bin: &str| -> Option<String> {
                std::process::Command::new(bin)
                    .arg("--version")
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                    .filter(|s| !s.is_empty())
            };
            let node_ver = probe_tool("node");
            let npm_ver = probe_tool("npm");

            let mut wasm_path: Option<PathBuf> = None;
            let mut candidates = Vec::new();
            if let Ok(cwd) = std::env::current_dir() {
                candidates.push(cwd.join("wasm").join("alchemesh.wasm"));
            }
            if let Some(ref exe) = exe_path {
                for anc in exe.ancestors().take(4) {
                    candidates.push(anc.join("wasm").join("alchemesh.wasm"));
                }
            }
            for cand in candidates {
                if cand.is_file() {
                    wasm_path = Some(cand);
                    break;
                }
            }
            let wasm_size = wasm_path
                .as_ref()
                .and_then(|p| std::fs::metadata(p).ok())
                .map(|m| m.len());

            let env_roots = root_env().and_then(|env| parse_roots_from(std::iter::empty::<&str>(), env));
            let (mcp_root_ok, mcp_root_status, mcp_roots, mcp_root_err) = match env_roots {
                Ok(roots) => (
                    true,
                    if roots.is_empty() { "unrestricted" } else { "ok" },
                    roots.into_iter().map(|p| p.display().to_string()).collect(),
                    None,
                ),
                Err(e) => (false, "error", Vec::<String>::new(), Some(e)),
            };

            let ok = mcp_root_ok;
            if as_json {
                let payload = serde_json::json!({
                    "ok": ok,
                    "cli": {
                        "version": VERSION,
                        "os": std::env::consts::OS,
                        "arch": std::env::consts::ARCH,
                        "exe": exe_path.as_ref().map(|p| p.display().to_string()),
                    },
                    "wasm": {
                        "present": wasm_path.is_some(),
                        "path": wasm_path.as_ref().map(|p| p.display().to_string()),
                        "size_bytes": wasm_size,
                    },
                    "node": {
                        "present": node_ver.is_some(),
                        "version": node_ver,
                    },
                    "npm": {
                        "present": npm_ver.is_some(),
                        "version": npm_ver,
                    },
                    "mcp_root": {
                        "status": mcp_root_status,
                        "roots": mcp_roots,
                        "error": mcp_root_err,
                    }
                });
                write_stdout_line(&payload.to_string());
            } else {
                write_stdout_line(&format!(
                    "alchemesh doctor ({VERSION} {}-{})",
                    std::env::consts::OS,
                    std::env::consts::ARCH
                ));
                if let (Some(p), Some(sz)) = (&wasm_path, wasm_size) {
                    write_stdout_line(&format!(
                        "  wasm:     present ({} bytes at {})",
                        sz,
                        p.display()
                    ));
                } else {
                    write_stdout_line("  wasm:     not found (optional)");
                }
                write_stdout_line(&format!(
                    "  node:     {}",
                    node_ver.as_deref().unwrap_or("not found (optional)")
                ));
                write_stdout_line(&format!(
                    "  npm:      {}",
                    npm_ver.as_deref().unwrap_or("not found (optional)")
                ));
                if let Some(ref err) = mcp_root_err {
                    write_stdout_line(&format!("  mcp_root: ERROR ({err})"));
                } else if mcp_roots.is_empty() {
                    write_stdout_line("  mcp_root: ALCHEMESH_MCP_ROOT unset (alchemesh-mcp keeps to its start folder, the other servers are unrestricted)");
                } else {
                    write_stdout_line(&format!("  mcp_root: ok ({})", mcp_roots.join(", ")));
                }
                write_stdout_line(if ok { "OK" } else { "ERR: doctor check failed" });
            }
            if !ok {
                process::exit(1);
            }
            return;
        }
        "spec" => {
            let mut dialect = Dialect::Pipe;
            let mut gbnf = false;
            let mut topic: Option<String> = None;
            let mut i = 1;
            while i < args.len() {
                match args[i].as_str() {
                    "--dialect" | "-d" => {
                        if option_value(&args, i).is_none() {
                            eprintln!("ERR: --dialect requires value (pipe|compact)");
                            process::exit(2);
                        }
                        dialect = Dialect::parse_name(&args[i + 1]).unwrap_or_else(|e| {
                            eprintln!("ERR: {e}");
                            process::exit(2);
                        });
                        i += 2;
                    }
                    "--topic" | "-t" => {
                        if option_value(&args, i).is_none() {
                            eprintln!(
                                "ERR: --topic requires value (deform|curves|uv|remesh|scene|stdlib|limits)"
                            );
                            process::exit(2);
                        }
                        topic = Some(args[i + 1].clone());
                        i += 2;
                    }
                    "--gbnf" => {
                        gbnf = true;
                        i += 1;
                    }
                    arg if arg.starts_with('-') => {
                        eprintln!(
                            "ERR: unknown flag '{arg}' for `alchemesh spec`. Run `alchemesh --help`."
                        );
                        process::exit(2);
                    }
                    arg if topic.is_none() => {
                        topic = Some(arg.to_string());
                        i += 1;
                    }
                    arg => {
                        eprintln!("ERR: unexpected argument '{arg}' for `alchemesh spec`. Run `alchemesh --help`.");
                        process::exit(2);
                    }
                }
            }
            if let Some(t) = topic {
                match spec_topic(&t) {
                    Ok(s) => {
                        write_stdout_line(&with_limits(s));
                    }
                    Err(e) => {
                        eprintln!("ERR: {e}");
                        process::exit(2);
                    }
                }
            } else if gbnf {
                write_stdout_line(SPEC_PIPE_GBNF);
            } else {
                write_stdout_line(&match dialect {
                    Dialect::Pipe => with_limits(SPEC_PIPE),
                    Dialect::Compact => SPEC_COMPACT.into(),
                });
            }
            return;
        }
        "convert" => {
            convert_cmd::run(&args);
            return;
        }
        "ledger" => {
            let mut as_json = false;
            let mut opts = ledger::LedgerOptions::default();
            let mut in_file: Option<String> = None;
            let mut i = 1;
            while i < args.len() {
                match args[i].as_str() {
                    "--json" => {
                        as_json = true;
                        i += 1;
                    }
                    "--schema-tokens" => {
                        let Some(val) = option_value(&args, i) else {
                            eprintln!("ERR: --schema-tokens requires a non-negative integer");
                            process::exit(2);
                        };
                        opts.schema_tokens = val.parse::<usize>().unwrap_or_else(|_| {
                            eprintln!("ERR: invalid --schema-tokens '{val}' (expected integer >= 0)");
                            process::exit(2);
                        });
                        i += 2;
                    }
                    "--skill-file" => {
                        let Some(val) = option_value(&args, i) else {
                            eprintln!("ERR: --skill-file requires a file path");
                            process::exit(2);
                        };
                        opts.skill_files.push(PathBuf::from(val));
                        i += 2;
                    }
                    "--transcript" => {
                        let Some(val) = option_value(&args, i) else {
                            eprintln!("ERR: --transcript requires a host agent JSONL transcript path");
                            process::exit(2);
                        };
                        opts.transcript_files.push(PathBuf::from(val));
                        i += 2;
                    }
                    "--vision-tokens-per-image" => {
                        let Some(val) = option_value(&args, i) else {
                            eprintln!("ERR: --vision-tokens-per-image requires a non-negative integer");
                            process::exit(2);
                        };
                        let n = val.parse::<usize>().unwrap_or_else(|_| {
                            eprintln!("ERR: invalid --vision-tokens-per-image '{val}' (expected integer >= 0)");
                            process::exit(2);
                        });
                        opts.vision_tokens_override = Some(n);
                        i += 2;
                    }
                    arg if arg.starts_with('-') && arg != "-" => {
                        eprintln!("ERR: unknown flag '{arg}' for `alchemesh ledger`. Run `alchemesh help ledger`.");
                        process::exit(2);
                    }
                    arg => {
                        set_input_file(&mut in_file, arg);
                        i += 1;
                    }
                }
            }
            let raw = match in_file.as_deref() {
                None | Some("-") => {
                    let mut buf = String::new();
                    if let Err(e) = io::stdin().read_to_string(&mut buf) {
                        eprintln!("ERR: stdin read failed: {e}");
                        process::exit(1);
                    }
                    buf
                }
                Some(path) => match std::fs::read_to_string(path) {
                    Ok(s) => s,
                    Err(e) => {
                        say_error(as_json, &read_error(path, &e));
                        process::exit(1);
                    }
                },
            };
            match ledger::analyze_jsonl(&raw, &opts) {
                Ok(report) => {
                    if as_json {
                        write_stdout_line(&report.to_json_value().to_string());
                    } else {
                        write_stdout_line(&report.format_text());
                    }
                }
                Err(e) => {
                    say_error(as_json, &e);
                    process::exit(1);
                }
            }
            return;
        }
        "inspect" => {
            let mut unit = Unit::default();
            let mut as_json = false;
            let mut yup: Option<bool> = None;
            let mut mesh_file: Option<String> = None;
            let mut i = 1;
            while i < args.len() {
                match args[i].as_str() {
                    "--unit" | "-u" => {
                        if option_value(&args, i).is_none() {
                            eprintln!("ERR: --unit requires value (m|cm|mm|um|in|ft)");
                            process::exit(2);
                        }
                        unit = Unit::parse(&args[i + 1]).unwrap_or_else(|e| {
                            eprintln!("ERR: {e}");
                            process::exit(2);
                        });
                        i += 2;
                    }
                    "--json" => {
                        as_json = true;
                        i += 1;
                    }
                    "--yup" => {
                        yup = Some(true);
                        i += 1;
                    }
                    "--no-yup" => {
                        yup = Some(false);
                        i += 1;
                    }
                    arg if arg.starts_with('-') => {
                        eprintln!(
                            "ERR: unknown flag '{arg}' for `alchemesh inspect`. Run `alchemesh --help`."
                        );
                        process::exit(2);
                    }
                    arg if mesh_file.is_none() => {
                        mesh_file = Some(arg.to_string());
                        i += 1;
                    }
                    arg => {
                        eprintln!("ERR: unexpected extra argument '{arg}' for `alchemesh inspect`");
                        process::exit(2);
                    }
                }
            }
            let Some(path_str) = mesh_file else {
                eprintln!(
                    "ERR: `alchemesh inspect` requires a mesh or 2D file (.{})",
                    Format::IMPORT_EXTENSIONS.join(", .")
                );
                process::exit(2);
            };
            let path = PathBuf::from(&path_str);
            let t0 = std::time::Instant::now();
            let mut scene = Scene::new();
            scene.unit = unit;
            // Files with several parts are welded per part, so touching parts keep separate vertices
            // and each part is reported individually.
            let mut left_out = alchemesh_core::import::GlbImportWarnings::default();
            let loaded = scene.load_asset_parts_with_warnings(&path_str, yup, &mut left_out).map(|parts| {
                let named = parts.len() > 1;
                let mut mesh = alchemesh_core::PolyMesh::new();
                let mut invs = Vec::new();
                for (name, part) in parts {
                    if named {
                        invs.push((name, MeshInvariants::compute(&part)));
                    }
                    if mesh.verts.is_empty() {
                        mesh = part;
                    } else {
                        mesh.append_mesh(&part);
                    }
                }
                (mesh, invs)
            });
            match loaded {
                Ok((mesh, part_invs)) => {
                    let inv = MeshInvariants::compute(&mesh);
                    let feats = alchemesh_core::features::extract_features(&mesh);
                    let ms = t0.elapsed().as_secs_f64() * 1000.0;
                    let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("mesh");
                    // One line per node; the tags line is left out, it only repeats `imported`.
                    let part_lines: String = part_invs
                        .iter()
                        .filter_map(|(n, i)| {
                            Some(format!("\n  {}", i.summary_line(n).lines().next()?))
                        })
                        .collect();
                    let text = format!(
                        "OK [{ms:.2}ms]\n{}{part_lines}\n{}",
                        inv.summary_line(name),
                        feats.summary(name, unit)
                    );
                    if as_json {
                        let mut report = serde_json::json!({
                            "ok": true,
                            "elapsed_ms": ms,
                            "part": name,
                            "unit": unit.symbol(),
                            "invariants": inv,
                            "features": feats,
                            "text": text,
                        });
                        if !part_invs.is_empty() {
                            report["parts"] = part_invs
                                .iter()
                                .map(|(n, i)| serde_json::json!({ "name": n, "invariants": i }))
                                .collect();
                        }
                        if let Some(warning) = left_out.message() {
                            report["warnings"] = serde_json::json!([warning]);
                        }
                        write_stdout_line(&report.to_string());
                    } else {
                        write_stdout_line(&text);
                        if let Some(warning) = left_out.message() {
                            eprintln!("WARN: {warning}");
                        }
                    }
                }
                Err(e) => {
                    // The importer returns text, so check the input path only on failure.
                    let hint = missing_file_hint(matches!(path.try_exists(), Ok(false)));
                    say_error(as_json, &format!("{e}{hint}"));
                    process::exit(1);
                }
            }
            return;
        }
        "eval" | "lint" | "render" | "draw" => {}
        other => unknown_command(other),
    }

    let is_lint_cmd = args[0] == "lint";
    let is_render_cmd = args[0] == "render";
    let is_draw_cmd = args[0] == "draw";
    let mut dialect = Dialect::Pipe;
    let mut unit: Option<Unit> = None;
    let mut chord_tol: Option<f64> = None;
    let mut export_settings = alchemesh_core::ExportSettings::default();
    let mut strict = true;
    let mut allow_fs_import = true;
    let mut fs_import_root: Option<PathBuf> = None;
    let mut critique = is_lint_cmd;
    let mut lint_profile = LintProfile::General;
    let mut include_raw_box = false;
    let mut contact_tolerance: Option<f64> = None;
    let mut report_disjoint = false;
    let mut as_json = false;
    let mut export_scene = false;
    let mut laid_flat = false;
    let mut wants_link = false;
    let mut pivot_line = None;
    let mut out_paths: Vec<PathBuf> = Vec::new();
    let mut render_paths: Vec<PathBuf> = Vec::new();
    let mut draw_paths: Vec<PathBuf> = Vec::new();
    let mut blueprint_opts = alchemesh_core::BlueprintOptions::default();
    let mut render_size: usize = 512;
    let mut render_view: String = "quad".into();
    let mut render_mode = alchemesh_core::RenderMode::Shaded;
    let mut render_aa = false;
    let mut camera_path = None;
    let mut turntable_frames: Option<usize> = None;
    let mut preset_option = false;
    let mut in_file: Option<String> = None;
    let mut options_ended = false;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--" if !options_ended => {
                options_ended = true;
                i += 1;
            }
            arg if options_ended => {
                set_input_file(&mut in_file, arg);
                i += 1;
            }
            "--dialect" | "-d" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --dialect requires value (pipe|compact)");
                    process::exit(2);
                }
                dialect = Dialect::parse_name(&args[i + 1]).unwrap_or_else(|e| {
                    eprintln!("ERR: {e}");
                    process::exit(2);
                });
                i += 2;
            }
            "--unit" | "-u" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --unit requires value (m|cm|mm|um|in|ft)");
                    process::exit(2);
                }
                unit = Some(Unit::parse(&args[i + 1]).unwrap_or_else(|e| {
                    eprintln!("ERR: {e}");
                    process::exit(2);
                }));
                i += 2;
            }
            "--chord-tol" => {
                let Some(val) = option_value(&args, i) else {
                    eprintln!("ERR: --chord-tol requires a positive finite number");
                    process::exit(2);
                };
                let tol = val.parse::<f64>().unwrap_or(f64::NAN);
                if !tol.is_finite() || tol <= 0.0 {
                    eprintln!("ERR: --chord-tol must be positive and finite (got '{val}')");
                    process::exit(2);
                }
                chord_tol = Some(tol);
                i += 2;
            }
            "--out" | "-o" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --out requires path");
                    process::exit(2);
                }
                if is_render_cmd {
                    render_paths.push(PathBuf::from(&args[i + 1]));
                } else if is_draw_cmd {
                    draw_paths.push(PathBuf::from(&args[i + 1]));
                } else {
                    for part in args[i + 1].split(',') {
                        let p = part.trim();
                        if p.is_empty() {
                            eprintln!("ERR: --out list contains an empty path ('{}')", args[i + 1]);
                            process::exit(2);
                        }
                        out_paths.push(PathBuf::from(p));
                    }
                }
                i += 2;
            }
            "--render" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --render requires PNG path");
                    process::exit(2);
                }
                render_paths.push(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--draw" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --draw requires a .svg, .pdf, or .dxf path");
                    process::exit(2);
                }
                draw_paths.push(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--callouts" => {
                blueprint_opts.feature_callouts = true;
                i += 1;
            }
            "--fit" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --fit requires a fit designation (e.g. H7 or 20=H7)");
                    process::exit(2);
                }
                let spec = alchemesh_core::FitCalloutSpec::parse(&args[i + 1]).unwrap_or_else(|e| {
                    eprintln!("ERR: {e}");
                    process::exit(2);
                });
                blueprint_opts.feature_callouts = true;
                blueprint_opts.fit_callouts.push(spec);
                i += 2;
            }
            "--camera" if is_render_cmd => {
                camera_path = Some(PathBuf::from(option_value(&args, i).unwrap_or_else(|| {
                    eprintln!("ERR: --camera requires a JSON file");
                    process::exit(2)
                })));
                i += 2;
            }
            "--turntable" if is_render_cmd => {
                let raw = option_value(&args, i).unwrap_or_else(|| {
                    eprintln!("ERR: --turntable requires a positive frame count (e.g. --turntable 36)");
                    process::exit(2)
                });
                match raw.parse::<usize>() {
                    Ok(n) if (1..=3600).contains(&n) => turntable_frames = Some(n),
                    _ => {
                        eprintln!("ERR: --turntable must be an integer in 1..=3600 (got '{raw}')");
                        process::exit(2);
                    }
                }
                i += 2;
            }
            "--size" => {
                preset_option = true;
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --size requires pixel integer");
                    process::exit(2);
                }
                render_size = args[i + 1].parse::<u32>().unwrap_or_else(|_| {
                    eprintln!(
                        "ERR: invalid --size '{}': expected positive integer up to 4294967295",
                        args[i + 1]
                    );
                    process::exit(2);
                }) as usize;
                if render_size == 0 {
                    eprintln!("ERR: invalid --size '0': expected positive integer");
                    process::exit(2);
                }
                if !(128..=2048).contains(&render_size) {
                    eprintln!(
                        "WARN: --size {render_size} clamped to {} (supported range 128..=2048)",
                        render_size.clamp(128, 2048)
                    );
                }
                i += 2;
            }
            "--view" => {
                preset_option = true;
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --view requires value (quad|front|back|right|left|top|iso)");
                    process::exit(2);
                }
                render_view = args[i + 1].clone();
                i += 2;
            }
            "--mode" => {
                preset_option = true;
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --mode requires value (shaded|section|wire|scale)");
                    process::exit(2);
                }
                render_mode = alchemesh_core::RenderMode::parse(&args[i + 1]).unwrap_or_else(|e| {
                    eprintln!("ERR: {e}");
                    process::exit(2);
                });
                i += 2;
            }
            "--aa" => {
                preset_option = true;
                render_aa = true;
                i += 1;
            }
            "--strict" => {
                strict = true;
                i += 1;
            }
            "--no-strict" => {
                strict = false;
                i += 1;
            }
            "--no-fs" => {
                allow_fs_import = false;
                i += 1;
            }
            "--allow-import-dir" | "--fs-root" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: {} requires a directory path", args[i]);
                    process::exit(2);
                }
                fs_import_root = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--max-faces" => {
                let Some(raw) = option_value(&args, i) else {
                    eprintln!("ERR: --max-faces requires a positive integer");
                    process::exit(2);
                };
                match raw.parse::<usize>() {
                    Ok(n) if n > 0 => alchemesh_core::import::set_import_limits(None, Some(n)),
                    _ => {
                        eprintln!("ERR: --max-faces must be a positive integer (got '{raw}')");
                        process::exit(2);
                    }
                }
                i += 2;
            }
            "--max-import-bytes" => {
                let Some(raw) = option_value(&args, i) else {
                    eprintln!("ERR: --max-import-bytes requires a positive integer");
                    process::exit(2);
                };
                match raw.parse::<usize>() {
                    Ok(n) if n > 0 => alchemesh_core::import::set_import_limits(Some(n), None),
                    _ => {
                        eprintln!("ERR: --max-import-bytes must be a positive integer (got '{raw}')");
                        process::exit(2);
                    }
                }
                i += 2;
            }
            "--critique" => {
                critique = true;
                i += 1;
            }
            "--profile" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --profile requires value (general|mechanical|print)");
                    process::exit(2);
                }
                lint_profile = LintProfile::parse(&args[i + 1]).unwrap_or_else(|e| {
                    eprintln!("ERR: {e}");
                    process::exit(2);
                });
                critique = true;
                i += 2;
            }
            "--raw-box" => {
                include_raw_box = true;
                i += 1;
            }
            "--contact-tolerance" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --contact-tolerance requires a length in model units");
                    process::exit(2);
                }
                match args[i + 1].parse::<f64>() {
                    Ok(t) if t.is_finite() && t > 0.0 => contact_tolerance = Some(t),
                    _ => {
                        eprintln!(
                            "ERR: --contact-tolerance must be a positive finite length (got '{}')",
                            args[i + 1]
                        );
                        process::exit(2);
                    }
                }
                i += 2;
            }
            "--report-disjoint" => {
                report_disjoint = true;
                i += 1;
            }
            "--json" => {
                as_json = true;
                i += 1;
            }
            "--scene" => {
                export_scene = true;
                i += 1;
            }
            "--laid-flat" => {
                laid_flat = true;
                export_scene = true;
                i += 1;
            }
            "--editor-link" => {
                wants_link = true;
                i += 1;
            }
            "--pivot" => {
                if option_value(&args, i).is_none() {
                    eprintln!("ERR: --pivot requires value (origin|center|base)");
                    process::exit(2);
                }
                export_settings.pivot =
                    alchemesh_core::Pivot::parse(&args[i + 1]).unwrap_or_else(|e| {
                        eprintln!("ERR: {e}");
                        process::exit(2);
                    });
                pivot_line = Some(format!("pivot(\"{}\")", args[i + 1]));
                i += 2;
            }
            "--smooth" => {
                let deg = args
                    .get(i + 1)
                    .and_then(|v| v.parse::<f64>().ok())
                    .filter(|d| d.is_finite() && *d >= 0.0);
                let Some(deg) = deg else {
                    eprintln!("ERR: --smooth requires an angle in degrees (e.g. 35; 0 = flat)");
                    process::exit(2);
                };
                export_settings.smooth_deg = Some(deg.min(180.0));
                i += 2;
            }
            arg if arg.starts_with('-') && arg != "-" => {
                eprintln!("ERR: unknown flag '{arg}'. Run `alchemesh --help`.");
                process::exit(2);
            }
            arg => {
                set_input_file(&mut in_file, arg);
                i += 1;
            }
        }
    }

    if is_render_cmd && render_paths.is_empty() && turntable_frames.is_none() {
        eprintln!("ERR: `alchemesh render` requires `--out preview.png` or `--turntable N`");
        process::exit(2);
    }
    if preset_option && camera_path.is_some() {
        eprintln!("ERR: --camera supplies both view and image dimensions");
        process::exit(2)
    }
    if is_draw_cmd && draw_paths.is_empty() {
        eprintln!("ERR: `alchemesh draw` requires `--out blueprint.svg`");
        process::exit(2);
    }
    if turntable_frames.is_none() {
        for png in &render_paths {
            require_extension(if is_render_cmd { "--out" } else { "--render" }, png, "png");
        }
    }
    for draw_path in &draw_paths {
        let ext = draw_path
            .extension()
            .and_then(|s| s.to_str())
            .map(str::to_ascii_lowercase)
            .unwrap_or_default();
        if !matches!(ext.as_str(), "svg" | "pdf" | "dxf") {
            let flag = if is_draw_cmd { "--out" } else { "--draw" };
            eprintln!(
                "ERR: {flag} expects a .svg, .pdf, or .dxf path (got '{}')",
                draw_path.display()
            );
            process::exit(2);
        }
    }

    let fail_io = |msg: String| -> ! {
        say_error(as_json, &msg);
        process::exit(1);
    };

    let src = match in_file.as_deref() {
        None | Some("-") => {
            let mut buf = String::new();
            if let Err(e) = io::stdin().read_to_string(&mut buf) {
                fail_io(format!("stdin read failed: {e}"));
            }
            buf
        }
        Some(path) => match std::fs::read_to_string(path) {
            Ok(s) => s,
            Err(e) => fail_io(read_error(path, &e)),
        },
    };

    let mut scene = Scene::new();
    scene.strict_manifold = strict;
    scene.allow_fs_import = allow_fs_import;
    scene.fs_import_root = fs_import_root;
    if let Some(path) = in_file.as_deref().filter(|p| *p != "-") {
        if let Some(dir) = Path::new(path).parent().filter(|p| !p.as_os_str().is_empty()) {
            scene.set_script_dir(Some(dir.to_path_buf()));
        }
    }
    // Script statements `pivot(...)` / `smooth(...)` override these command-line defaults.
    scene.export_settings = export_settings;
    if let Some(u) = unit {
        scene.unit = u;
    }
    if let Some(tol) = chord_tol {
        scene.set_chord_tol(Some(tol));
    }

    match eval_script_typed(&mut scene, dialect, &src) {
        Ok(mut obs) => {
            let wrote_any =
                !out_paths.is_empty() || !render_paths.is_empty() || !draw_paths.is_empty();
            if !export_scene && wrote_any {
                if let Some(Omitted { exported, count, names }) = omitted_parts(&scene) {
                    let total = 1 + count;
                    let note = format!(
                        "scene has {total} objects, but exported/rendered only the last part ('{exported}') because --scene was not set (omitted: {names}). Pass --scene to export/render all {total} objects together."
                    );
                    eprintln!("NOTE: {note}");
                    // A caller that reads only the JSON on stdout must see it too.
                    if as_json {
                        obs.warnings.push(note);
                    }
                }
            }
            if export_scene && wrote_any {
                let helpers = scene.consumed_helper_names();
                if !helpers.is_empty() {
                    eprintln!(
                        "NOTE: --scene includes {} consumed helper part(s) [{}]; prefix helpers with '_' or call del() to omit them from multi-part exports.",
                        helpers.len(),
                        helpers.join(", ")
                    );
                }
            }
            // The files and the pictures are of this scene. The answer and the link are about the script.
            let mut laid = laid_flat.then(|| scene.laid_flat());
            let too_large = laid.as_ref().and_then(|laid| alchemesh_app::larger_than_bed(laid, &[]).ok().flatten());
            let shown = laid.as_mut().unwrap_or(&mut scene);
            let what = if export_scene { Selection::Scene } else { Selection::Part(None) };
            for note in [too_large, faceted_in_files(shown, what, &out_paths), alchemesh_app::material_note(shown, what, &out_paths)].into_iter().flatten() {
                eprintln!("NOTE: {note}");
                if as_json {
                    obs.warnings.push(note);
                }
            }
            let fail_output = |msg: String| -> ! {
                if as_json {
                    let mut payload = serde_json::json!({ "ok": false, "error": msg });
                    if !obs.warnings.is_empty() {
                        if let Some(obj) = payload.as_object_mut() {
                            obj.insert("warnings".into(), serde_json::json!(obs.warnings));
                        }
                    }
                    write_stdout_line(&payload.to_string());
                } else {
                    for warning in &obs.warnings {
                        eprintln!("WARN: {warning}");
                    }
                    eprintln!("ERR: {msg}");
                }
                process::exit(1);
            };
            // Reject an unsupported later format before replacing any earlier output.
            if out_paths.len() > 1 {
                if let Some((out, err)) = unsupported_path(&out_paths, what) {
                    fail_output(format!("{}: {err}", out.display()));
                }
            }
            if let Some(frames) = turntable_frames {
                let target_dir = out_paths
                    .first()
                    .or(render_paths.first())
                    .cloned()
                    .unwrap_or_else(|| PathBuf::from("frames"));
                if let Err(e) =
                    camera::render_turntable(shown, what, frames, render_size, &target_dir)
                {
                    fail_output(format!("turntable render failed: {e}"));
                }
                out_paths.clear();
                render_paths.clear();
            }
            let options = PreviewOptions { mode: render_mode, aa: render_aa, ..Default::default() };
            let preview = Preview { size: render_size, view: &render_view, options };
            for out in out_paths.iter().chain(render_paths.iter()) {
                let is_png = has_extension(out, "png");
                let res = match &camera_path {
                    Some(camera) if is_png => camera::render(shown, what, camera, out).map_err(|e| e.to_string()),
                    _ => export_file(shown, out, what, &preview).map(|_| ()).map_err(|e| e.to_string()),
                };
                if let Err(e) = res {
                    let step = match what {
                        _ if is_png => "render",
                        Selection::Scene => "scene export",
                        Selection::Part(_) => "export",
                    };
                    fail_output(format!("{step} failed: {e}"));
                }
            }
            let posed = shown.posed();
            for draw_path in &draw_paths {
                let ext = draw_path
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(str::to_ascii_lowercase)
                    .unwrap_or_default();
                let res = match ext.as_str() {
                    "pdf" => {
                        if export_scene {
                            posed.export_blueprint_pdf_scene_with_options(draw_path, &blueprint_opts)
                        } else {
                            posed.export_blueprint_pdf_with_options(draw_path, None, &blueprint_opts)
                        }
                    }
                    "dxf" => {
                        if export_scene {
                            posed.export_scene_path(draw_path).map(|_| ())
                        } else {
                            posed.export(draw_path, None).map(|_| ())
                        }
                    }
                    _ => {
                        if export_scene {
                            posed.export_blueprint_svg_scene_with_options(draw_path, &blueprint_opts)
                        } else {
                            posed.export_blueprint_svg_with_options(draw_path, None, &blueprint_opts)
                        }
                    }
                };
                if let Err(e) = res {
                    fail_output(format!("draw failed: {e}"));
                }
            }
            let in_editor = wants_link.then(|| {
                // The options of this command are lines of the script there.
                let lines = [
                    unit.map(|unit| format!("units(\"{}\")", unit.symbol())),
                    chord_tol.map(|tol| format!("chord_tol({tol})")),
                    pivot_line,
                    export_settings.smooth_deg.map(|deg| if deg > 0.0 { format!("smooth({deg})") } else { "flat()".into() }),
                    Some(src),
                ];
                match dialect {
                    Dialect::Pipe => editor_link::link_of(&scene, &lines.into_iter().flatten().collect::<Vec<_>>().join("\n")),
                    Dialect::Compact => Err("the editor reads only the pipe dialect".into()),
                }
            });
            let with_editor = |mut value: serde_json::Value| {
                if let (Some(link), Some(object)) = (&in_editor, value.as_object_mut()) {
                    let editor = match link {
                        Ok((link, files)) => serde_json::json!({ "link": link, "files": files }),
                        Err(why) => serde_json::json!({ "why": why }),
                    };
                    object.insert("editor".into(), editor);
                }
                value
            };
            let lint_report = if critique {
                let mut opts = LintOptions::for_profile(lint_profile);
                opts.include_raw_box = include_raw_box;
                opts.contact_tolerance = contact_tolerance;
                opts.report_disjoint = report_disjoint;
                let mut report = scene.lint(opts);
                if !as_json {
                    scene.summarize_lint(&mut report);
                }
                Some(report)
            } else {
                None
            };
            if is_lint_cmd {
                let rep = lint_report.expect("is_lint_cmd forces critique = true");
                if as_json {
                    let mut value =
                        serde_json::to_value(&rep).expect("LintReport serialization is infallible");
                    if let Some(obj) = value.as_object_mut() {
                        obj.insert("warnings".into(), serde_json::json!(obs.warnings));
                        obj.insert(
                            "boolean_approximate".into(),
                            serde_json::json!(obs.boolean_approximate),
                        );
                    }
                    write_stdout_line(&with_editor(value).to_string());
                } else {
                    write_stdout_line(&rep.full_text());
                    for warning in &obs.warnings {
                        eprintln!("WARN: {warning}");
                    }
                }
            } else if as_json {
                if let Some(rep) = lint_report {
                    let mut val = serde_json::to_value(&obs)
                        .expect("Observation serialization is infallible");
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert(
                            "lint".into(),
                            serde_json::to_value(&rep)
                                .expect("LintReport serialization is infallible"),
                        );
                    }
                    write_stdout_line(&with_editor(val).to_string());
                } else if in_editor.is_some() {
                    let value = serde_json::to_value(&obs).expect("Observation serialization is infallible");
                    write_stdout_line(&with_editor(value).to_string());
                } else {
                    write_stdout_line(
                        &serde_json::to_string(&obs)
                            .expect("Observation serialization is infallible"),
                    );
                }
            } else if write_stdout_line(&obs.text) {
                if let Some(rep) = lint_report {
                    if let Some(crit) = rep.critique_text() {
                        write_stdout_line(&crit);
                    }
                }
            }
            if !as_json {
                match &in_editor {
                    Some(Ok((link, files))) => {
                        write_stdout_line(&format!("editor: {link}"));
                        if !files.is_empty() {
                            write_stdout_line(&format!("drop in the editor: {}", files.join(", ")));
                        }
                    }
                    Some(Err(why)) => eprintln!("NOTE: no editor link for this scene: {why}"),
                    None => {}
                }
            }
            if strict && !obs.ok {
                process::exit(3);
            }
        }
        Err(e) => {
            let msg = e.to_string();
            say_error(as_json, &msg);
            if strict && e.is_invariant_violation() {
                process::exit(3);
            }
            process::exit(1);
        }
    }
}

/// Exit with a usage error unless `path` ends in `.{ext}` (any case): the render path always
/// gets PNG bytes and the draw path takes SVG, PDF or DXF.
fn require_extension(flag: &str, path: &Path, ext: &str) {
    if !has_extension(path, ext) {
        eprintln!(
            "ERR: {flag} expects a .{ext} path (got '{}')",
            path.display()
        );
        process::exit(2);
    }
}
