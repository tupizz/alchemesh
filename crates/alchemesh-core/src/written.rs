//! Numbers that a person or an agent wrote for one of the programs.
//!
//! A number that cannot be read is an error with its name, what was expected and the text that
//! was received. No reader here falls back to a default.

use serde_json::Value;

/// Read the finite number `name` from the command line.
/// `expected` completes "must be a number", such as `in newtons`.
pub fn number(name: &str, text: &str, expected: &str) -> Result<f64, String> {
    match text.trim().parse::<f64>() {
        Ok(number) if number.is_finite() => Ok(number),
        _ => Err(format!("{name} must be a number {expected}, got '{text}'")),
    }
}

/// Read the number `name` from JSON arguments. A missing or `null` argument is `None`.
pub fn json_number(arguments: &Value, name: &str, expected: &str) -> Result<Option<f64>, String> {
    match arguments.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => value
            .as_f64()
            .map(Some)
            .ok_or_else(|| format!("{name} must be a number {expected}, got {value}")),
    }
}
