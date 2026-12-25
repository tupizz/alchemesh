//! The faces that a script names, as in `mat("red", faces="top")`.
//!
//! Any word that is not a side is a tag, so a misspelt side is a valid name that matches nothing.
//! Every operation that takes faces reads them here, which refuses a name that matches nothing.

use crate::pipeline::edit_distance;
use alchemesh_core::sorting::SharedSort as _;
use alchemesh_core::{FaceSelector, PolyMesh};

/// How many tags of the part the refusal lists.
const MAX_LISTED: usize = 12;

/// The selector that `name` stands for, when it matches a face of `mesh`.
pub(crate) fn select(mesh: &PolyMesh, name: &str, ctx: &str) -> Result<FaceSelector, String> {
    let selector = FaceSelector::parse_simple(name).map_err(|e| format!("{ctx}: {e}"))?;
    if !selector.select(mesh).is_empty() {
        return Ok(selector);
    }
    let mut tags: Vec<&str> = Vec::new();
    for tag in mesh.faces.iter().flat_map(|f| &f.tags) {
        if !tags.contains(&tag.as_str()) {
            tags.push(tag.as_str());
        }
    }
    tags.sort_shared();
    // With every letter replaced it is another word.
    let mut nearest = name.len().min(3);
    let mut meant = String::new();
    for known in tags.iter().copied().chain(FaceSelector::SIDES.iter().copied()) {
        let distance = edit_distance(name, known);
        if distance < nearest {
            nearest = distance;
            meant = format!(" (did you mean '{known}'?)");
        }
    }
    let more = if tags.len() > MAX_LISTED { ", ..." } else { "" };
    tags.truncate(MAX_LISTED);
    let listed = if tags.is_empty() { "none".to_string() } else { tags.join(", ") };
    Err(format!(
        "{ctx}: '{name}' matched 0 faces{meant}. Tags of this part: {listed}{more}. \
         A side such as top, all, or a position such as \"z>0.5\" also work"
    ))
}
