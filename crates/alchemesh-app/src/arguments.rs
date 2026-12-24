//! How a JSON request says what it wants. A wrong name or type is refused, because an option that
//! is ignored gives an answer to another question.

use crate::{Preview, Selection};
use alchemesh_core::{PreviewOptions, RenderMode};
use serde_json::Value;

/// Refuse a name that is not `valid`, such as `stirct`.
pub fn check_known(args: &Value, valid: &[&str]) -> Result<(), String> {
    match args.as_object().and_then(|given| given.keys().find(|key| !valid.contains(&key.as_str()))) {
        Some(unknown) => Err(format!("unknown argument '{unknown}' (valid: {})", valid.join(", "))),
        None => Ok(()),
    }
}

/// An optional argument. Absent and `null` are `None`, and `read` must accept any other value.
pub fn optional<'a, T>(
    args: &'a Value,
    key: &str,
    kind: &str,
    read: impl FnOnce(&'a Value) -> Option<T>,
) -> Result<Option<T>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => read(value).map(Some).ok_or_else(|| format!("'{key}' must be {kind}, got {value}")),
    }
}

pub fn boolean(args: &Value, key: &str) -> Result<Option<bool>, String> {
    optional(args, key, "a boolean", Value::as_bool)
}

/// Text without the spaces around it. An empty text is `None`.
pub fn text<'a>(args: &'a Value, key: &str) -> Result<Option<&'a str>, String> {
    let text = optional(args, key, "a string", Value::as_str)?;
    Ok(text.map(str::trim).filter(|text| !text.is_empty()))
}

/// The script, which every evaluation needs.
pub fn code(args: &Value) -> Result<&str, String> {
    args.get("code").and_then(Value::as_str).ok_or_else(|| "missing 'code' string".into())
}

/// Read `part`, `scene`, `size`, `view` and `mode`. `exports` and `draws_png` say what the request
/// writes, because `part` with `scene`, or a size out of range, only matters then.
pub fn output(args: &Value, exports: bool, draws_png: bool) -> Result<(Selection<'_>, Preview<'_>), String> {
    let part = text(args, "part")?;
    let scene = boolean(args, "scene")?.unwrap_or(false);
    if exports && part.is_some() && scene {
        return Err("Choose 'part' or 'scene=true' for export, not both".into());
    }
    // JSON numbers like 256.0 are integers too.
    let integer = |value: &Value| value.as_f64().filter(|n| n.fract() == 0.0);
    let size = optional(args, "size", "an integer", integer)?.unwrap_or(512.0);
    let view = optional(args, "view", "a string", Value::as_str)?.unwrap_or("quad").trim();
    let mode = optional(args, "mode", "a string", Value::as_str)?.unwrap_or("shaded").trim();
    let options = PreviewOptions { mode: RenderMode::parse(mode)?, ..Default::default() };
    if draws_png {
        if !(0.0..=f64::from(u32::MAX)).contains(&size) {
            return Err(format!("'size' must be a non-negative 32-bit integer, got {size}"));
        }
        if !matches!(view.to_ascii_lowercase().as_str(),
            "quad" | "all" | "front" | "f" | "back" | "b" | "right" | "r" | "left" | "l" | "top" | "t" | "iso" | "hero"
        ) {
            return Err("'view' must name a preview angle: quad, front, back, right, left, top, or iso".into());
        }
    }
    let what = if scene { Selection::Scene } else { Selection::Part(part) };
    Ok((what, Preview { size: size as usize, view, options }))
}
