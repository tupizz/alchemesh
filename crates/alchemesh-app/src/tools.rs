//! The tools of the MCP servers, native and npm: what an agent reads about them, and their arguments.

use crate::arguments;
use alchemesh_core::Format;
use alchemesh_lang::{with_limits, SPEC_PIPE};
use serde_json::{json, Value};

/// The answer to `tools/list`. `CONTRIBUTING.md` limits its size, since every agent pays for it.
pub fn schema() -> Value {
    json!([
        {
            "name": "eval",
            "description": format!("Run Alchemesh-Pipe (strict=true auto-rolls back; auto-lints; out[] exports; inline=false skips PNG embed).\n{}", with_limits(SPEC_PIPE)),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "code": { "type": "string" },
                    "inline": { "type": "boolean" },
                    "mode": { "type": "string", "enum": ["shaded", "section", "wire", "scale"] },
                    "out": { "type": "array", "items": { "type": "string" }, "description": "Export/render paths." },
                    "part": { "type": "string" },
                    "scene": { "type": "boolean", "description": "All parts." },
                    "size": { "type": "integer" },
                    "strict": { "type": "boolean" },
                    "view": { "type": "string", "enum": ["quad", "front", "back", "right", "left", "top", "iso"] }
                },
                "required": ["code"]
            }
        },
        {
            "name": "inspect",
            "description": "Scene invariants, single-part features, full lint/contacts, or topic spec.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "lint": { "type": "boolean" },
                    "part": { "type": "string" },
                    "topic": {
                        "type": "string",
                        "enum": ["deform", "curves", "uv", "normals", "remesh", "scene", "stdlib", "limits"],
                        "description": "Spec topic."
                    }
                }
            }
        },
        {
            "name": "tx",
            "description": "CoW snapshot (eval strict=true auto-rolls back errors).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["checkpoint", "rollback", "undo", "reset"] },
                    "tag": { "type": "string" }
                },
                "required": ["action"]
            }
        },
        {
            "name": "export",
            "description": format!("Export .{} (inline=false skips PNG embed).", written_extensions().join("/.")),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "inline": { "type": "boolean" },
                    "part": { "type": "string" },
                    "path": { "type": "string" },
                    "paths": { "type": "array", "items": { "type": "string" } },
                    "scene": { "type": "boolean", "description": "All parts." },
                    "size": { "type": "integer", "description": "PNG px." },
                    "view": { "type": "string", "description": "quad|front|back|right|left|top|iso" },
                    "mode": { "type": "string", "enum": ["shaded", "section", "wire", "scale"] }
                }
            }
        }
    ])
}

/// The formats of `export`. In WebAssembly the core cannot start Blender, but the npm server can, so
/// the formats that only Blender writes are in the list there too.
fn written_extensions() -> Vec<&'static str> {
    let through_blender = Format::ALL.iter().filter(|format| cfg!(target_arch = "wasm32") && !format.can_export());
    let through_blender = through_blender.flat_map(|format| format.extensions());
    Format::EXPORT_EXTENSIONS.iter().chain(through_blender).copied().collect()
}

/// Refuse an argument that the tool does not have, so that a typo (`stirct`) is not ignored.
pub fn check_arguments(tool: &str, args: &Value) -> Result<(), String> {
    let tools = schema();
    let declared = tools.as_array().into_iter().flatten().find(|declared| declared["name"] == tool);
    let Some(properties) = declared.and_then(|tool| tool["inputSchema"]["properties"].as_object()) else {
        return Ok(()); // the caller refuses an unknown tool
    };
    let valid: Vec<&str> = properties.keys().map(String::as_str).collect();
    arguments::check_known(args, &valid).map_err(|e| format!("{tool}: {e}"))
}
