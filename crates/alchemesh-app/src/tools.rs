//! The tools of the MCP servers, native and npm: what an agent reads about them, and their arguments.

use crate::arguments;
use alchemesh_core::Format;
use alchemesh_lang::{with_limits, SPEC_PIPE};
use serde_json::Value;

const TOOLS: &str = include_str!("tools.json");

/// The answer to `tools/list`, which `tools.json` has. `CONTRIBUTING.md` limits its size, since every agent pays for it.
pub fn schema() -> Value {
    let mut tools = read(TOOLS);
    // What only the program knows.
    let formats = written_extensions().join("/.");
    let language = format!("\n{}", with_limits(SPEC_PIPE));
    for tool in tools.as_array_mut().into_iter().flatten() {
        let text = tool["description"].as_str().unwrap_or_default();
        tool["description"] = text.replace("{formats}", &formats).replace("{language}", &language).into();
    }
    tools
}

/// The answer to `prompts/list`.
pub fn prompts() -> Value {
    read(include_str!("prompts.json"))
}

fn read(list: &str) -> Value {
    serde_json::from_str(list).expect("tests/tool_list.rs reads the same file")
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
    let tools = read(TOOLS);
    let declared = tools.as_array().into_iter().flatten().find(|declared| declared["name"] == tool);
    let Some(properties) = declared.and_then(|tool| tool["inputSchema"]["properties"].as_object()) else {
        return Ok(()); // the caller refuses an unknown tool
    };
    let valid: Vec<&str> = properties.keys().map(String::as_str).collect();
    arguments::check_known(args, &valid).map_err(|e| format!("{tool}: {e}"))
}
