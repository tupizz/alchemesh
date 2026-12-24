//! Settings from the environment. Each `ALCHEMESH_*` variable can also be given under the
//! `SCULTA_*` name it had before the rename; the new name wins when both are set.

use std::env::VarError;

/// The value of `ALCHEMESH_{name}`, or of `SCULTA_{name}` when the first is not set.
pub fn var(name: &str) -> Result<String, VarError> {
    match std::env::var(format!("ALCHEMESH_{name}")) {
        Err(VarError::NotPresent) => std::env::var(format!("SCULTA_{name}")),
        found => found,
    }
}
