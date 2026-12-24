//! CLI and opt-in stdio MCP server for `alchemesh-sheet`.

use alchemesh_core::export::export_mesh_bytes_with_unit;
use alchemesh_core::fs_roots::{check_inside_roots, parse_roots_from, root_env};
use alchemesh_core::{written, Unit};
use alchemesh_sheet::{
    compute_bend, fold, list_materials, unfold, FoldedSheet, SheetPart, DEFAULT_K_FACTOR,
};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};

const HELP: &str = "alchemesh-sheet: bend | materials | unfold <spec.json> [out.dxf] | fold <spec.json> [out.step] | mcp";

/// The numbers of a bend, in order, with what each one must be.
const BEND: [(&str, &str); 4] = [
    ("thickness", "in millimetres, such as 2"),
    ("inside_radius", "in millimetres, such as 2"),
    ("angle_deg", "in degrees, such as 90"),
    ("k_factor", "from 0.05 to 0.95, such as 0.42"),
];

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("help");
    let most = match cmd {
        "bend" => 5,
        "unfold" | "fold" => 3,
        "materials" | "mcp" => 1,
        _ => args.len(),
    };
    if let Some(extra) = args.get(most) {
        eprintln!("unexpected argument '{extra}'\n{HELP}");
        std::process::exit(2);
    }
    match cmd {
        "bend" => {
            if args.len() < 4 {
                eprintln!("usage: alchemesh-sheet bend <thickness> <inside_radius> <angle_deg> [k_factor]");
                std::process::exit(2);
            }
            let mut bend = [0.0, 0.0, 0.0, DEFAULT_K_FACTOR];
            for ((value, text), (name, expected)) in bend.iter_mut().zip(&args[1..]).zip(BEND) {
                *value = written::number(name, text, expected).unwrap_or_else(|e| {
                    eprintln!("error: {e}");
                    std::process::exit(2);
                });
            }
            let [thickness, inside_radius, angle_deg, k_factor] = bend;
            match compute_bend(thickness, inside_radius, angle_deg, k_factor) {
                Ok(c) => println!("{}", serde_json::to_string_pretty(&c).unwrap_or_default()),
                Err(e) => {
                    eprintln!("error: {e}");
                    std::process::exit(1);
                }
            }
        }
        "materials" => {
            println!(
                "{}",
                serde_json::to_string_pretty(list_materials()).unwrap_or_default()
            );
        }
        "unfold" => {
            let Some(spec_path) = args.get(1) else {
                eprintln!("usage: alchemesh-sheet unfold <spec.json> [out.dxf]");
                std::process::exit(2);
            };
            let raw = std::fs::read_to_string(spec_path).unwrap_or_else(|e| {
                eprintln!("error reading {spec_path}: {e}");
                std::process::exit(1);
            });
            let part: SheetPart = serde_json::from_str(&raw).unwrap_or_else(|e| {
                eprintln!("invalid spec JSON: {e}");
                std::process::exit(1);
            });
            let fp = unfold(&part).unwrap_or_else(|e| {
                eprintln!("unfold failed: {e}");
                std::process::exit(1);
            });
            if let Some(out) = args.get(2) {
                if let Err(e) = std::fs::write(out, fp.to_r12_dxf()) {
                    eprintln!("write failed: {e}");
                    std::process::exit(1);
                }
            }
            println!("{}", serde_json::to_string_pretty(&fp).unwrap_or_default());
        }
        "fold" => {
            let Some(spec_path) = args.get(1) else {
                eprintln!("usage: alchemesh-sheet fold <spec.json> [out.step|out.glb]");
                std::process::exit(2);
            };
            let raw = std::fs::read_to_string(spec_path).unwrap_or_else(|e| {
                eprintln!("error reading {spec_path}: {e}");
                std::process::exit(1);
            });
            let part: SheetPart = serde_json::from_str(&raw).unwrap_or_else(|e| {
                eprintln!("invalid spec JSON: {e}");
                std::process::exit(1);
            });
            let folded = fold(&part).unwrap_or_else(|e| {
                eprintln!("fold failed: {e}");
                std::process::exit(1);
            });
            if let Some(out) = args.get(2) {
                if let Err(e) = write_solid(&folded, out) {
                    eprintln!("{e}");
                    std::process::exit(1);
                }
            }
            println!("{}", describe(&folded));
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

/// Write the folded part in the format that the file name asks for.
fn write_solid(folded: &FoldedSheet, out: &str) -> Result<(), String> {
    let ext = Path::new(out)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("step")
        .to_ascii_lowercase();
    let bytes = export_mesh_bytes_with_unit(&folded.mesh, &ext, Unit::Millimeter)
        .map_err(|e| format!("export failed: {e}"))?;
    std::fs::write(out, bytes).map_err(|e| format!("write failed: {e}"))
}

fn describe(folded: &FoldedSheet) -> Value {
    json!({
        "watertight": folded.watertight,
        "volume_mm3": folded.volume_mm3,
        "analytic_cylinders": folded.analytic_cylinders,
        "analytic_planes": folded.analytic_planes,
    })
}

/// Refuse an argument that the tool does not have.
fn only(arguments: &Value, names: &[&str]) -> Result<(), String> {
    let mut written = arguments.as_object().into_iter().flatten();
    match written.find(|(name, _)| !names.contains(&name.as_str())) {
        Some((name, _)) => Err(format!("unknown argument '{name}' (valid: {})", names.join(", "))),
        None => Ok(()),
    }
}

fn read_part(arguments: &Value, names: &[&str]) -> Result<SheetPart, String> {
    only(arguments, names)?;
    let part = arguments.get("part").cloned().unwrap_or(Value::Null);
    serde_json::from_value(part).map_err(|e| e.to_string())
}

fn fold_tool(arguments: &Value, roots: &[PathBuf]) -> Result<Value, String> {
    let part = read_part(arguments, &["part", "out"])?;
    let out = match arguments.get("out") {
        None | Some(Value::Null) => None,
        Some(Value::String(path)) => Some(path),
        Some(other) => return Err(format!("out must be the path of a file, got {other}")),
    };
    if let Some(path) = out {
        check_inside_roots(roots, path, "output path")?;
    }
    let folded = fold(&part).map_err(|e| e.to_string())?;
    if let Some(path) = out {
        write_solid(&folded, path)?;
    }
    Ok(describe(&folded))
}

/// The four numbers that an MCP call wrote for a bend. Only the K-factor has a default.
fn read_bend(arguments: &Value) -> Result<[f64; 4], String> {
    only(arguments, &BEND.map(|(name, _)| name))?;
    let mut bend = [0.0, 0.0, 0.0, DEFAULT_K_FACTOR];
    for (value, (name, expected)) in bend.iter_mut().zip(BEND) {
        match written::json_number(arguments, name, expected)? {
            Some(number) => *value = number,
            None if name == "k_factor" => {}
            None => return Err(format!("missing {name}: a number {expected}")),
        }
    }
    Ok(bend)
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
                "result": { "protocolVersion": "2024-11-05", "capabilities": { "tools": {} }, "serverInfo": { "name": "alchemesh-sheet", "version": env!("CARGO_PKG_VERSION") } }
            }),
            "tools/list" => json!({
                "jsonrpc": "2.0", "id": id,
                "result": { "tools": [
                    { "name": "sheet_bend_calc", "description": "Compute bend allowance (BA), outside setback (OSSB), and bend deduction (BD).", "inputSchema": { "type": "object", "properties": { "thickness": {"type":"number"}, "inside_radius": {"type":"number"}, "angle_deg": {"type":"number"}, "k_factor": {"type":"number"} }, "required": ["thickness", "inside_radius", "angle_deg"] } },
                    { "name": "sheet_unfold", "description": "Unfold a SheetPart JSON spec into a flat pattern and R12 DXF (CUT/HOLE/BEND_UP/BEND_DOWN layers).", "inputSchema": { "type": "object", "properties": { "part": {"type":"object"} }, "required": ["part"] } },
                    { "name": "sheet_fold", "description": "Fold a SheetPart JSON spec into an analytic watertight 3D solid (optionally exporting STEP/GLB).", "inputSchema": { "type": "object", "properties": { "part": {"type":"object"}, "out": {"type":"string"} }, "required": ["part"] } }
                ]}
            }),
            "tools/call" => {
                let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
                let name = params.get("name").and_then(Value::as_str).unwrap_or("");
                let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
                let res: Result<Value, String> = match name {
                    "sheet_bend_calc" => {
                        read_bend(&args)
                            .and_then(|[t, r, a, k]| compute_bend(t, r, a, k).map_err(|e| e.to_string()))
                            .and_then(|c| serde_json::to_value(c).map_err(|e| e.to_string()))
                    }
                    "sheet_unfold" => read_part(&args, &["part"])
                        .and_then(|part| unfold(&part).map_err(|e| e.to_string()))
                        .map(|flat| json!({ "pattern": flat, "dxf": flat.to_r12_dxf() })),
                    "sheet_fold" => fold_tool(&args, roots),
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
