//! CLI and opt-in stdio MCP server for `alchemesh-fem`.

use alchemesh_core::fs_roots::{parse_roots_from, root_env};
use alchemesh_core::import::import_mesh_inside;
use alchemesh_core::{written, Format, PolyMesh, Unit};
use alchemesh_fem::{list_materials, solve_static_fem, BoundaryPlane, FemOptions};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};

/// The check ran and the part does not pass. `alchemesh-print` and `alchemesh-verify` use the same code.
const CHECK_FAILED: i32 = 3;

const HELP: &str = "alchemesh-fem: materials | check <mesh> <mat> <fixed> <load> <fx> <fy> <fz> | mcp";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("help");
    match cmd {
        "materials" | "mcp" if args.len() > 1 => {
            eprintln!("unexpected argument '{}'\n{HELP}", args[1]);
            std::process::exit(2);
        }
        "materials" => {
            println!(
                "{}",
                serde_json::to_string_pretty(list_materials()).unwrap_or_default()
            );
        }
        "check" => {
            if args.len() != 8 {
                eprintln!(
                    "usage: alchemesh-fem check <mesh> <material> <fixed_plane> <load_plane> <fx> <fy> <fz>\n\
                     mesh: {}",
                    input_help()
                );
                std::process::exit(2);
            }
            let force = |name: &str, text: &str| {
                written::number(name, text, "in newtons, such as -100").unwrap_or_else(|e| {
                    eprintln!("{e}");
                    std::process::exit(2);
                })
            };
            let force_n = [force("fx", &args[5]), force("fy", &args[6]), force("fz", &args[7])];
            let path = &args[1];
            let (mesh, scale_to_mm) = read_mesh(path, &[]).unwrap_or_else(|e| {
                eprintln!("failed to import {path}: {e}");
                std::process::exit(1);
            });
            let fixed = BoundaryPlane::parse(&args[3]).unwrap_or_else(|e| {
                eprintln!("{e}");
                std::process::exit(2);
            });
            let load_face = BoundaryPlane::parse(&args[4]).unwrap_or_else(|e| {
                eprintln!("{e}");
                std::process::exit(2);
            });
            let opts = FemOptions {
                material: args[2].clone(),
                fixed,
                load_face,
                force_n,
                max_grid_cells: 20,
                min_grid_cells: 2,
                scale_to_mm,
                target_safety_factor: 2.0,
            };
            match solve_static_fem(&mesh, &opts) {
                Ok(rep) => {
                    println!("{}", serde_json::to_string_pretty(&rep).unwrap_or_default());
                    if !rep.pass {
                        std::process::exit(CHECK_FAILED);
                    }
                }
                Err(e) => {
                    eprintln!("FEM error: {e}");
                    std::process::exit(1);
                }
            }
        }
        "mcp" => {
            // A limit that cannot be read stops the server: starting without it would open every folder.
            let roots = root_env()
                .and_then(|env| parse_roots_from::<[&str; 0], _>([], env))
                .unwrap_or_else(|e| {
                    eprintln!("{e}");
                    std::process::exit(2);
                });
            if let Err(e) = run_mcp_stdio(&roots) {
                eprintln!("mcp error: {e}");
                std::process::exit(1);
            }
        }
        "help" | "--help" | "-h" => println!("{HELP}"),
        other => {
            eprintln!("unknown command '{other}'\n{HELP}");
            std::process::exit(2);
        }
    }
}

/// The options that an MCP call wrote. Each value is used or refused.
fn read_options(arguments: &Value) -> Result<FemOptions, String> {
    let force = arguments.get("force_n").unwrap_or(&Value::Null);
    let is_force = force.as_array().is_some_and(|axes| axes.len() == 3 && axes.iter().all(Value::is_number));
    if !is_force {
        return Err(format!("force_n must be three numbers in newtons, such as [0, 0, -100], got {force}"));
    }
    written::json_number(arguments, "scale_to_mm", "of millimetres, such as 25.4 for a file in inches")?;
    written::json_number(arguments, "target_safety_factor", "such as 2")?;
    for name in ["max_grid_cells", "min_grid_cells"] {
        let value = arguments.get(name).unwrap_or(&Value::Null);
        if !value.is_null() && !value.is_u64() {
            return Err(format!("{name} must be a whole number of cells, got {value}"));
        }
    }
    let mut options = arguments.clone();
    if let Some(fields) = options.as_object_mut() {
        fields.remove("path");
        fields.retain(|_, value| !value.is_null());
    }
    serde_json::from_value(options).map_err(|e| e.to_string())
}

/// Read a mesh file inside `roots`, with the factor from its coordinates to millimetres.
fn read_mesh(path: &str, roots: &[PathBuf]) -> Result<(PolyMesh, f64), String> {
    let (mesh, unit) = import_mesh_inside(roots, Path::new(path), None)?;
    let unit = unit.unwrap_or(Unit::Millimeter);
    Ok((mesh, unit.meters_per_unit() * 1000.0))
}

/// What the usage text and the MCP tool say about input files.
fn input_help() -> String {
    format!(
        ".{}. A file that declares its unit is checked at its real size, and any other is read in millimetres",
        Format::LOAD_EXTENSIONS.join(", .")
    )
}

fn run_mcp_stdio(roots: &[PathBuf]) -> io::Result<()> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = stdout.lock();
    for line in stdin.lock().lines() {
        let line = line?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(req) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let Some(id) = req.get("id").cloned() else {
            continue;
        };
        let method = req.get("method").and_then(Value::as_str).unwrap_or("");
        let resp = match method {
            "initialize" => json!({
                "jsonrpc": "2.0", "id": id,
                "result": { "protocolVersion": "2024-11-05", "capabilities": { "tools": {} }, "serverInfo": { "name": "alchemesh-fem", "version": env!("CARGO_PKG_VERSION") } }
            }),
            "tools/list" => json!({
                "jsonrpc": "2.0", "id": id,
                "result": { "tools": [
                    { "name": "fem_materials", "description": "List built-in isotropic materials (Young's modulus, Poisson's ratio, yield strength, density).", "inputSchema": { "type": "object", "properties": {} } },
                    { "name": "fem_check", "description": format!("Run a static linear-elastic 3D FEM stress/deflection check on a mesh file ({}). scale_to_mm replaces the unit of the file.", input_help()), "inputSchema": { "type": "object", "properties": { "path": {"type":"string"}, "material": {"type":"string"}, "fixed": {"type":"string"}, "load_face": {"type":"string"}, "force_n": {"type":"array","items":{"type":"number"}}, "max_grid_cells": {"type":"integer"}, "min_grid_cells": {"type":"integer"}, "scale_to_mm": {"type":"number"}, "target_safety_factor": {"type":"number"} }, "required": ["path", "material", "fixed", "load_face", "force_n"] } }
                ]}
            }),
            "tools/call" => {
                let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
                let name = params.get("name").and_then(Value::as_str).unwrap_or("");
                let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
                let res: Result<Value, String> = match name {
                    "fem_materials" => serde_json::to_value(list_materials()).map_err(|e| e.to_string()),
                    "fem_check" => (|| -> Result<Value, String> {
                        let path = args.get("path").and_then(Value::as_str).ok_or("missing path")?;
                        let mut opts = read_options(&args)?;
                        let (mesh, scale_to_mm) = read_mesh(path, roots)?;
                        if args.get("scale_to_mm").is_none_or(Value::is_null) {
                            opts.scale_to_mm = scale_to_mm;
                        }
                        let rep = solve_static_fem(&mesh, &opts).map_err(|e| e.to_string())?;
                        serde_json::to_value(rep).map_err(|e| e.to_string())
                    })(),
                    other => Err(format!("unknown tool '{other}'")),
                };
                let (payload, is_err) = match res {
                    Ok(v) => (v, false),
                    Err(e) => (json!({ "error": e }), true),
                };
                json!({
                    "jsonrpc": "2.0", "id": id,
                    "result": { "content": [{ "type": "text", "text": payload.to_string() }], "isError": is_err }
                })
            }
            _ => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Method not found" } }),
        };
        writeln!(out, "{resp}")?;
        out.flush()?;
    }
    Ok(())
}
