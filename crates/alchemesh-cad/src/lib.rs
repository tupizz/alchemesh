//! alchemesh-cad: Opt-in pure-Rust mechanical CAD, STEP/NURBS import, NURBS surfacing,
//! CNC machinability DFM, ISO 286 fit analysis, CLI, and stdio MCP plugin for Alchemesh.

pub mod cnc_dfm;
pub mod fits;
pub mod joints;
pub mod mcp;
pub mod nurbs;
pub mod params;
pub mod sketch_solver;
pub mod spatial;
pub mod step_import;
pub mod trimmed_solid;
pub mod workplane;

pub use cnc_dfm::{
    analyze_3axis_accessibility, audit_cnc_mesh, audit_cnc_scene, AccessibilityReport, ApproachDir,
    CncCheck, CncCheckStatus, CncMachine, CncMaterial, CncOptions, CncReport, FaceAccessibility,
};
pub use fits::{
    compute_iso_fit, list_metric_fasteners, lookup_metric_fastener, FitClass, IsoFitResult,
    MetricFastenerSpec, ToleranceBand,
};
pub use joints::{
    evaluate_joint_motion, place_by_joint, JointFrame, JointKind, JointMotionReport, JointSpec,
};
pub use nurbs::{NurbsSurface, NurbsTessOptions};
pub use params::{
    apply_param_overrides, diff_params, eval_with_params, eval_with_params_with_roots,
    extract_params, ParamDelta, ParamEvalResult, ParamSchema, ParamSpec,
};
pub use sketch_solver::{
    solve_sketch, EntityRef, SketchConstraint, SketchEntity, SketchSolveResult, SketchSpec,
    SketchStatus,
};
pub use spatial::{
    probe_mesh_surface, probe_scene_surface, verify_anchors, AnchorCheckResult, AnchorStatus,
    NamedAnchor, ProbedSurfaceKind, SurfaceProbeResult,
};
pub use step_import::{
    import_step_bytes, inspect_step_bytes, read_step_file_bounded, StepAssemblyNode, StepColor,
    StepDocumentSummary, StepImportedScene, StepSolidSummary, MAX_STEP_BYTES, MAX_STEP_ENTITIES,
    MAX_STEP_OUTPUT_FACES, MAX_STEP_OUTPUT_VERTS,
};
pub use trimmed_solid::{AnalyticAudit, AnalyticFaceSummary, AnalyticSolid};
pub use workplane::{
    resolve_face_reference, verify_workplane_references, FaceReference, ReferenceResolution,
    ReferenceStatus, Workplane,
};

use alchemesh_core::import::import_mesh_bytes_with_unit;
use alchemesh_core::Format;
use alchemesh_core::{PolyMesh, Scene};
use alchemesh_lang::{eval_script, Dialect};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum CadError {
    #[error("STEP parse error: {0}")]
    StepParse(String),
    #[error("NURBS error: {0}")]
    Nurbs(String),
    #[error("invalid CNC profile or option: {0}")]
    InvalidOption(String),
    #[error("ISO 286 fit error: {0}")]
    InvalidFit(String),
    #[error("invalid or empty geometry: {0}")]
    InvalidGeometry(String),
    #[error("export error: {0}")]
    Export(String),
    #[error("scene error: {0}")]
    Scene(#[from] alchemesh_core::SceneError),
    #[error("alchemesh-lang evaluation error: {0}")]
    Lang(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, CadError>;

#[derive(Debug, Clone)]
pub enum LoadedCadInput {
    Mesh(PolyMesh),
    Scene(Scene),
}

impl LoadedCadInput {
    /// What the script warned about. A file has no script.
    pub fn take_warnings(&mut self) -> Vec<String> {
        match self {
            Self::Mesh(_) => Vec::new(),
            Self::Scene(scene) => scene.take_warnings(),
        }
    }
}

/// Evaluate a script. Its warnings stay in the scene, for [`Scene::take_warnings`].
pub(crate) fn evaluate(scene: &mut Scene, dialect: Dialect, script: &str) -> Result<()> {
    scene.eval_warnings = eval_script(scene, dialect, script).map_err(CadError::Lang)?.warnings;
    Ok(())
}

/// The JSON object that answers a request, with the warnings at the end when there are any.
pub fn with_warnings(answer: impl Serialize, warnings: Vec<String>) -> impl Serialize {
    #[derive(Serialize)]
    struct Answer<T> {
        #[serde(flatten)]
        answer: T,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        warnings: Vec<String>,
    }
    Answer { answer, warnings }
}

/// Load a `.alchemesh`, `.step`/`.stp`, `.glb`, `.obj`, or `.stl` file from disk.
pub fn load_cad_path(path: &Path) -> Result<LoadedCadInput> {
    load_cad_path_with_roots(path, &[])
}

fn check_root(roots: &[PathBuf], p: &Path, what: &str) -> Result<()> {
    alchemesh_core::fs_roots::check_inside_roots(roots, &p.to_string_lossy(), what)
        .map_err(|e| CadError::Io(std::io::Error::new(std::io::ErrorKind::PermissionDenied, e)))
}

/// Like [`load_cad_path`], but the file (and any `load()` in a `.alchemesh` script) must be under
/// `roots` (empty = unrestricted).
pub fn load_cad_path_with_roots(path: &Path, roots: &[PathBuf]) -> Result<LoadedCadInput> {
    check_root(roots, path, "input path")?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let bytes = if matches!(Reader::of(&ext), Some(Reader::Step)) {
        read_step_file_bounded(path)?
    } else {
        std::fs::read(path)?
    };
    load_bytes(&bytes, &ext, path.parent(), roots)
}

/// Load geometry from raw bytes given a file extension (or inline Alchemesh-Pipe script when `ext == "alchemesh"`).
pub fn load_cad_bytes(bytes: &[u8], ext: &str) -> Result<LoadedCadInput> {
    load_cad_bytes_with_roots(bytes, ext, &[])
}

/// Like [`load_cad_bytes`], but `load()`/`import()` inside a script may only read under `roots`.
pub fn load_cad_bytes_with_roots(
    bytes: &[u8],
    ext: &str,
    roots: &[PathBuf],
) -> Result<LoadedCadInput> {
    load_bytes(bytes, ext, None, roots)
}

fn load_bytes(bytes: &[u8], ext: &str, script_dir: Option<&Path>, roots: &[PathBuf]) -> Result<LoadedCadInput> {
    match Reader::of(ext) {
        Some(Reader::Step) => {
            let text = std::str::from_utf8(bytes)
                .map_err(|e| CadError::StepParse(format!("non-UTF8 STEP file: {e}")))?;
            let imported = import_step_bytes(text.as_bytes())?;
            Ok(LoadedCadInput::Scene(imported.scene))
        }
        Some(Reader::Core) => {
            let ext = ext.trim_start_matches('.').to_ascii_lowercase();
            let refused = match Format::LOAD_EXTENSIONS.contains(&ext.as_str()) {
                true => CadError::InvalidGeometry,
                false => CadError::InvalidOption, // a usage error, such as `.blend`
            };
            let (mesh, unit) = import_mesh_bytes_with_unit(bytes, &ext, None).map_err(refused)?;
            let Some(unit) = unit else {
                return Ok(LoadedCadInput::Mesh(mesh));
            };
            // Only a scene can say the unit of its coordinates.
            let mut scene = Scene::new();
            scene.strict_manifold = false;
            scene.unit = unit;
            scene.set_part("part", mesh)?;
            Ok(LoadedCadInput::Scene(scene))
        }
        Some(Reader::Script) => {
            let src = std::str::from_utf8(bytes)
                .map_err(|e| CadError::Lang(format!("non-UTF8 Alchemesh script: {e}")))?;
            eval_alchemesh_scene(src, script_dir, roots)
        }
        None => Err(CadError::InvalidOption(format!(
            "unsupported input extension '.{}' (supported: .{})",
            ext.trim_start_matches('.').to_ascii_lowercase(),
            input_extensions(Format::LOAD_EXTENSIONS).join(", .")
        ))),
    }
}

/// Who reads an input. This crate adds STEP and scripts to the formats of the core.
enum Reader {
    Step,
    Script,
    Core,
}

impl Reader {
    fn of(ext: &str) -> Option<Self> {
        match ext.trim_start_matches('.').to_ascii_lowercase().as_str() {
            "alchemesh" | "sculta" | "" => Some(Self::Script),
            ext => match Format::from_extension(ext).ok()? {
                Format::Step => Some(Self::Step),
                _ => Some(Self::Core),
            },
        }
    }
}

/// Extensions that this crate reads, given those that the core reads.
pub fn input_extensions(core: &[&'static str]) -> Vec<&'static str> {
    [&["alchemesh"], Format::Step.extensions(), core].concat()
}

/// Load either a file path on disk or an inline Alchemesh-Pipe script string (for MCP tools).
pub fn load_cad_path_or_inline(input: &str) -> Result<LoadedCadInput> {
    load_cad_path_or_inline_with_roots(input, &[])
}

/// Like [`load_cad_path_or_inline`], but file inputs and `load()` inside scripts must be under
/// `roots` (empty = unrestricted).
pub fn load_cad_path_or_inline_with_roots(
    input: &str,
    roots: &[PathBuf],
) -> Result<LoadedCadInput> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(CadError::InvalidGeometry("empty input".into()));
    }
    if !trimmed.contains('\n') {
        let p = Path::new(trimmed);
        if p.exists() && p.is_file() {
            return load_cad_path_with_roots(p, roots);
        }
    }
    if trimmed.starts_with("ISO-10303-21;") {
        let imported = import_step_bytes(trimmed.as_bytes())?;
        return Ok(LoadedCadInput::Scene(imported.scene));
    }
    eval_alchemesh_scene(trimmed, None, roots)
}

fn eval_alchemesh_scene(script: &str, script_dir: Option<&Path>, roots: &[PathBuf]) -> Result<LoadedCadInput> {
    let mut scene = Scene::new();
    scene.set_script_dir(script_dir.map(Path::to_path_buf));
    scene.strict_manifold = false;
    scene.set_fs_import_roots(roots.to_vec());
    evaluate(&mut scene, Dialect::Pipe, script)?;
    if scene.part_names().is_empty() {
        return Err(CadError::InvalidGeometry(
            "Alchemesh-Pipe script produced no parts".into(),
        ));
    }
    Ok(LoadedCadInput::Scene(scene))
}

/// Load any CAD/3D/2D file or `.alchemesh` script into a normalized [`alchemesh_core::convert::LoadedConversion`]
/// (supporting `.step`/`.stp`, `.alchemesh`, and all core converter formats).
pub fn load_cad_conversion(
    input: &Path,
    from_override: Option<&str>,
    dialect: Dialect,
    opts: &alchemesh_core::ConvertOptions,
) -> Result<alchemesh_core::convert::LoadedConversion> {
    let ext = from_override
        .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
        .unwrap_or_else(|| {
            input
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
        });
    match Reader::of(&ext) {
        Some(Reader::Step) => {
            let bytes = read_step_file_bounded(input)?;
            let imported = import_step_bytes(&bytes)?;
            alchemesh_core::convert::LoadedConversion::from_scene(imported.scene, "step", opts)
                .map_err(|e| CadError::InvalidGeometry(e.to_string()))
        }
        Some(Reader::Script) if !ext.is_empty() => {
            let src = std::fs::read_to_string(input)?;
            let mut scene = Scene::new();
            scene.strict_manifold = false;
            scene.set_script_dir(input.parent().map(Path::to_path_buf));
            if let Some(u) = opts.from_unit {
                scene.unit = u;
            }
            evaluate(&mut scene, dialect, &src)?;
            let warnings = scene.take_warnings();
            let mut loaded = alchemesh_core::convert::LoadedConversion::from_scene(scene, "alchemesh", opts)
                .map_err(|e| CadError::InvalidGeometry(e.to_string()))?;
            loaded.warnings.extend(warnings);
            Ok(loaded)
        }
        _ => {
            let fmt = match from_override {
                Some(raw) => Some(
                    alchemesh_core::Format::from_extension(raw)
                        .map_err(|e| CadError::InvalidOption(e.to_string()))?,
                ),
                None => None,
            };
            alchemesh_core::convert::load_scene_from_file(input, fmt, opts)
                .map_err(|e| CadError::InvalidGeometry(e.to_string()))
        }
    }
}

/// Convert a CAD or 3D file (a STEP file, a script, or any format of the core)
/// to any supported output format using Alchemesh's universal converter pipeline.
pub fn convert_cad_file(
    input: &Path,
    output: &Path,
    opts: &alchemesh_core::ConvertOptions,
) -> Result<alchemesh_core::ConvertReport> {
    let loaded = load_cad_conversion(input, None, Dialect::Pipe, opts)?;
    alchemesh_core::convert::export_loaded_to_file(&loaded, output, None, opts)
        .map_err(|e| CadError::Export(e.to_string()))
}

/// Export a [`Scene`] to any supported mesh, CAD, blueprint, or preview format.
/// Returns the number of bytes written.
pub fn export_scene_to_path(scene: &Scene, out: &Path, view: &str, size: usize) -> Result<usize> {
    let scene = scene.posed();
    if Format::from_path(out).is_ok_and(|format| format == Format::Png) {
        scene.render_preview_scene_view(out, size, view)?;
        return Ok(std::fs::metadata(out)?.len() as usize);
    }
    Ok(scene.export_scene_path(out)?)
}
