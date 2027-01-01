//! What every interface does between its own request and its own answer.
//!
//! An interface reads its flags, JSON or pointers, calls these functions on a [`Scene`] and words
//! the result for its protocol. Exit codes, HTTP statuses, JSON-RPC and allowed folders stay there.

use alchemesh_core::render::{render_view_png_with_lights, PreviewOptions};
use alchemesh_core::scene::COMMON_BED_MM;
use alchemesh_core::{MeshInvariants, Observation, PolyMesh, Scene, SceneError};
use std::borrow::Cow;
use std::path::Path;

pub mod adrift;
pub mod arguments;
pub mod edit;
#[cfg(not(target_arch = "wasm32"))]
pub mod editor_link;
#[cfg(not(target_arch = "wasm32"))]
mod letters;
#[cfg(not(target_arch = "wasm32"))]
pub mod made;
#[cfg(not(target_arch = "wasm32"))]
mod people;
pub mod tools;

/// A scene for a script from someone else: it cannot read this machine's files.
pub fn sandboxed_scene() -> Scene {
    let mut scene = Scene::new();
    scene.allow_fs_import = false;
    scene
}

/// What to export or draw.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Selection<'a> {
    /// The named part or instance, or the last modified part when there is no name.
    Part(Option<&'a str>),
    /// Every part and instance.
    Scene,
}

impl Selection<'_> {
    /// Its triangles, where the joints of the scene take them.
    pub fn mesh(self, scene: &Scene) -> Result<PolyMesh, SceneError> {
        let scene = scene.posed();
        match self {
            Self::Part(name) => scene.merged_mesh(name),
            Self::Scene => scene.merged_scene_mesh(),
        }
    }
}

/// How to draw a PNG. Other formats ignore it.
#[derive(Clone, Copy)]
pub struct Preview<'a> {
    pub size: usize,
    pub view: &'a str,
    pub options: PreviewOptions,
}

/// Draw a PNG. The caller marks the scene as rendered once the picture is delivered.
pub fn render(scene: &Scene, what: Selection<'_>, preview: &Preview<'_>) -> Result<Vec<u8>, SceneError> {
    let mut options = preview.options;
    options.unit_label = options.unit_label.or(Some(scene.unit.symbol()));
    render_view_png_with_lights(&what.mesh(scene)?, preview.size, preview.view, options, Some(scene))
        .map_err(SceneError::OpFailed)
}

/// Export to memory, in any format that can be written without Blender.
pub fn export_bytes(
    scene: &mut Scene,
    extension: &str,
    what: Selection<'_>,
    preview: &Preview<'_>,
) -> Result<Vec<u8>, String> {
    if extension == "png" {
        let bytes = render(scene, what, preview).map_err(|e| e.to_string())?;
        scene.mark_rendered();
        return Ok(bytes);
    }
    let bytes = match what {
        Selection::Scene => scene.posed().export_scene_bytes(extension),
        Selection::Part(name) => scene.posed().export_part_bytes(extension, name),
    }
    .map_err(|e| e.to_string())?;
    scene.mark_exported();
    Ok(bytes)
}

/// Export the scene to memory without some of its parts and copies.
pub fn export_without(scene: &mut Scene, extension: &str, names: &[String]) -> Result<Vec<u8>, String> {
    let bytes = posed_without(scene, names).and_then(|rest| rest.export_scene_bytes(extension)).map_err(|e| e.to_string())?;
    scene.mark_exported();
    Ok(bytes)
}

/// The scene for a 3D printer: every part on its best side and beside the others, without the ones with these names.
pub fn laid_flat(scene: &Scene, without: &[String]) -> Result<Scene, SceneError> {
    Ok(posed_without(scene, without)?.laid_flat())
}

/// A sentence for the person who prints the scene, when one of these parts is larger, as it stands, than a common bed.
pub fn larger_than_bed(scene: &Scene, without: &[String]) -> Result<Option<String>, SceneError> {
    let parts = posed_without(scene, without)?.larger_than_bed();
    let are = if parts.len() == 1 { "is" } else { "are" };
    Ok(in_words(parts).map(|who| format!("{who} {are} larger than a common bed ({COMMON_BED_MM} x {COMMON_BED_MM} mm)")))
}

/// A sentence for the person who gets the STEP file of `what`, when round faces are flat facets in it.
/// `without` is for the whole scene.
pub fn faceted_in_step(scene: &Scene, what: Selection<'_>, without: &[String]) -> Option<String> {
    let one = match what {
        Selection::Part(name) => name.or_else(|| scene.last_part_name()),
        Selection::Scene => None,
    };
    in_words(scene.faceted_in_step(one, without)).map(|who| format!("The STEP file has flat facets in place of round faces of {who}"))
}

/// The sentence of [`faceted_in_step`] when one of the files is a STEP file.
#[cfg(not(target_arch = "wasm32"))]
pub fn faceted_in_files(scene: &Scene, what: Selection<'_>, paths: &[impl AsRef<Path>]) -> Option<String> {
    let is_step = |path: &Path| has_extension(path, "step") || has_extension(path, "stp");
    if paths.iter().any(|path| is_step(path.as_ref())) { faceted_in_step(scene, what, &[]) } else { None }
}

/// Tell the caller once per batch about material losses in the selected geometry. A part
/// can still have unused materials from earlier edits, so check its faces.
pub fn material_note(scene: &Scene, what: Selection<'_>, paths: &[impl AsRef<Path>]) -> Option<String> {
    let has = |ext| paths.iter().any(|p| has_extension(p.as_ref(), ext));
    let obj = has("obj");
    let print = has("3mf");
    let usd = has("usda") || has("usdz");
    if !obj && !print && !usd {
        return None;
    }
    let one = match what {
        Selection::Part(name) => name.or_else(|| scene.last_part_name()),
        Selection::Scene => None,
    };
    let mut glass = Vec::new();
    let mut alpha = Vec::new();
    let mut images = Vec::new();
    let mut seams = Vec::new();
    let mut gradients = Vec::new();
    let mut seams_with_gradients = Vec::new();
    let mut multiple = Vec::new();
    let mut opacities = Vec::new();
    let mut metal = Vec::new();
    let mut rough = Vec::new();
    let mut both = Vec::new();
    for node in scene.placed_nodes().filter(|n| one.is_none_or(|name| name == n.name)) {
        let mesh = node.mesh;
        let (mut clear, mut translucent, mut image, mut metallic, mut roughness) = (false, false, false, false, false);
        for face in &mesh.faces {
            if let Some(m) = mesh.materials.get(usize::from(face.mat_id)) {
                clear |= m.transmission > 0.0;
                translucent |= m.color[3] < 1.0;
                image |= m.base_color_tex.is_some() || m.emissive_tex.is_some();
                metallic |= m.metallic > 0.0;
                // mat() and color() use 0.5. The default mesh material uses 0.55.
                roughness |= m.roughness != 0.5 && m.roughness != 0.55;
            }
            translucent |= face.colors.iter().any(|c| c[3] < 1.0);
        }
        if clear {
            glass.push(node.name.to_owned());
        } else if obj && translucent {
            alpha.push(node.name.to_owned());
        }
        if image {
            images.push(node.name.to_owned());
        }
        let loss = alchemesh_core::export::color_losses(mesh);
        if usd && loss.colors {
            multiple.push(node.name.to_owned());
        }
        if usd && loss.opacity {
            opacities.push(node.name.to_owned());
        }
        if print && loss.gradient {
            gradients.push(node.name.to_owned());
        }
        if obj && alchemesh_core::export::obj_conflict(mesh) {
            let parts = if loss.gradient { &mut seams_with_gradients } else { &mut seams };
            parts.push(node.name.to_owned());
        }
        if obj {
            match (metallic, roughness) {
                (true, true) => both.push(node.name.to_owned()),
                (true, false) => metal.push(node.name.to_owned()),
                (false, true) => rough.push(node.name.to_owned()),
                _ => {}
            }
        }
    }
    let mut notes = Vec::new();
    let mut obj_losses = Vec::new();
    for (parts, loss) in [(glass, "light transmission"), (images, "images")] {
        if let Some(who) = in_words(parts) {
            if obj && !print && !usd {
                obj_losses.push(format!("{loss} for {who}"));
                continue;
            }
            let formats: Vec<_> = [(obj, "OBJ"), (print, "3MF"), (usd, "USD")].into_iter()
                .filter(|(has, _)| *has).map(|(_, name)| name.to_owned()).collect();
            let verb = if formats.len() == 1 { "omits" } else { "omit" };
            notes.push(format!("{} {verb} {loss} for {who}", in_words(formats)?));
        }
    }
    let has_seams = !seams.is_empty();
    if let Some(who) = in_words(seams) {
        obj_losses.push(format!("colors for {who} (3MF keeps them)"));
    }
    if let Some(who) = in_words(seams_with_gradients) {
        obj_losses.push(format!("colors for {who}"));
    }
    for (parts, loss) in [(alpha, "opacity"), (both, "metal and roughness"), (metal, "metal"), (rough, "roughness")] {
        if let Some(who) = in_words(parts) {
            obj_losses.push(format!("{loss} for {who}"));
        }
    }
    if let Some(who) = in_words(gradients) {
        notes.push(format!("3MF omits gradients for {who}"));
    }
    let only_seams = has_seams && obj_losses.len() == 1 && notes.is_empty() && multiple.is_empty() && opacities.is_empty();
    if !obj_losses.is_empty() {
        notes.push(format!("OBJ omits {}", obj_losses.join(", ")));
    }
    if let Some(who) = in_words(multiple) {
        notes.push(format!("USD keeps one color for {who}"));
    }
    if let Some(who) = in_words(opacities) {
        notes.push(format!("USD keeps one opacity for {who}"));
    }
    if notes.is_empty() {
        return None;
    }
    let hint = if only_seams { "" } else { " (use GLB)" };
    Some(format!("{}{hint}", notes.join(", ")))
}

fn in_words(mut names: Vec<String>) -> Option<String> {
    if names.len() > 3 {
        let more = format!("{} more", names.len() - 2);
        names.truncate(2);
        names.push(more);
    }
    let last = names.pop()?;
    Some(if names.is_empty() { last } else { format!("{} and {last}", names.join(", ")) })
}

/// The joints of a part that stays can hang from one that goes, so everything is in its place before.
fn posed_without(scene: &Scene, names: &[String]) -> Result<Scene, SceneError> {
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    scene.posed().without(&names).map(Cow::into_owned)
}

/// What [`export_file`] wrote.
pub enum Written {
    Preview(Vec<u8>),
    Drawing,
    Part(MeshInvariants),
    /// A file with every part, and its size in bytes.
    Scene(usize),
}

/// Write a file in the format its extension names.
#[cfg(not(target_arch = "wasm32"))]
pub fn export_file(
    scene: &mut Scene,
    path: &Path,
    what: Selection<'_>,
    preview: &Preview<'_>,
) -> Result<Written, SceneError> {
    if has_extension(path, "png") {
        let bytes = render(scene, what, preview)?;
        std::fs::write(path, &bytes)
            .map_err(|e| SceneError::OpFailed(format!("create {}: {e}", path.display())))?;
        scene.mark_rendered();
        return Ok(Written::Preview(bytes));
    }
    let written = match what {
        Selection::Part(name) => Written::Part(scene.posed().export(path, name)?),
        Selection::Scene => Written::Scene(scene.posed().export_scene_path(path)?),
    };
    scene.mark_exported();
    Ok(if has_extension(path, "svg") { Written::Drawing } else { written })
}

/// The first path in a format that cannot be written. Ask before writing any of them, so that a
/// request leaves all its files or none.
#[cfg(not(target_arch = "wasm32"))]
pub fn unsupported_path<'a>(paths: &'a [impl AsRef<Path>], what: Selection<'_>) -> Option<(&'a Path, SceneError)> {
    paths.iter().map(AsRef::as_ref).filter(|path| !has_extension(path, "png")).find_map(|path| {
        let error = alchemesh_core::export::validate_export_path(path, what == Selection::Scene).err()?;
        Some((path, SceneError::OpFailed(error)))
    })
}

pub fn has_extension(path: &Path, extension: &str) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case(extension))
}

/// The parts that an export without a part name leaves out.
pub struct Omitted<'a> {
    pub exported: &'a str,
    pub count: usize,
    /// Their names, shortened when there are many.
    pub names: String,
}

pub fn omitted_parts(scene: &Scene) -> Option<Omitted<'_>> {
    let (exported, shown, count) = scene.implicit_single_export_omitted()?;
    let mut names = shown.join(", ");
    if count > shown.len() {
        names.push_str(&format!(", ... (+{} more)", count - shown.len()));
    }
    Some(Omitted { exported, count, names })
}

/// The state of the scene, which always says whether its last render and export are current.
pub fn inspect(scene: &Scene) -> Observation {
    let mut observation = scene.observe(0.0, None);
    if !observation.text.contains("\nsync: ") {
        if let Some(sync) = scene.sync_status(false) {
            observation.text.push('\n');
            observation.text.push_str(&sync);
        }
    }
    observation
}

/// Run `checkpoint`, `rollback`, `undo` or `reset` and say what happened.
///
/// A reset keeps the rules of the host: which files the scene may read, and its cache.
pub fn transaction(scene: &mut Scene, action: &str, tag: Option<&str>) -> Result<String, String> {
    if let ("undo" | "reset", Some(tag)) = (action, tag) {
        let names = scene.checkpoint_tags();
        let saved = if names.is_empty() {
            "no checkpoints saved".to_string()
        } else {
            format!("saved checkpoints: {}", names.join(", "))
        };
        return Err(format!("{action} takes no tag (got '{tag}'). Use rollback for a checkpoint ({saved})"));
    }
    match action {
        "checkpoint" => {
            let tag = tag.unwrap_or("default");
            scene.checkpoint(tag);
            Ok(format!(
                "OK checkpoint '{tag}' saved (parts={}, rev=r{})",
                scene.part_names().len(),
                scene.revision()
            ))
        }
        "rollback" => {
            let tag = match tag {
                Some(tag) => scene.rollback(tag).map(|()| tag.to_string()),
                None => scene.rollback_latest(),
            }
            .map_err(|e| e.to_string())?;
            Ok(format!("OK rolled back to '{tag}'\n{}", scene.observe(0.0, None).text))
        }
        "undo" => {
            let before = (!scene.joints().is_empty()).then(|| scene.part_states());
            scene.undo().map_err(|e| e.to_string())?;
            let left = scene.steps_after_forgetting().map(|left| format!(" ({left} left: older steps were forgotten to make room for large parts)"));
            Ok(format!("OK undo{}\n{}", left.unwrap_or_default(), scene.observe(0.0, before.as_ref()).text))
        }
        "reset" => {
            let mut fresh = scene.fresh_with_same_cache();
            fresh.set_fs_import_roots(scene.fs_import_roots().to_vec());
            fresh.allow_fs_import = scene.allow_fs_import;
            *scene = fresh;
            Ok("OK scene reset".into())
        }
        _ => Err(format!(
            "unknown tx action '{action}' (valid: checkpoint, rollback, undo, reset)"
        )),
    }
}
