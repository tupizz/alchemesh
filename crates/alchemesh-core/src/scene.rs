//! Transactional multi-part modeling scene with O(1) copy-on-write snapshots,
//! automatic topological invariant checks, and a compact (~100-token) LLM observation channel.

use crate::sorting::SharedSort as _;
use crate::boolean::{
    boolean_op_certified, tool_nudge_warning, with_tool_nudge_report, BoolOp, OverlapCheck,
    ToolNudge, BOOLEAN_APPROXIMATE_CODE,
};
use crate::export_opts::{
    export_mesh_with_options, export_mesh_with_options_named, write_glb_bytes_opts_named,
    ExportSettings, GlbOptions,
};
use crate::change::part_changes;
use crate::convert::ConvertOptions;
use crate::export::{unsupported_export_extension, write_part_bytes};
use crate::features::{extract_features, MeshFeatures};
use crate::formats::table::{Format, List, Loaded, PartInput, SceneInput, NO_FACES};
use crate::glb::object;
use crate::image_places::with_places;
use crate::import::{read_format, Folder, GlbImportWarnings};
use crate::limits::limits;
use crate::instancing::{GlbSceneOptions, SceneExportNode, Trs};
use crate::invariants::{length_text, DisplayVolume, MeshInvariants};
use crate::math::{Aabb, Vec3};
use crate::mesh::{FileBytes, Pivot, PolyMesh};
use crate::op_cache::{OpCache, OpKey, OpKeyBuilder, PartVerdict};
use crate::recording::{recording_of, split};
use crate::proofs::{Elsewhere, Proof, Proofs, WORTH_A_PROOF};
use crate::room::CloseFaces;
use crate::ops;
use crate::primitives;
use crate::rig::Motion;
use crate::selector::{EdgeSelector, FaceSelector};
use crate::export_clips::Cast;
use crate::export_skin::Performer;
use crate::units::Unit;
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use thiserror::Error;

mod adrift;
mod flat;
mod joints;
mod replay;
mod timeline;
use joints::Joints;
pub use replay::{PlacedPart, SceneMark, SceneSettings, SceneTraces};
pub(crate) use timeline::{after, back, motion_of, moved_by, on, slerp};
pub use adrift::Adrift;
pub use flat::COMMON_BED_MM;
pub use timeline::{in_order, instants, second, start_and, Instant, Misfit, MotionNumbers, Origin, Recorder, Timeline, Track, MAX_SECONDS, MOMENTS_PER_SECOND};
use replay::FileReads;

/// `(overlap, self_ix)` verdicts of a mesh, when they are known.
type KnownChecks = (Option<OverlapCheck>, Option<OverlapCheck>);

/// What to do about overlapping shells. Only `mirror`, `array` and `radial` take `union=`.
const OVERLAP_HINT: &str =
    "Split the shells into separate parts or use union=true with mirror, array or radial.";

#[derive(Debug, Error)]
pub enum SceneError {
    #[error("unknown part '{0}' (existing parts: {1})")]
    UnknownPart(String, String),
    #[error("unknown checkpoint '{0}'{1}")]
    UnknownCheckpoint(String, String),
    #[error("no checkpoints saved (save one with tx checkpoint, or use undo)")]
    NoCheckpoints,
    #[error("nothing to undo")]
    NothingToUndo,
    #[error("nothing to undo: the older steps were forgotten to make room for large parts")]
    StepsForgotten,
    #[error("scene has no parts to export")]
    EmptyScene,
    #[error("operation failed: {0}")]
    OpFailed(String),
    #[error("invariant violation on '{part}': {reason} (auto-rolled back)")]
    InvariantViolation { part: String, reason: String },
}

/// Result mesh, certificates and `(overlap, self_ix)` verdicts of an operation.
#[doc(hidden)]
pub type OpResult = (
    PolyMesh,
    Option<(bool, bool)>,
    (Option<OverlapCheck>, Option<OverlapCheck>),
);

/// See [`Scene::op_mark`].
#[doc(hidden)]
pub struct OpMark {
    op_counter: u32,
    notes: usize,
    warnings: usize,
}

#[derive(Debug, Clone)]
pub(crate) struct CachedPart {
    pub(crate) mesh: Arc<PolyMesh>,
    pub(crate) inv: MeshInvariants,
    certs: (bool, bool),
    /// What was known when the part was made. `checks` can learn more later.
    given: KnownChecks,
    checks: Arc<PartChecks>,
    /// Cache key of the mesh, when the scene has an operation cache.
    content: Option<u128>,
    /// How it moves with time, when it does
    track: Option<Track>,
}

/// Results derived from a part's mesh the first time they are needed.
#[derive(Debug, Default)]
pub(crate) struct PartChecks {
    overlap: OnceLock<OverlapCheck>,
    self_ix: OnceLock<OverlapCheck>,
    sealed_cavities: OnceLock<usize>,
    features: OnceLock<MeshFeatures>,
    bad_edges: OnceLock<Option<String>>,
    /// Certificates of the stored mesh, for a later part with the same content.
    mesh_certs: OnceLock<(Option<u128>, Option<u128>)>,
}

impl CachedPart {
    fn new(
        mesh: Arc<PolyMesh>,
        inv: MeshInvariants,
        certs: (bool, bool),
        overlap: Option<OverlapCheck>,
        self_ix: Option<OverlapCheck>,
    ) -> Self {
        let checks = PartChecks::default();
        if let Some(ov) = overlap {
            let _ = checks.overlap.set(ov);
        }
        if let Some(si) = self_ix {
            let _ = checks.self_ix.set(si);
        }
        Self {
            mesh,
            inv,
            certs,
            given: (overlap, self_ix),
            checks: Arc::new(checks),
            content: None,
            track: None,
        }
    }

    /// The same part, turned around the origin and then moved, without how it moves with time.
    fn moved(&self, turn: &[[f64; 3]; 3], shift: Vec3) -> Self {
        let mut mesh = (*self.mesh).clone();
        mesh.turn(turn);
        mesh.translate(shift);
        let inv = MeshInvariants::compute(&mesh);
        Self::new(Arc::new(mesh), inv, self.certs, None, None)
    }

    fn features(&self) -> &MeshFeatures {
        self.checks.features.get_or_init(|| extract_features(&self.mesh))
    }

    fn overlap_check(&self) -> OverlapCheck {
        *self.checks.overlap.get_or_init(|| {
            if self.inv.components > 1 && !self.mesh.is_alive() {
                crate::boolean::check_overlapping_components(&self.mesh)
            } else {
                OverlapCheck::Clear
            }
        })
    }

    fn sealed_cavities(&self) -> usize {
        *self
            .checks
            .sealed_cavities
            .get_or_init(|| crate::boolean::count_sealed_cavities(&self.mesh))
    }

    fn self_ix_check(&self) -> OverlapCheck {
        *self.checks.self_ix.get_or_init(|| {
            if self.mesh.is_alive() {
                return OverlapCheck::Clear;
            }
            crate::boolean::check_self_intersections(
                &self.mesh,
                crate::boolean::self_intersection_budget(&self.mesh),
            )
        })
    }
}

/// The body of someone who moves, as a file has it.
struct AtRest {
    skin: Arc<crate::person::Skin>,
    /// Where the body is in the space of the mesh
    place: Trs,
    mesh: Arc<PolyMesh>,
}

/// Lightweight scene-graph instance sharing an immutable `Arc<PolyMesh>` prototype with a TRS transform.
#[derive(Debug, Clone)]
pub struct SceneInstance {
    pub name: String,
    pub mesh: Arc<PolyMesh>,
    pub trs: Trs,
    pub group: Option<String>,
    /// How it moves with time, when it does
    pub track: Option<Track>,
}

/// The copies of a set, shared by the scenes that have it. The pointer is as large as the one to a part, so
/// the maps of both are the same code in the program.
pub type Copies = Arc<Vec<SceneInstance>>;

fn to_yup(p: Vec3) -> Vec3 {
    Vec3::new(p.x, p.z, -p.y)
}

/// The turn of a camera or a light that looks at a point, in a file with Y up.
fn look_quat_yup(pos_zup: Vec3, target_zup: Vec3, up_zup: Vec3) -> [f64; 4] {
    let p = to_yup(pos_zup);
    let t = to_yup(target_zup);
    let mut fwd = t - p;
    if fwd.len_sq() < 1e-12 {
        fwd = Vec3::new(0.0, 0.0, -1.0);
    } else {
        fwd = fwd.normalized();
    }
    // glTF cameras and punctual lights look down local -Z.
    let z_ax = -fwd;
    let mut up_v = to_yup(up_zup);
    if up_v.len_sq() < 1e-12 || up_v.normalized().dot(z_ax).abs() > 0.999 {
        up_v = if z_ax.y.abs() < 0.9 { Vec3::Y } else { Vec3::Z };
    } else {
        up_v = up_v.normalized();
    }
    let x_ax = up_v.cross(z_ax).normalized();
    let y_ax = z_ax.cross(x_ax).normalized();
    // Convert orthonormal basis columns [x_ax, y_ax, z_ax] to unit quaternion [x, y, z, w].
    let m00 = x_ax.x;
    let m01 = y_ax.x;
    let m02 = z_ax.x;
    let m10 = x_ax.y;
    let m11 = y_ax.y;
    let m12 = z_ax.y;
    let m20 = x_ax.z;
    let m21 = y_ax.z;
    let m22 = z_ax.z;
    let tr = m00 + m11 + m22;
    let (qx, qy, qz, qw) = if tr > 0.0 {
        let s = (tr + 1.0).sqrt() * 2.0;
        ((m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s)
    } else if m00 > m11 && m00 > m22 {
        let s = (1.0 + m00 - m11 - m22).sqrt() * 2.0;
        (0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s)
    } else if m11 > m22 {
        let s = (1.0 + m11 - m00 - m22).sqrt() * 2.0;
        ((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s)
    } else {
        let s = (1.0 + m22 - m00 - m11).sqrt() * 2.0;
        ((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s)
    };
    let len = (qx * qx + qy * qy + qz * qz + qw * qw).sqrt().max(1e-12);
    [qx / len, qy / len, qz / len, qw / len]
}

/// World bounds allow the contact sweep to skip most pairs without copying instance geometry.
struct ContactMesh<'a> {
    name: &'a str,
    /// The copies that it is one of
    set: Option<&'a str>,
    source: &'a PolyMesh,
    transform: Option<Trs>,
    bounds: Aabb,
    content: Option<u128>,
    transformed: std::cell::OnceCell<PolyMesh>,
    surface: std::cell::OnceCell<crate::spatial::Surface>,
}

impl ContactMesh<'_> {
    fn mesh(&self) -> &PolyMesh {
        match self.transform {
            Some(trs) => self
                .transformed
                .get_or_init(|| trs.transform_mesh(self.source)),
            None => self.source,
        }
    }
}

/// Scene camera exported as a glTF 2.0 perspective camera node (#472).
#[derive(Debug, Clone, PartialEq)]
pub struct SceneCamera {
    pub name: String,
    pub eye: Vec3,
    pub target: Vec3,
    pub up: Vec3,
    pub fov_deg: f64,
    pub znear: f64,
    pub zfar: Option<f64>,
}

/// Kind of punctual light exported via glTF `KHR_lights_punctual` (#472).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SceneLightKind {
    Directional,
    Point,
    Spot,
}

impl SceneLightKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Directional => "directional",
            Self::Point => "point",
            Self::Spot => "spot",
        }
    }
}

/// Scene light exported via glTF 2.0 `KHR_lights_punctual` (#472).
#[derive(Debug, Clone, PartialEq)]
pub struct SceneLight {
    pub name: String,
    pub kind: SceneLightKind,
    pub color: [f64; 3],
    pub intensity: f64,
    pub pos: Vec3,
    pub target: Vec3,
    pub inner_cone_deg: f64,
    pub outer_cone_deg: f64,
}

#[derive(Debug, Clone)]
struct SceneSnapshot {
    boolean_approximate: bool,
    parts: BTreeMap<String, Arc<CachedPart>>,
    part_groups: HashMap<String, String>,
    group_pivots: HashMap<String, Pivot>,
    group_frames: Arc<crate::import::GroupFrames>,
    instances: BTreeMap<String, Copies>,
    scalars: BTreeMap<String, f64>,
    consumed_operands: BTreeSet<String>,
    part_order: Vec<String>,
    op_counter: u32,
    unit: Unit,
    export_settings: ExportSettings,
    cameras: Vec<SceneCamera>,
    lights: Vec<SceneLight>,
    joints: Joints,
    /// How the scene moves with time, when it does
    timeline: Option<Arc<Timeline>>,
}

#[derive(Debug, Clone, Default)]
struct SceneHistory {
    /// At most 64 checkpoints, oldest first. Transactions share the saved scenes.
    snapshots: Vec<(String, Arc<SceneSnapshot>)>,
    /// Even overwriting the newest checkpoint invalidates a replay.
    saves: u64,
    undo_stack: Vec<Step>,
    /// Large parts needed the room of older steps.
    has_forgotten: bool,
}

impl SceneHistory {
    fn saved_scenes(&self) -> impl Iterator<Item = &SceneSnapshot> {
        self.snapshots.iter().map(|(_, scene)| scene.as_ref())
    }
}

/// A scene to go back to. A transaction has a copy of the history, so a step that makes room for a large part
/// has to be empty for both.
type Step = Arc<Mutex<Option<Arc<SceneSnapshot>>>>;

fn scene_of(step: &Step) -> Option<Arc<SceneSnapshot>> {
    step.lock().unwrap_or_else(PoisonError::into_inner).clone()
}

fn forget(step: &Step) {
    *step.lock().unwrap_or_else(PoisonError::into_inner) = None;
}

/// How many faces a mesh is worth in memory. One with its own colours or a place in an image takes the room of two.
fn worth(mesh: &PolyMesh) -> usize {
    let count = mesh.faces.len();
    // They come for a whole part, or for the faces of a side, so a look at some of them is enough.
    let is_painted = (0..count).step_by(count / 16 + 1).map(|at| &mesh.faces[at]).any(|face| !face.colors.is_empty() || !face.uvs.is_empty());
    if is_painted { 2 * count } else { count }
}

/// Counts what meshes are worth, each mesh once.
#[derive(Default)]
struct FaceCount {
    known: HashSet<*const PolyMesh>,
    faces: usize,
}

impl FaceCount {
    fn add<'a>(&mut self, parts: &'a BTreeMap<String, Arc<CachedPart>>, instances: &'a BTreeMap<String, Copies>) -> &mut Self {
        for mesh in meshes_of(parts, instances) {
            if self.known.insert(Arc::as_ptr(mesh)) {
                self.faces += worth(mesh);
            }
        }
        self
    }
}

/// No scene is worth more than this, and it is quick to know.
fn most_worth(parts: &BTreeMap<String, Arc<CachedPart>>, instances: &BTreeMap<String, Copies>) -> usize {
    2 * meshes_of(parts, instances).map(|mesh| mesh.faces.len()).sum::<usize>()
}

fn meshes_of<'a>(parts: &'a BTreeMap<String, Arc<CachedPart>>, instances: &'a BTreeMap<String, Copies>) -> impl Iterator<Item = &'a Arc<PolyMesh>> {
    parts.values().map(|part| &part.mesh).chain(instances.values().filter_map(|copies| copies.first()).map(|copy| &copy.mesh))
}

/// Full transactional savepoint for `eval_script`, isolated from `undo_stack` and `snapshots`
/// so in-script `undo()`, `rollback()`, and `checkpoint()` cannot corrupt error recovery.
#[derive(Debug, Clone)]
pub struct SceneTransaction {
    pre_snapshot: Arc<SceneSnapshot>,
    pre_revision: u64,
    pre_warnings: Vec<String>,
    pre_notes: Vec<String>,
    pre_sections: Vec<SectionObservation>,
    history: Box<SceneHistory>,
}

/// Structured cross-section record emitted into [`Observation::sections`] by `section(...)`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SectionObservation {
    pub part: String,
    #[serde(flatten)]
    pub report: crate::spatial::SectionReport,
}

/// Achieved radial chord deviation for one circular feature when `chord_tol` is set (#880).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChordFeatureReport {
    pub part: String,
    pub kind: String,
    pub radius: f64,
    pub target_tol: f64,
    pub achieved_dev: f64,
    pub met: bool,
}

/// The parts of a scene as they were. The scene shares them, so it costs no copy of a mesh.
#[derive(Debug, Clone)]
pub struct PartStates {
    parts: BTreeMap<String, Arc<CachedPart>>,
    motions: HashMap<String, Motion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Observation {
    /// Whether the scene is accepted. Without strict it always is, and `warnings` says what is no solid.
    pub ok: bool,
    /// True if this session has accepted a known perturbed Boolean. False is not an exactness proof.
    #[serde(default)]
    pub boolean_approximate: bool,
    pub elapsed_ms: f64,
    pub parts: BTreeMap<String, MeshInvariants>,
    pub diff: String,
    pub warnings: Vec<String>,
    /// Structured cross-section reports recorded during this evaluation (omitted from JSON when empty).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sections: Vec<SectionObservation>,
    /// Achieved per-feature radial chord deviation bounds when a chord error budget is active (#880).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub chord_features: Vec<ChordFeatureReport>,
    pub text: String,
}

#[derive(Debug, Clone, Default)]
struct SceneMeta {
    part_groups: HashMap<String, String>,
    group_pivots: HashMap<String, Pivot>,
    group_frames: Arc<crate::import::GroupFrames>,
    scalars: BTreeMap<String, f64>,
    consumed_operands: BTreeSet<String>,
    fs_import_roots: Option<Box<[std::path::PathBuf]>>,
    file_reads: Option<Arc<FileReads>>,
    script_dir: Option<std::path::PathBuf>,
    section_reports: Vec<SectionObservation>,
    chord_tol: Option<f64>,
    chord_cap_exceeded: bool,
    cameras: Vec<SceneCamera>,
    lights: Vec<SceneLight>,
    joints: Joints,
    /// How the scene moves with time, when it does
    timeline: Option<Arc<Timeline>>,
}

#[derive(Debug, Clone)]
pub struct Scene {
    parts: BTreeMap<String, Arc<CachedPart>>,
    instances: BTreeMap<String, Copies>,
    /// Live part names in assignment order, newest last.
    part_order: Vec<String>,
    /// Boxed auxiliary metadata to keep `Scene` compact in enums (`LoadedGeometry` / `LoadedCadInput`).
    meta: Box<SceneMeta>,
    history: Box<SceneHistory>,
    op_counter: u32,
    revision: u64,
    last_rendered_rev: u64,
    last_exported_rev: u64,
    /// Length unit of model coordinates (default metre); declared/converted by unit-aware exporters.
    pub unit: Unit,
    /// glTF export defaults (pivot, auto-smooth), set by `pivot(...)` / `smooth(...)` statements or CLI flags.
    pub export_settings: ExportSettings,
    pub strict_manifold: bool,
    // Conservative scene-wide provenance, restored with undo and checkpoints.
    boolean_approximate: bool,
    pub allow_fs_import: bool,
    pub fs_import_root: Option<std::path::PathBuf>,
    pub max_faces_per_part: usize,
    /// In all parts together. What `inst()` copies counts once.
    pub max_faces: usize,
    /// In the scene and in what it can go back to
    pub max_session_faces: usize,
    /// The scene of before, while a transaction changes it
    before: Option<Arc<SceneSnapshot>>,
    pub max_statements: usize,
    /// The attached files, by the name that `load("name")` reads. The copies of a scene share the
    /// bytes of each one.
    ///
    /// [`Scene::insert_asset`] adds a file or replaces it, and takes the bytes as they are: write
    /// `scene.insert_asset(name, bytes)` for `scene.assets.insert(name, bytes)`.
    pub assets: BTreeMap<String, FileBytes>,
    pub query_notes: Vec<String>,
    pub eval_warnings: Vec<String>,
    /// Persistent seam-wrinkle hints recorded by uncreased `subsurf()` for `lint()` (#764).
    pub subsurf_seam_warnings: Vec<String>,
    op_cache: Option<Arc<Mutex<OpCache>>>,
    proofs: Arc<Mutex<Proofs>>,
}

/// A part that is a smaller share of a scene than this is cheaper to make than to count with the others: 200,000 faces.
const LARGE_SHARE: usize = 40;
/// No shell overlaps another, and no face crosses another.
const ALL_CLEAR: (Option<OverlapCheck>, Option<OverlapCheck>) = (Some(OverlapCheck::Clear), Some(OverlapCheck::Clear));

impl Default for Scene {
    fn default() -> Self {
        Self::new()
    }
}

impl Scene {
    pub fn new() -> Self {
        Self {
            parts: BTreeMap::new(),
            instances: BTreeMap::new(),
            part_order: Vec::new(),
            meta: Box::new(SceneMeta::default()),
            history: Box::new(SceneHistory::default()),
            op_counter: 0,
            revision: 0,
            last_rendered_rev: u64::MAX,
            last_exported_rev: u64::MAX,
            unit: Unit::default(),
            export_settings: ExportSettings::default(),
            strict_manifold: false,
            boolean_approximate: false,
            allow_fs_import: true,
            fs_import_root: None,
            max_faces_per_part: limits().faces,
            max_faces: limits().scene_faces(),
            max_session_faces: limits().session_faces(),
            before: None,
            max_statements: 4_096,
            assets: BTreeMap::new(),
            query_notes: Vec::new(),
            eval_warnings: Vec::new(),
            subsurf_seam_warnings: Vec::new(),
            op_cache: None,
            proofs: Arc::default(),
        }
    }

    /// Active geometric chord error budget (in model units) for circular features, if any (#880).
    pub fn chord_tol(&self) -> Option<f64> {
        self.meta.chord_tol
    }

    /// Set or clear the geometric chord error budget (in model units) for circular features (#880).
    pub fn set_chord_tol(&mut self, tol: Option<f64>) {
        self.meta.chord_tol = tol;
        self.meta.chord_cap_exceeded = false;
    }

    /// Record that a circular primitive hit the hard segment cap while attempting to satisfy `chord_tol`.
    pub fn record_chord_cap_exceeded(&mut self, msg: String) {
        self.meta.chord_cap_exceeded = true;
        self.push_warning(msg);
    }

    /// Measure achieved radial chord deviation `R - min_edge_midpoint_radius` on every cylindrical
    /// feature across all live parts when `chord_tol` is active.
    fn compute_chord_feature_reports(&self) -> Vec<ChordFeatureReport> {
        let Some(tol) = self.meta.chord_tol else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for (name, cached) in &self.parts {
            let mesh = cached.mesh.as_ref();
            if mesh.surfaces.is_empty() || mesh.faces.is_empty() {
                continue;
            }
            let diag = mesh.aabb().size().len().max(1e-9);
            let merge_tol = (1e-4 * diag).max(1e-7);
            let groups = alchemesh_geometry::cylinders::group_cylinder_faces(mesh, &|_| true, merge_tol);
            for alchemesh_geometry::cylinders::CylinderFaces { surf, same_sense, faces } in groups {
                let crate::analytic::AnalyticSurface::Cylinder {
                    origin,
                    axis,
                    radius,
                    ..
                } = surf
                else {
                    continue;
                };
                let u = axis.normalized();
                let mut inner_r = radius;
                let mut found_edge = false;
                for &fi in &faces {
                    let fv = &mesh.faces[fi].verts;
                    for i in 0..fv.len() {
                        let p0 = mesh.verts[fv[i]];
                        let p1 = mesh.verts[fv[(i + 1) % fv.len()]];
                        if (p1.dot(u) - p0.dot(u)).abs() <= 1e-4 * diag {
                            let mid = (p0 + p1) * 0.5;
                            let d = mid - origin;
                            let mr = (d - u * d.dot(u)).len();
                            if mr > 1e-9 && mr < inner_r {
                                inner_r = mr;
                                found_edge = true;
                            }
                        }
                    }
                }
                if !found_edge {
                    continue;
                }
                let achieved_dev = (radius - inner_r).max(0.0);
                let met = achieved_dev <= tol + 1e-9;
                out.push(ChordFeatureReport {
                    part: name.clone(),
                    kind: if same_sense {
                        "shaft".into()
                    } else {
                        "bore".into()
                    },
                    radius,
                    target_tol: tol,
                    achieved_dev,
                    met,
                });
            }
        }
        out
    }

    /// Monotonic revision counter bumped whenever scene geometry, units, or rollback/undo state mutates.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// Change the model unit as a standalone, undoable edit.
    pub fn set_unit(&mut self, unit: Unit) {
        if self.unit != unit {
            self.push_undo();
            self.unit = unit;
            self.revision += 1;
        }
    }

    /// Record that the current scene revision has been visually rendered (e.g. PNG preview).
    pub fn mark_rendered(&mut self) {
        self.last_rendered_rev = self.revision;
    }

    /// Record that the current scene revision has been exported (e.g. GLB/STEP/3MF/STL/OBJ/SVG/BLEND).
    pub fn mark_exported(&mut self) {
        self.last_exported_rev = self.revision;
    }

    /// Revision number of the most recent recorded render, if any.
    pub fn last_rendered_revision(&self) -> Option<u64> {
        (self.last_rendered_rev != u64::MAX).then_some(self.last_rendered_rev)
    }

    /// Revision number of the most recent recorded export, if any.
    pub fn last_exported_revision(&self) -> Option<u64> {
        (self.last_exported_rev != u64::MAX).then_some(self.last_exported_rev)
    }

    /// True if a render was previously recorded and the scene has mutated since then.
    pub fn is_stale_since_render(&self) -> bool {
        self.last_rendered_revision()
            .is_some_and(|r| r < self.revision)
    }

    /// True if an export was previously recorded and the scene has mutated since then.
    pub fn is_stale_since_export(&self) -> bool {
        self.last_exported_revision()
            .is_some_and(|r| r < self.revision)
    }

    /// Configure multiple allowed root directories for filesystem imports (`load()`/`import()`).
    pub fn set_fs_import_roots(&mut self, roots: Vec<std::path::PathBuf>) {
        self.meta.fs_import_roots = if roots.is_empty() {
            None
        } else {
            Some(roots.into_boxed_slice())
        };
    }

    /// Additional allowed root directories for filesystem imports.
    pub fn fs_import_roots(&self) -> &[std::path::PathBuf] {
        self.meta.fs_import_roots.as_deref().unwrap_or(&[])
    }

    /// Compact verification/export freshness summary for agents and supervising Watchers.
    /// When `only_if_stale` is true, returns `None` unless the scene mutated after a prior render or export.
    pub fn sync_status(&self, only_if_stale: bool) -> Option<String> {
        let stale_r = self.is_stale_since_render();
        let stale_e = self.is_stale_since_export();
        if only_if_stale && !stale_r && !stale_e {
            return None;
        }
        let fmt_slot = |label: &str, rev: Option<u64>| match rev {
            None => format!("{label}=none"),
            Some(r) if r == self.revision => format!("{label}=r{r}(ok)"),
            Some(r) => format!("{label}=r{r}(stale)"),
        };
        Some(format!(
            "sync: rev=r{} {} {}",
            self.revision,
            fmt_slot("render", self.last_rendered_revision()),
            fmt_slot("export", self.last_exported_revision()),
        ))
    }

    /// Persist a scalar variable on the scene (participates in transactional checkpoints, rollbacks, and undo).
    pub fn set_scalar(&mut self, name: impl Into<String>, val: f64) {
        self.meta.scalars.insert(name.into(), val);
    }

    /// Look up a persisted scalar variable on the scene.
    pub fn get_scalar(&self, name: &str) -> Option<f64> {
        self.meta.scalars.get(name).copied()
    }

    /// Borrow all persisted scalar variables on the scene.
    pub fn scalars(&self) -> &BTreeMap<String, f64> {
        &self.meta.scalars
    }

    /// Remove all persisted scalar variables from the scene.
    pub fn clear_scalars(&mut self) {
        self.meta.scalars.clear();
    }

    /// Attach an in-memory binary asset (e.g. `.glb`, `.obj`, `.stl`) for zero-disk `load("name")` in servers/WASM.
    /// The scene keeps every file that it is given. A name that it has gets the new bytes, and the copies
    /// of the scene keep the old ones.
    pub fn insert_asset(&mut self, name: impl Into<String>, bytes: Vec<u8>) {
        self.assets.insert(name.into(), Arc::new(bytes));
    }

    fn attached(&self, key: &str) -> Option<&FileBytes> {
        let bytes = self.assets.get(key)?;
        if let Some(reads) = &self.meta.file_reads {
            reads.count_attached();
        }
        Some(bytes)
    }

    /// Load a mesh from attached in-memory assets or (if `allow_fs_import`) from disk,
    /// with an optional explicit `yup` override of the axis of the file.
    pub fn load_asset_mesh_with_opts(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
    ) -> Result<PolyMesh, String> {
        self.load_asset_mesh_with_warnings(path_or_key, yup, &mut GlbImportWarnings::default())
    }

    /// Load a mesh and report discarded GLB texture features.
    pub fn load_asset_mesh_with_warnings(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
        warnings: &mut GlbImportWarnings,
    ) -> Result<PolyMesh, String> {
        self.load_drawing_mesh_with_warnings(path_or_key, yup, None, warnings)
    }

    /// Like [`Scene::load_asset_mesh_with_warnings`], with a say in how an `.svg` is read. With
    /// `colors`, each color is in its place and a shape covers what is under it. Without, a shape
    /// inside another one is its hole. `None` is as without, and reads in colors what fails so.
    pub fn load_drawing_mesh_with_warnings(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
        colors: Option<bool>,
        warnings: &mut GlbImportWarnings,
    ) -> Result<PolyMesh, String> {
        let mut loaded = self.read_asset(path_or_key, yup, false, colors)?;
        *warnings = std::mem::take(&mut loaded.warnings);
        loaded.into_mesh()
    }

    /// Load a shape as `load()` does, with the text about what the file has and the shape does not. A session
    /// keeps the result of an attached file by its bytes, so other bytes under the same name are read.
    pub fn load_shape(&self, path_or_key: &str, yup: Option<bool>, colors: Option<bool>) -> Result<(PolyMesh, Option<String>), String> {
        let key = self.file_key(path_or_key, yup, colors);
        if let Some(hit) = key.as_ref().and_then(|key| self.lock_op_cache()?.get(key)) {
            return Ok((hit.mesh, hit.notes.into_iter().next()));
        }
        let mut warnings = GlbImportWarnings::default();
        let mesh = self.load_drawing_mesh_with_warnings(path_or_key, yup, colors, &mut warnings)?;
        warnings.offer_clips();
        let said = warnings.message();
        if let Some((key, mut cache)) = key.zip(self.lock_op_cache()) {
            cache.put(key, (&mesh, None, (None, None)), said.as_slice(), 0);
        }
        Ok((mesh, said))
    }

    /// All that the shape of an attached file depends on. A file from the disk has no key, because it can
    /// change and nobody says so.
    fn file_key(&self, name: &str, yup: Option<bool>, colors: Option<bool>) -> Option<OpKey> {
        self.op_cache.as_ref()?;
        let bytes = self.attached(name)?;
        let mut key = OpKeyBuilder::default();
        key.text("load");
        key.bytes(Path::new(name).extension().map_or(&b"glb"[..], |ext| ext.as_encoded_bytes()));
        let said = |choice: Option<bool>| choice.map_or(2, u64::from);
        for word in [said(yup), said(colors), self.unit as u64] {
            key.word(word);
        }
        key.bytes(bytes);
        // The reader numbers its own pieces from one, whatever this scene did before. Zero is no operation.
        key.op_id(0);
        key.finish(0)
    }

    /// Load the parts of an attached asset or a file, in the active scene unit. A `.blend` file goes
    /// through a local Blender, which `load()` never starts.
    pub fn load_asset_parts(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
    ) -> Result<Vec<(String, PolyMesh)>, String> {
        self.load_asset_parts_with_warnings(path_or_key, yup, &mut GlbImportWarnings::default())
    }

    /// Like [`Scene::load_asset_parts`], and report what the parts do not keep from the file.
    pub fn load_asset_parts_with_warnings(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
        warnings: &mut GlbImportWarnings,
    ) -> Result<Vec<(String, PolyMesh)>, String> {
        let loaded = self.read_asset(path_or_key, yup, true, None)?;
        *warnings = loaded.warnings;
        if loaded.parts.is_empty() {
            return Err("file contained no meshes".into());
        }
        Ok(loaded.parts.into_iter().map(|(name, _, mesh)| (name, mesh)).collect())
    }

    /// Read an attached asset or a file. One that declares its unit keeps its real size in the active
    /// scene unit. The others (.obj, .stl, .ply, ...) are read directly in model units, matching their
    /// export.
    fn read_asset(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
        split: bool,
        colors: Option<bool>,
    ) -> Result<Loaded, String> {
        let attached = self.attached(path_or_key);
        // An attached asset may have a bare key. It is a GLB then.
        let ext = Path::new(path_or_key).extension().and_then(|s| s.to_str());
        let mut ext = ext.unwrap_or(if attached.is_some() { "glb" } else { "" });
        let resolved;
        let mut roots = Vec::new();
        let (bytes, dir) = match attached {
            Some(bytes) => (Cow::Borrowed(bytes.as_slice()), None),
            None => {
                resolved = self.resolve_import_path(path_or_key)?;
                // A root that does not exist holds no file, as in `resolve_import_path`.
                roots.extend(self.fs_import_root.iter().chain(self.fs_import_roots()).filter_map(|r| r.canonicalize().ok()));
                let blender = Format::find(ext).and_then(|f| f.plugin().blender.as_ref()?.read);
                let bytes = if let Some(read) = blender.filter(|_| split) {
                    ext = "glb";
                    read(&resolved)?
                } else if ext.eq_ignore_ascii_case("glb") {
                    crate::import::read_glb_file(&resolved)?
                } else {
                    std::fs::read(&resolved)
                        .map_err(|e| format!("read {}: {e}", resolved.display()))?
                };
                (Cow::Owned(bytes), resolved.parent())
            }
        };
        let folder = dir.map(|dir| Folder { dir, roots: &roots });
        let mut loaded = read_format(&bytes, ext, folder, yup, split, colors)?;
        if let Some(src_unit) = loaded.unit {
            let scale = src_unit.meters_per_unit() / self.unit.meters_per_unit();
            if (scale - 1.0).abs() > 1e-12 {
                for (_, _, mesh) in &mut loaded.parts {
                    mesh.scale(Vec3::new(scale, scale, scale));
                }
            }
        }
        Ok(loaded)
    }

    /// The bytes of a `.glb`, shared with the scene when it is attached.
    pub(crate) fn glb_of(&self, path: &str) -> Result<FileBytes, String> {
        let ext = Path::new(path).extension().and_then(|ext| ext.to_str());
        let attached = self.attached(path);
        if !ext.map_or(attached.is_some(), |ext| ext.eq_ignore_ascii_case("glb")) {
            return Err("clip= is for a .glb".into());
        }
        let file = match attached {
            Some(file) => Arc::clone(file),
            None => Arc::new(crate::import::read_glb_file(&self.resolve_import_path(path)?)?),
        };
        crate::limits::check_file_size("GLB", &file)?;
        Ok(file)
    }

    /// Set the base directory used to resolve relative `include(...)` paths.
    pub fn set_script_dir(&mut self, dir: Option<std::path::PathBuf>) {
        self.meta.script_dir = dir;
    }

    /// Return the base directory used to resolve relative `include(...)` paths, if any.
    pub fn script_dir(&self) -> Option<&Path> {
        self.meta.script_dir.as_deref()
    }

    /// Load a `.alchemesh` include file's UTF-8 source from in-memory `assets` or (when
    /// `allow_fs_import` is enabled) from disk, enforcing `fs_import_root`/`fs_import_roots`
    /// confinement and a 2 MiB size cap. Returns `(source_text, canonical_key, next_base_dir)`.
    pub fn load_include_text(
        &self,
        path_or_key: &str,
        base_dir: Option<&Path>,
    ) -> Result<(String, String, Option<std::path::PathBuf>), String> {
        const MAX_INCLUDE_BYTES: u64 = 2 * 1024 * 1024;
        if let Some(bytes) = self.attached(path_or_key) {
            if bytes.len() as u64 > MAX_INCLUDE_BYTES {
                return Err(format!(
                    "include '{path_or_key}' exceeds maximum size ({MAX_INCLUDE_BYTES} bytes)"
                ));
            }
            let text = std::str::from_utf8(bytes)
                .map_err(|e| format!("include '{path_or_key}' is not valid UTF-8: {e}"))?;
            let next_dir = Path::new(path_or_key)
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
                .map(Path::to_path_buf);
            return Ok((text.to_string(), format!("asset:{path_or_key}"), next_dir));
        }
        if let Some(dir) = base_dir.or(self.meta.script_dir.as_deref()) {
            let joined_key = dir.join(path_or_key);
            if let Some(key_str) = joined_key.to_str() {
                if let Some(bytes) = self.attached(key_str) {
                    if bytes.len() as u64 > MAX_INCLUDE_BYTES {
                        return Err(format!(
                            "include '{path_or_key}' exceeds maximum size ({MAX_INCLUDE_BYTES} bytes)"
                        ));
                    }
                    let text = std::str::from_utf8(bytes)
                        .map_err(|e| format!("include '{path_or_key}' is not valid UTF-8: {e}"))?;
                    let next_dir = joined_key
                        .parent()
                        .filter(|p| !p.as_os_str().is_empty())
                        .map(Path::to_path_buf);
                    return Ok((text.to_string(), format!("asset:{key_str}"), next_dir));
                }
            }
        }
        let raw_path = Path::new(path_or_key);
        let candidate = if raw_path.is_relative() {
            if let Some(dir) = base_dir.or(self.meta.script_dir.as_deref()) {
                dir.join(raw_path)
            } else {
                raw_path.to_path_buf()
            }
        } else {
            raw_path.to_path_buf()
        };
        let cand_str = candidate.to_string_lossy();
        let resolved = self.resolve_import_path(&cand_str)?;
        let meta = std::fs::metadata(&resolved)
            .map_err(|e| format!("cannot read include '{path_or_key}': {e}"))?;
        if meta.len() > MAX_INCLUDE_BYTES {
            return Err(format!(
                "include '{path_or_key}' exceeds maximum size ({MAX_INCLUDE_BYTES} bytes)"
            ));
        }
        let text = std::fs::read_to_string(&resolved)
            .map_err(|e| format!("cannot read include '{path_or_key}': {e}"))?;
        let canon = std::fs::canonicalize(&resolved).unwrap_or(resolved);
        let next_dir = canon.parent().map(Path::to_path_buf);
        let key = canon.to_string_lossy().into_owned();
        Ok((text, key, next_dir))
    }

    /// Read raw bytes from either `self.assets` or the sandboxed filesystem gate (`--no-fs` /
    /// `--root` / `--allow-import-dir`), enforcing `max_import_bytes()` (#465, #471, #386).
    /// An attached file is shared and not copied.
    pub fn read_sandboxed_asset_bytes(&self, path_or_key: &str) -> Result<FileBytes, String> {
        let max_bytes = crate::import::max_import_bytes();
        if let Some(bytes) = self.attached(path_or_key) {
            if bytes.len() > max_bytes {
                return Err(format!("asset '{path_or_key}' exceeds max size ({max_bytes} bytes)"));
            }
            return Ok(Arc::clone(bytes));
        }
        let path = self.resolve_import_path(path_or_key)?;
        use std::io::Read;
        let file = std::fs::File::open(&path)
            .map_err(|e| format!("cannot read '{}': {e}", path.display()))?;
        let mut bytes = Vec::new();
        file.take(max_bytes as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("cannot read '{}': {e}", path.display()))?;
        if bytes.len() > max_bytes {
            return Err(format!(
                "file '{}' exceeds max size ({max_bytes} bytes)",
                path.display()
            ));
        }
        Ok(Arc::new(bytes))
    }

    fn resolve_import_path(&self, path_or_key: &str) -> Result<std::path::PathBuf, String> {
        if let Some(reads) = &self.meta.file_reads {
            reads.count_disk();
        }
        let target = Path::new(path_or_key);
        if !self.allow_fs_import {
            if let Some(hint) = target
                .extension()
                .and_then(|s| s.to_str())
                .and_then(crate::import::import_route)
            {
                return Err(format!(
                    "filesystem import disabled in sandboxed mode. {hint}, then attach the GLB as an asset or load it with native alchemesh"
                ));
            }
            return Err(format!(
                "filesystem import disabled in sandboxed mode; upload '{path_or_key}' in request assets"
            ));
        }
        let extra_roots = self.fs_import_roots();
        if self.fs_import_root.is_none() && extra_roots.is_empty() {
            return Ok(target.to_owned());
        }
        let canon_file = std::fs::canonicalize(target)
            .map_err(|e| format!("cannot resolve import path '{path_or_key}': {e}"))?;
        if let Some(root) = &self.fs_import_root {
            let canon_root = std::fs::canonicalize(root)
                .map_err(|e| format!("invalid filesystem import root '{}': {e}", root.display()))?;
            if canon_file.starts_with(&canon_root) {
                return Ok(canon_file);
            }
            if extra_roots.is_empty() {
                return Err(format!(
                    "filesystem import path '{path_or_key}' escapes allowed directory '{}'",
                    root.display()
                ));
            }
        }
        for root in extra_roots {
            if let Ok(canon_root) = std::fs::canonicalize(root) {
                if canon_file.starts_with(&canon_root) {
                    return Ok(canon_file);
                }
            }
        }
        let list: Vec<String> = self
            .fs_import_root
            .iter()
            .chain(extra_roots.iter())
            .map(|r| r.display().to_string())
            .collect();
        Err(format!(
            "filesystem import path '{path_or_key}' is outside the allowed --root folder(s): {}",
            list.join(", ")
        ))
    }

    /// Read a GLB as named, static CAD parts. Positions use the current scene's unit.
    pub fn load_glb_parts(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
    ) -> Result<Vec<(String, PolyMesh)>, String> {
        self.load_glb_parts_with_warnings(path_or_key, yup, &mut GlbImportWarnings::default())
    }

    /// Read static parts and report discarded GLB texture features.
    pub fn load_glb_parts_with_warnings(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
        warnings: &mut GlbImportWarnings,
    ) -> Result<Vec<(String, PolyMesh)>, String> {
        Ok(self
            .read_scene_parts(path_or_key, yup, None, warnings)?
            .into_iter()
            .map(|(name, _, mesh)| (name, mesh))
            .collect())
    }

    /// Like [`Scene::load_glb_parts`], plus each part's group path from its ancestor nodes
    /// (see [`crate::import::read_glb_parts_with_groups`]).
    pub fn load_glb_parts_with_groups(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
    ) -> Result<Vec<(String, String, PolyMesh)>, String> {
        self.read_scene_parts(path_or_key, yup, None, &mut GlbImportWarnings::default())
    }

    fn glb_source(&self, path: &str) -> Result<std::borrow::Cow<'_, [u8]>, String> {
        if let Some(bytes) = self.attached(path) {
            return Ok(std::borrow::Cow::Borrowed(bytes));
        }
        crate::import::read_glb_file(&self.resolve_import_path(path)?).map(std::borrow::Cow::Owned)
    }

    fn read_scene_parts(
        &self,
        path_or_key: &str,
        yup: Option<bool>,
        frames: Option<&mut crate::import::GroupFrames>,
        warnings: &mut GlbImportWarnings,
    ) -> Result<Vec<(String, String, PolyMesh)>, String> {
        let bytes = self.glb_source(path_or_key)?;
        let mut parts = crate::import::read_glb_geometry(&bytes, yup, true, frames, warnings)?;
        let scale = 1.0 / self.unit.meters_per_unit();
        if scale != 1.0 {
            for (_, _, mesh) in &mut parts {
                mesh.scale(Vec3::new(scale, scale, scale));
            }
        }
        Ok(parts)
    }

    /// Place a GLB scene atomically. Optionally retain named rigid parent frames
    /// for scene export, while keeping all editable geometry in world space.
    pub fn import_glb_scene(
        &mut self,
        path: &str,
        yup: Option<bool>,
        keep_frames: bool,
    ) -> Result<Vec<String>, SceneError> {
        self.import_glb_scene_with_warnings(
            path,
            yup,
            keep_frames,
            &mut GlbImportWarnings::default(),
        )
    }

    /// Place a GLB scene and report discarded texture features.
    pub fn import_glb_scene_with_warnings(
        &mut self,
        path: &str,
        yup: Option<bool>,
        keep_frames: bool,
        warnings: &mut GlbImportWarnings,
    ) -> Result<Vec<String>, SceneError> {
        let mut frames = crate::import::GroupFrames::new();
        let parts = self
            .read_scene_parts(path, yup, keep_frames.then_some(&mut frames), warnings)
            .map_err(SceneError::OpFailed)?;
        for frame in frames.values_mut() {
            for t in &mut frame.translation {
                *t /= self.unit.meters_per_unit();
            }
        }
        // Report the first conflicting path in alphabetical order, even when several parents moved.
        let conflicts = frames.iter().filter_map(|(path, frame)| {
            self.meta.group_frames.get(path).is_some_and(|old| old != frame).then_some(path)
        });
        if let Some(path) = conflicts.min() {
            return Err(SceneError::OpFailed(format!("conflicting group frame '{path}'")));
        }
        let tx = self.begin_transaction();
        let mut names = Vec::with_capacity(parts.len());
        for (part, group, mesh) in parts {
            let placed = self.set_part(part.clone(), mesh).and_then(|_| {
                if !group.is_empty() || self.part_group(&part).is_some() {
                    self.set_part_group(&part, &group)?;
                }
                Ok(())
            });
            if let Err(err) = placed {
                self.abort_transaction(tx);
                return Err(err);
            }
            // A baked reload owns its incoming paths. Forget only imported
            // frames and their overrides, leaving plain authored groups alone.
            if !keep_frames && !self.meta.group_frames.is_empty() {
                let mut ancestor = Some(group.as_str());
                while let Some(path) = ancestor {
                    if Arc::make_mut(&mut self.meta.group_frames).remove(path).is_some() {
                        self.meta.group_pivots.remove(path);
                    }
                    ancestor = path.rsplit_once('/').map(|(parent, _)| parent);
                }
            }
            names.push(part);
        }
        if !frames.is_empty() {
            Arc::make_mut(&mut self.meta.group_frames).extend(frames);
        }
        Ok(names)
    }

    /// Load a mesh from attached in-memory assets or (if `allow_fs_import`) from disk.
    pub fn load_asset_mesh(&self, path_or_key: &str) -> Result<PolyMesh, String> {
        self.load_asset_mesh_with_opts(path_or_key, None)
    }

    pub fn push_note(&mut self, note: impl Into<String>) {
        self.query_notes.push(note.into());
    }

    /// Record a `section(...)` query result both as a text note and as a structured JSON entry.
    pub fn push_section(&mut self, part: impl Into<String>, report: crate::spatial::SectionReport) {
        let part = part.into();
        self.query_notes.push(report.summary(&part));
        self.meta
            .section_reports
            .push(SectionObservation { part, report });
    }

    pub fn take_notes(&mut self) -> Vec<String> {
        self.meta.section_reports.clear();
        std::mem::take(&mut self.query_notes)
    }

    pub fn push_warning(&mut self, warn: impl Into<String>) {
        self.eval_warnings.push(warn.into());
    }

    pub fn take_warnings(&mut self) -> Vec<String> {
        std::mem::take(&mut self.eval_warnings)
    }

    /// Undo and rollback restore this flag with the corresponding geometry.
    pub fn require_unperturbed_session(&self) -> Result<(), SceneError> {
        if self.strict_manifold && self.boolean_approximate {
            return Err(SceneError::InvariantViolation {
                part: "scene".into(),
                reason: format!(
                    "{BOOLEAN_APPROXIMATE_CODE}: scene history contains a shifted Boolean. Undo it, restore a clean checkpoint or reset the scene."
                ),
            });
        }
        Ok(())
    }

    // A suppressed sliver leaves no shifted geometry. Keep the normal empty-result checks.
    fn check_boolean_nudges(
        &self,
        part: &str,
        operand_pair: Option<&str>,
        events: &[ToolNudge],
    ) -> Result<(), SceneError> {
        if self.strict_manifold && events.iter().any(|e| e.kind.perturbs_result()) {
            if let Some(mut reason) = tool_nudge_warning(events) {
                if let Some(pair) = operand_pair {
                    reason.push_str(&format!(" [operands: {pair}]"));
                }
                return Err(SceneError::InvariantViolation {
                    part: part.into(),
                    reason,
                });
            }
        }
        Ok(())
    }

    /// Called within the language transaction. The caller rolls back on error.
    #[doc(hidden)]
    pub fn accept_boolean_nudges(
        &mut self,
        context: &str,
        part: &str,
        events: &[ToolNudge],
    ) -> Result<(), SceneError> {
        self.accept_boolean_nudges_with_operands(context, part, None, events)
    }

    /// Like [`Self::accept_boolean_nudges`], also annotating the failing operand pair.
    #[doc(hidden)]
    pub fn accept_boolean_nudges_with_operands(
        &mut self,
        context: &str,
        part: &str,
        operand_pair: Option<&str>,
        events: &[ToolNudge],
    ) -> Result<(), SceneError> {
        self.check_boolean_nudges(part, operand_pair, events)?;
        self.publish_boolean_nudges(context, operand_pair, events);
        Ok(())
    }

    fn publish_boolean_nudges(
        &mut self,
        context: &str,
        operand_pair: Option<&str>,
        events: &[ToolNudge],
    ) {
        if events.is_empty() {
            return;
        }
        if events.iter().any(|e| e.kind.perturbs_result()) {
            self.boolean_approximate = true;
            if let Some(mut message) = tool_nudge_warning(events) {
                if let Some(pair) = operand_pair {
                    message.push_str(&format!(" [operands: {pair}]"));
                }
                self.push_warning(format!("{context}: {message}"));
            }
        } else {
            self.push_warning(format!(
                "{context}: Boolean retry discarded a thin sliver and returned an empty result (thin-result suppressions={})",
                events.len()
            ));
        }
    }

    fn set_reported_part(
        &mut self,
        target: &str,
        mesh: PolyMesh,
        certs: Option<(bool, bool)>,
        events: &[ToolNudge],
    ) -> Result<MeshInvariants, SceneError> {
        self.set_reported_part_with_operands(target, None, mesh, certs, events)
    }

    fn set_reported_part_with_operands(
        &mut self,
        target: &str,
        operand_pair: Option<&str>,
        mesh: PolyMesh,
        certs: Option<(bool, bool)>,
        events: &[ToolNudge],
    ) -> Result<MeshInvariants, SceneError> {
        // Direct Scene calls may have no surrounding transaction.
        self.check_boolean_nudges(target, operand_pair, events)?;
        let inv = self.set_part_certified(target, mesh, certs)?;
        self.publish_boolean_nudges(target, operand_pair, events);
        Ok(inv)
    }

    pub fn clearance(
        &self,
        a: &str,
        b: &str,
    ) -> Result<crate::spatial::ClearanceReport, SceneError> {
        let ma = self.get_part(a)?;
        let mb = self.get_part(b)?;
        Ok(crate::spatial::clearance(ma, mb))
    }

    /// Opt-in coaxial analytic clearance between two named parts, falling back to mesh clearance
    /// when no coaxial analytic bore/shaft pair exists.
    pub fn clearance_analytic(
        &self,
        a: &str,
        b: &str,
    ) -> Result<crate::spatial::AnalyticClearanceReport, SceneError> {
        let ma = self.get_part(a)?;
        let mb = self.get_part(b)?;
        Ok(crate::spatial::clearance_analytic(ma, mb))
    }

    pub fn section_z(
        &self,
        part: &str,
        z: f64,
    ) -> Result<crate::spatial::SectionReport, SceneError> {
        let m = self.get_part(part)?;
        Ok(crate::spatial::section_z(m, z))
    }

    /// Return lazily compiled, cached geometric features for a named part (or the latest part if `None`).
    pub fn features(&self, part: Option<&str>) -> Result<(&str, &MeshFeatures), SceneError> {
        let target = match part {
            Some(name) if !name.is_empty() => name,
            _ => self.last_part_name().ok_or(SceneError::EmptyScene)?,
        };
        let (key, entry) = self
            .parts
            .get_key_value(target)
            .ok_or_else(|| SceneError::UnknownPart(target.to_string(), self.part_list_str()))?;
        Ok((key.as_str(), entry.features()))
    }

    /// Return geometric features for a named part or lightweight instance node (e.g. `"s_0"`),
    /// or the latest named part if `None` (#809).
    pub fn features_owned(&self, part: Option<&str>) -> Result<(String, MeshFeatures), SceneError> {
        if let Some(name) = part.filter(|s| !s.is_empty()) {
            if let Some((key, entry)) = self.parts.get_key_value(name) {
                return Ok((key.clone(), entry.features().clone()));
            }
            if let Some(mesh) = self.resolve_instance_mesh(name) {
                return Ok((
                    name.to_string(),
                    crate::features::extract_features(&mesh),
                ));
            }
            return Err(SceneError::UnknownPart(
                name.to_string(),
                self.part_list_str(),
            ));
        }
        let (key, feats) = self.features(None)?;
        Ok((key.to_string(), feats.clone()))
    }

    pub fn render_preview(
        &self,
        path: &Path,
        part_opt: Option<&str>,
        size: usize,
    ) -> Result<(), SceneError> {
        let mesh = self.merged_mesh(part_opt)?;
        crate::render::render_quad_png(&mesh, path, size).map_err(SceneError::OpFailed)
    }

    pub fn render_preview_view(
        &self,
        path: &Path,
        part_opt: Option<&str>,
        size: usize,
        view: &str,
    ) -> Result<(), SceneError> {
        let mesh = self.merged_mesh(part_opt)?;
        crate::render::render_view_png(&mesh, path, size, view).map_err(SceneError::OpFailed)
    }

    /// Render a 2x2 studio quad preview PNG of ALL named parts in the scene combined.
    pub fn render_preview_scene(&self, path: &Path, size: usize) -> Result<(), SceneError> {
        let mesh = self.merged_scene_mesh()?;
        crate::render::render_quad_png(&mesh, path, size).map_err(SceneError::OpFailed)
    }

    /// Render a named view (`quad|front|back|right|left|top|iso`) of ALL named parts in the scene combined.
    pub fn render_preview_scene_view(
        &self,
        path: &Path,
        size: usize,
        view: &str,
    ) -> Result<(), SceneError> {
        let mesh = self.merged_scene_mesh()?;
        crate::render::render_view_png(&mesh, path, size, view).map_err(SceneError::OpFailed)
    }

    /// Render a named view with explicit [`crate::render::RenderMode`] to a PNG file.
    /// Render a named view with explicit [`crate::render::PreviewOptions`] to a PNG file.
    pub fn render_preview_view_with_options(
        &self,
        path: &Path,
        part_opt: Option<&str>,
        size: usize,
        view: &str,
        mut opts: crate::render::PreviewOptions,
    ) -> Result<(), SceneError> {
        let mesh = self.merged_mesh(part_opt)?;
        if opts.unit_label.is_none() {
            opts.unit_label = Some(self.unit.symbol());
        }
        crate::render::render_view_png_file_with_options(&mesh, path, size, view, opts)
            .map_err(SceneError::OpFailed)
    }

    /// Render a named view of ALL named parts with explicit [`crate::render::PreviewOptions`] to a PNG file.
    pub fn render_preview_scene_view_with_options(
        &self,
        path: &Path,
        size: usize,
        view: &str,
        mut opts: crate::render::PreviewOptions,
    ) -> Result<(), SceneError> {
        let mesh = self.merged_scene_mesh()?;
        if opts.unit_label.is_none() {
            opts.unit_label = Some(self.unit.symbol());
        }
        crate::render::render_view_png_file_with_options(&mesh, path, size, view, opts)
            .map_err(SceneError::OpFailed)
    }

    /// Render a named view with explicit [`crate::render::RenderMode`] to a PNG file.
    pub fn render_preview_view_with_mode(
        &self,
        path: &Path,
        part_opt: Option<&str>,
        size: usize,
        view: &str,
        mode: crate::render::RenderMode,
    ) -> Result<(), SceneError> {
        self.render_preview_view_with_options(
            path,
            part_opt,
            size,
            view,
            crate::render::PreviewOptions {
                mode,
                ..Default::default()
            },
        )
    }

    /// Render a named view of ALL named parts with explicit [`crate::render::RenderMode`] to a PNG file.
    pub fn render_preview_scene_view_with_mode(
        &self,
        path: &Path,
        size: usize,
        view: &str,
        mode: crate::render::RenderMode,
    ) -> Result<(), SceneError> {
        self.render_preview_scene_view_with_options(
            path,
            size,
            view,
            crate::render::PreviewOptions {
                mode,
                ..Default::default()
            },
        )
    }

    /// Render a named view with explicit [`crate::render::RenderMode`] to PNG bytes.
    pub fn render_preview_view_bytes_with_mode(
        &self,
        part_opt: Option<&str>,
        size: usize,
        view: &str,
        mode: crate::render::RenderMode,
    ) -> Result<Vec<u8>, SceneError> {
        let mesh = self.merged_mesh(part_opt)?;
        let opts = crate::render::PreviewOptions {
            mode,
            unit_label: Some(self.unit.symbol()),
            ..Default::default()
        };
        crate::render::render_view_png_with_options(&mesh, size, view, opts)
            .map_err(SceneError::OpFailed)
    }

    /// Render a named view of ALL named parts with explicit [`crate::render::RenderMode`] to PNG bytes.
    pub fn render_preview_scene_view_bytes_with_mode(
        &self,
        size: usize,
        view: &str,
        mode: crate::render::RenderMode,
    ) -> Result<Vec<u8>, SceneError> {
        let mesh = self.merged_scene_mesh()?;
        let opts = crate::render::PreviewOptions {
            mode,
            unit_label: Some(self.unit.symbol()),
            ..Default::default()
        };
        crate::render::render_view_png_with_options(&mesh, size, view, opts)
            .map_err(SceneError::OpFailed)
    }

    /// Render a named view (`quad|front|back|right|left|top|iso`) of a single part (or last modified part) to PNG bytes.
    pub fn render_preview_view_bytes(
        &self,
        part_opt: Option<&str>,
        size: usize,
        view: &str,
    ) -> Result<Vec<u8>, SceneError> {
        let mesh = self.merged_mesh(part_opt)?;
        crate::render::render_view_png_bytes(&mesh, size, view).map_err(SceneError::OpFailed)
    }

    /// Render a 2x2 studio quad preview PNG of ALL named parts in the scene directly to in-memory bytes.
    pub fn render_preview_scene_bytes(&self, size: usize) -> Result<Vec<u8>, SceneError> {
        let mesh = self.merged_scene_mesh()?;
        crate::render::render_quad_png_bytes(&mesh, size).map_err(SceneError::OpFailed)
    }

    /// Render a named view (`quad|front|back|right|left|top|iso`) of ALL named parts in the scene to PNG bytes.
    pub fn render_preview_scene_view_bytes(
        &self,
        size: usize,
        view: &str,
    ) -> Result<Vec<u8>, SceneError> {
        let mesh = self.merged_scene_mesh()?;
        crate::render::render_view_png_bytes(&mesh, size, view).map_err(SceneError::OpFailed)
    }

    /// Export a vector PDF 1.4 blueprint of a single part (or last modified part) (#338).
    pub fn export_blueprint_pdf_with_options(
        &self,
        path: &Path,
        part_opt: Option<&str>,
        opts: &crate::render::BlueprintOptions,
    ) -> Result<(), SceneError> {
        let title = part_opt
            .or_else(|| self.last_part_name())
            .unwrap_or("alchemesh_part");
        let mesh = self.merged_mesh(part_opt)?;
        crate::render::write_blueprint_pdf_with_options(&mesh, title, path, self.unit, opts)
            .map_err(SceneError::OpFailed)
    }

    /// Export a vector PDF 1.4 blueprint of ALL named parts in the scene (#338).
    pub fn export_blueprint_pdf_scene_with_options(
        &self,
        path: &Path,
        opts: &crate::render::BlueprintOptions,
    ) -> Result<(), SceneError> {
        let mesh = self.merged_scene_mesh()?;
        crate::render::write_blueprint_pdf_with_options(
            &mesh,
            "alchemesh_scene",
            path,
            self.unit,
            opts,
        )
        .map_err(SceneError::OpFailed)
    }

    pub fn export_blueprint_svg(
        &self,
        path: &Path,
        part_opt: Option<&str>,
    ) -> Result<(), SceneError> {
        self.export_blueprint_svg_with_options(
            path,
            part_opt,
            &crate::render::BlueprintOptions::default(),
        )
    }

    /// Export a 1200x900 engineering SVG blueprint of a single part with opt-in callout options.
    pub fn export_blueprint_svg_with_options(
        &self,
        path: &Path,
        part_opt: Option<&str>,
        opts: &crate::render::BlueprintOptions,
    ) -> Result<(), SceneError> {
        let mesh = self.merged_mesh(part_opt)?;
        let title = part_opt
            .or_else(|| self.last_part_name())
            .unwrap_or("alchemesh_part");
        crate::render::write_blueprint_svg_with_options(&mesh, title, path, self.unit, opts)
            .map_err(SceneError::OpFailed)
    }

    /// Export a 1200x900 engineering SVG blueprint of ALL named parts in the scene combined.
    pub fn export_blueprint_svg_scene(&self, path: &Path) -> Result<(), SceneError> {
        self.export_blueprint_svg_scene_with_options(
            path,
            &crate::render::BlueprintOptions::default(),
        )
    }

    /// Export a 1200x900 engineering SVG blueprint of ALL named parts with opt-in callout options.
    pub fn export_blueprint_svg_scene_with_options(
        &self,
        path: &Path,
        opts: &crate::render::BlueprintOptions,
    ) -> Result<(), SceneError> {
        let mesh = self.merged_scene_mesh()?;
        crate::render::write_blueprint_svg_with_options(
            &mesh,
            "alchemesh_scene",
            path,
            self.unit,
            opts,
        )
        .map_err(SceneError::OpFailed)
    }

    /// Render a 1200x900 engineering SVG blueprint of ALL named parts in the scene as a String.
    pub fn export_blueprint_svg_scene_string(&self) -> Result<String, SceneError> {
        self.export_blueprint_svg_scene_string_with_options(
            &crate::render::BlueprintOptions::default(),
        )
    }

    /// Render a 1200x900 engineering SVG blueprint of ALL named parts as a String with opt-in callout options.
    pub fn export_blueprint_svg_scene_string_with_options(
        &self,
        opts: &crate::render::BlueprintOptions,
    ) -> Result<String, SceneError> {
        let mesh = self.merged_scene_mesh()?;
        crate::render::render_blueprint_svg_string_with_options(
            &mesh,
            "alchemesh_scene",
            self.unit,
            opts,
        )
        .map_err(SceneError::OpFailed)
    }

    /// Export `mesh` (typically from [`Scene::merged_mesh`]) to in-memory bytes by extension,
    /// using this scene's model unit.
    pub fn export_mesh_bytes(&self, mesh: &PolyMesh, ext: &str) -> Result<Vec<u8>, String> {
        self.require_unperturbed_session()
            .map_err(|e| e.to_string())?;
        let clean = ext.trim_start_matches('.');
        if clean.eq_ignore_ascii_case("gltf") {
            let glb =
                crate::export_opts::export_mesh_bytes_opts(mesh, "glb", &self.glb_options(true))?;
            let glb = self.mark_approximate_glb(glb)?;
            return crate::export::glb_to_gltf_bytes(&glb);
        }
        let bytes = crate::export_opts::export_mesh_bytes_opts(mesh, ext, &self.glb_options(true))?;
        if clean.eq_ignore_ascii_case("glb") {
            self.mark_approximate_glb(bytes)
        } else {
            Ok(bytes)
        }
    }

    /// Add a glTF 2.0 scene camera (#472).
    pub fn add_camera(&mut self, cam: SceneCamera) {
        self.meta.cameras.push(cam);
    }

    /// Add a glTF 2.0 `KHR_lights_punctual` scene light (#472).
    pub fn add_light(&mut self, light: SceneLight) {
        self.meta.lights.push(light);
    }

    /// Cameras attached to this scene.
    pub fn cameras(&self) -> &[SceneCamera] {
        &self.meta.cameras
    }

    /// Punctual lights attached to this scene.
    pub fn lights(&self) -> &[SceneLight] {
        &self.meta.lights
    }

    // Attach scene-level provenance (`boolean_approximate`) plus any scripted cameras
    // and `KHR_lights_punctual` lights (#472) to an exported GLB.
    fn mark_approximate_glb(&self, bytes: Vec<u8>) -> Result<Vec<u8>, String> {
        if !self.boolean_approximate
            && self.meta.cameras.is_empty()
            && self.meta.lights.is_empty()
        {
            return Ok(bytes);
        }
        let mpu = self.unit.meters_per_unit();
        crate::export_opts::patch_glb_json(&bytes, |root| {
            if self.boolean_approximate {
                root["asset"]["extras"]["boolean_approximate"] = serde_json::Value::Bool(true);
            }
            let mut extra_node_indices: Vec<usize> = Vec::new();
            if !self.meta.cameras.is_empty() {
                let cams_arr = root
                    .as_object_mut()
                    .and_then(|o| {
                        o.entry("cameras")
                            .or_insert_with(|| serde_json::Value::Array(Vec::new()))
                            .as_array_mut()
                    });
                let mut cam_indices = Vec::new();
                if let Some(arr) = cams_arr {
                    for cam in &self.meta.cameras {
                        let idx = arr.len();
                        let mut persp = object(&mut [("yfov", cam.fov_deg.to_radians().into()), ("znear", (cam.znear * mpu).max(1e-4).into())]);
                        if let Some(zf) = cam.zfar {
                            persp["zfar"] = (zf * mpu).max(0.1).into();
                        }
                        arr.push(object(&mut [("name", cam.name.as_str().into()), ("type", "perspective".into()), ("perspective", persp)]));
                        cam_indices.push((idx, cam));
                    }
                }
                if let Some(nodes) = root.get_mut("nodes").and_then(|v| v.as_array_mut()) {
                    for (cam_idx, cam) in cam_indices {
                        let p = to_yup(cam.eye) * mpu;
                        let q = look_quat_yup(cam.eye, cam.target, cam.up);
                        let nidx = nodes.len();
                        nodes.push(object(&mut [
                            ("name", cam.name.as_str().into()),
                            ("camera", cam_idx.into()),
                            ("translation", [p.x, p.y, p.z].into()),
                            ("rotation", q.into()),
                        ]));
                        extra_node_indices.push(nidx);
                    }
                }
            }
            if !self.meta.lights.is_empty() {
                let mut light_defs = Vec::with_capacity(self.meta.lights.len());
                for lt in &self.meta.lights {
                    let mut entry = object(&mut [
                        ("name", lt.name.as_str().into()),
                        ("type", lt.kind.as_str().into()),
                        ("color", lt.color.map(|c| crate::export::srgb_to_linear(c as f32)).into()),
                        ("intensity", lt.intensity.into()),
                    ]);
                    if lt.kind == SceneLightKind::Spot {
                        entry["spot"] = object(&mut [
                            ("innerConeAngle", lt.inner_cone_deg.to_radians().into()),
                            ("outerConeAngle", lt.outer_cone_deg.to_radians().into()),
                        ]);
                    }
                    light_defs.push(entry);
                }
                if let Some(obj) = root.as_object_mut() {
                    let exts = obj
                        .entry("extensions")
                        .or_insert_with(|| object(&mut []));
                    exts["KHR_lights_punctual"] = object(&mut [("lights", light_defs.into())]);
                    let used = obj
                        .entry("extensionsUsed")
                        .or_insert_with(|| serde_json::Value::Array(Vec::new()));
                    if let Some(arr) = used.as_array_mut() {
                        if !arr.iter().any(|v| v.as_str() == Some("KHR_lights_punctual")) {
                            arr.push("KHR_lights_punctual".into());
                        }
                    }
                }
                if let Some(nodes) = root.get_mut("nodes").and_then(|v| v.as_array_mut()) {
                    for (lidx, lt) in self.meta.lights.iter().enumerate() {
                        let p = to_yup(lt.pos) * mpu;
                        let q = look_quat_yup(lt.pos, lt.target, Vec3::Z);
                        let nidx = nodes.len();
                        nodes.push(object(&mut [
                            ("name", lt.name.as_str().into()),
                            ("translation", [p.x, p.y, p.z].into()),
                            ("rotation", q.into()),
                            ("extensions", object(&mut [("KHR_lights_punctual", object(&mut [("light", lidx.into())]))])),
                        ]));
                        extra_node_indices.push(nidx);
                    }
                }
            }
            if !extra_node_indices.is_empty() {
                if let Some(scene_nodes) = root
                    .get_mut("scenes")
                    .and_then(|v| v.get_mut(0))
                    .and_then(|s| s.get_mut("nodes"))
                    .and_then(|n| n.as_array_mut())
                {
                    for nidx in extra_node_indices {
                        scene_nodes.push(nidx.into());
                    }
                }
            }
        })
    }

    /// Per-node glTF `extras`: the part's validity and size (in model units), its export pivot, and any
    /// attached local OBB `decal_anchors`, so downstream renderers and QA steps can consume them directly.
    fn node_extras(
        &self,
        local_mesh: &PolyMesh,
        inv: &MeshInvariants,
        yup: bool,
    ) -> serde_json::Value {
        let mut alchemesh_meta = object(&mut [
            ("watertight", inv.watertight.into()),
            ("non_manifold_edges", inv.non_manifold_edges.into()),
            ("components", inv.components.into()),
            ("tris", inv.tris.into()),
            ("size", inv.size.into()),
            ("pivot", local_mesh.pivot.unwrap_or(self.export_settings.pivot).label().into()),
        ]);
        if !local_mesh.decal_anchors().is_empty() {
            let mpu = self.unit.meters_per_unit();
            let list: Vec<serde_json::Value> = local_mesh
                .decal_anchors()
                .iter()
                .map(|a| a.to_gltf_json(yup, mpu, None))
                .collect();
            alchemesh_meta["decal_anchors"] = serde_json::Value::Array(list);
        }
        object(&mut [("alchemesh", alchemesh_meta)])
    }

    /// glTF writer options for this scene: model unit plus the scene's export settings.
    pub fn glb_options(&self, yup: bool) -> GlbOptions {
        GlbOptions::new(yup, self.unit).with_settings(self.export_settings)
    }

    /// Export the selected named part, lightweight instance node (e.g. `"s_0"`), or last modified
    /// part as GLB, preserving its name. A scene with only instances is exported as a merged mesh.
    pub fn export_part_glb_bytes(&self, part: Option<&str>) -> Result<Vec<u8>, SceneError> {
        self.require_unperturbed_session()?;
        if let Some(name) = part.or_else(|| self.last_part_name()) {
            let instance;
            let mesh = match self.parts.get(name) {
                Some(entry) => Some(&*entry.mesh),
                None => {
                    instance = self.resolve_instance_mesh(name);
                    instance.as_ref()
                }
            };
            if let Some(mesh) = mesh {
                if mesh.faces.is_empty() {
                    return Err(SceneError::OpFailed(NO_FACES.into()));
                }
                // A file that moves has nodes and clips, which only a scene has.
                if recording_of(mesh).is_some() {
                    let mut others = Vec::new();
                    for node in self.placed_nodes() {
                        if node.name != name {
                            others.push(node.name);
                        }
                    }
                    return self.without(&others)?.export_scene_glb_bytes(true);
                }
                return write_glb_bytes_opts_named(mesh, &self.glb_options(true), name)
                    .and_then(|bytes| self.mark_approximate_glb(bytes))
                    .map_err(SceneError::OpFailed);
            }
            return Err(SceneError::UnknownPart(
                name.to_string(),
                self.part_list_str(),
            ));
        }
        let mesh = self.merged_scene_mesh()?;
        self.export_mesh_bytes(&mesh, "glb")
            .map_err(SceneError::OpFailed)
    }

    /// Every part, with its group.
    pub(crate) fn shown_parts(&self) -> impl Iterator<Item = (&str, Option<&str>, &Arc<PolyMesh>)> {
        self.parts.iter().map(|(name, entry)| (name.as_str(), self.part_group(name), &entry.mesh))
    }

    /// The copies that `inst(...)` made, by the name of their set.
    pub(crate) fn shown_copies(&self) -> impl Iterator<Item = (&str, &[SceneInstance])> {
        self.instances.iter().map(|(set, copies)| (set.as_str(), copies.as_slice()))
    }

    /// The set of copies that has this name or that a copy of this name is in: the `name=` of its
    /// `inst(...)`, or the name of the part.
    pub fn set_of_copy(&self, name: &str) -> Option<&str> {
        self.shown_copies().find(|(set, copies)| *set == name || copies.iter().any(|copy| copy.name == name)).map(|(set, _)| set)
    }

    /// Export ALL named scene parts and lightweight instances as a hierarchical glTF 2.0 `.glb`
    /// with automatic O(V) structural/geometric deduplication.
    pub fn export_scene_glb_bytes(&self, yup: bool) -> Result<Vec<u8>, SceneError> {
        let opts = GlbSceneOptions {
            yup,
            ..Default::default()
        };
        self.export_scene_glb_bytes_with_options(opts)
    }

    /// Export ALL named scene parts and lightweight instances with explicit `GlbSceneOptions`
    /// (including opt-in `EXT_mesh_gpu_instancing` via the quantized `int4` packaging policy).
    pub fn export_scene_glb_bytes_with_options(
        &self,
        opts: GlbSceneOptions,
    ) -> Result<Vec<u8>, SceneError> {
        self.require_unperturbed_session()?;
        self.require_faces()?;
        // Each part is written relative to its pivot (its own, else the scene default) and its node
        // is moved there, so world placement is unchanged. Instances keep their prototype's origin.
        let settings = self.settings_of_file();
        let people = self.people_at_rest(&settings);
        let files = self.placed_files(opts.yup);
        // They have their own meshes, so the scene has only a node for each.
        let mut empty = PolyMesh::new();
        empty.recording = Some(Arc::new(()));
        let empty = Arc::new(empty);
        let prepared: Vec<(Arc<PolyMesh>, crate::math::Vec3)> = self
            .parts
            .values()
            .enumerate()
            .map(|(at, entry)| match people.get(&Arc::as_ptr(&entry.mesh)) {
                _ if files.iter().any(|file| file.at == at) => (Arc::clone(&empty), Vec3::ZERO),
                Some(rest) => (Arc::clone(&rest.mesh), Vec3::ZERO),
                None => crate::export_opts::prepare_part(&entry.mesh, &settings),
            })
            .collect();
        let mut nodes: Vec<SceneExportNode<'_>> = Vec::with_capacity(
            self.parts.len() + self.total_instance_count(),
        );
        for (name, (mesh, pivot)) in self.parts.keys().zip(&prepared) {
            nodes.push(SceneExportNode {
                name: name.as_str(),
                group: self.meta.part_groups.get(name).map(String::as_str),
                mesh,
                trs: Trs::from_translation(*pivot),
            });
        }
        for inst_list in self.instances.values() {
            for inst in inst_list.iter() {
                nodes.push(SceneExportNode {
                    name: inst.name.as_str(),
                    group: inst.group.as_deref(),
                    mesh: people.get(&Arc::as_ptr(&inst.mesh)).map_or(&inst.mesh, |rest| &rest.mesh),
                    trs: inst.trs,
                });
            }
        }
        for file in &files {
            (nodes[file.at].mesh, nodes[file.at].trs) = (&empty, file.trs);
        }
        // Deduplication re-derives each node's transform from a shared prototype, which would move
        // the node origin off the pivot that was asked for, so a scene that uses pivots keeps one
        // mesh per part. Explicit `inst(...)` instances still share their prototype.
        let mut opts = opts;
        if self.export_settings.pivot != crate::mesh::Pivot::Origin
            || self
                .parts
                .values()
                .any(|e| e.mesh.pivot.is_some() || !e.mesh.decal_anchors().is_empty())
            || !people.is_empty()
            || !files.is_empty()
        {
            opts.deduplicate = false;
        }
        if self.timeline().is_some() {
            // What moves needs a node of its own.
            opts.gpu_instancing = false;
            opts.preserve_node_names = true;
        }
        let glb = crate::export::write_grouped_scene_glb(
            &nodes,
            self.unit,
            opts,
            &self.group_transforms(),
        )
        .map_err(SceneError::OpFailed)?;
        let extras: Vec<(&str, serde_json::Value)> = self
            .parts
            .iter()
            .zip(&prepared)
            .map(|((name, entry), (prep_mesh, _))| {
                (
                    name.as_str(),
                    self.node_extras(prep_mesh, &entry.inv, opts.yup),
                )
            })
            .collect();
        let mpu = self.unit.meters_per_unit();
        let asset_decals: Vec<serde_json::Value> = self
            .parts
            .iter()
            .flat_map(|(name, entry)| {
                entry
                    .mesh
                    .decal_anchors()
                    .iter()
                    .map(move |a| a.to_gltf_json(opts.yup, mpu, Some(name.as_str())))
            })
            .collect();
        crate::export_opts::add_glb_provenance_with_decals(&glb, self.unit, &extras, &asset_decals)
            .and_then(|bytes| self.mark_approximate_glb(bytes))
            .and_then(|bytes| self.add_motion(bytes, opts.yup, &people, &files))
            .map_err(SceneError::OpFailed)
    }

    /// How a file has the parts. In one that moves they have their origin at their center, unless somebody chose
    /// another place: between two moments the origin goes straight and the part turns around it, so a wheel
    /// with its origin far away would shake on its axle.
    fn settings_of_file(&self) -> ExportSettings {
        let mut settings = self.export_settings;
        if self.timeline().is_some() && settings.pivot == crate::mesh::Pivot::Origin {
            settings.pivot = crate::mesh::Pivot::Center;
        }
        settings
    }

    /// The bodies of the people who move, before any pose, by the mesh that the scene has of them.
    fn people_at_rest(&self, settings: &ExportSettings) -> HashMap<*const PolyMesh, AtRest> {
        let mut people = HashMap::new();
        let Some(timeline) = self.timeline() else { return people };
        for node in self.placed_nodes() {
            if people.contains_key(&Arc::as_ptr(node.mesh)) {
                continue;
            }
            let Some((skin, place)) = timeline.person(node.mesh) else { continue };
            let still = ExportSettings { pivot: crate::mesh::Pivot::Origin, ..*settings };
            let mut mesh = skin.mesh_at(node.mesh, &place, None);
            mesh.pivot = None;
            let (mesh, _) = crate::export_opts::prepare_part(&Arc::new(mesh), &still);
            people.insert(Arc::as_ptr(node.mesh), AtRest { skin: Arc::clone(skin), place, mesh });
        }
        people
    }

    /// The files that move, with where a node has to carry them.
    fn placed_files(&self, yup: bool) -> Vec<Cast<'_>> {
        let out = crate::person::to_file(&Trs::IDENTITY, yup, self.unit.meters_per_unit());
        let mut files = Vec::new();
        for (at, node) in self.placed_nodes().enumerate() {
            let Some((recording, place)) = recording_of(node.mesh) else { continue };
            // A node takes a point from the axes of the file to the same axes, so what the file has goes there first.
            let (trs, inner) = split(&after(&motion_of(&node.trs), &after(&place, &out)));
            files.push(Cast { at, trs, recording, mesh: node.mesh, inner: inner.map(|rotation| Trs { rotation, ..Trs::IDENTITY }.to_gltf_space(yup, 1.0).rotation) });
        }
        files
    }

    /// The same file with the movement of the scene in it.
    fn add_motion(&self, glb: Vec<u8>, yup: bool, people: &HashMap<*const PolyMesh, AtRest>, files: &[Cast<'_>]) -> Result<Vec<u8>, String> {
        let Some(timeline) = self.timeline() else { return Ok(glb) };
        if timeline.near.is_some() {
            return Err("the scene knows only one second of its motion. Run the whole script first".to_string());
        }
        let scale = self.unit.meters_per_unit();
        let groups = self.group_transforms();
        // A file has the nodes with a mesh in the order of the scene, between the ones of the groups.
        let with_mesh = |nodes: &[serde_json::Value]| -> Vec<usize> { (0..nodes.len()).filter(|at| nodes[*at].get("mesh").is_some()).collect() };
        let mut bones = Vec::new();
        let mut carriers = crate::fasthash::FastMap::default();
        let mut glb = glb;
        if !people.is_empty() {
            let mut performers = Vec::new();
            crate::export_opts::patch_glb_json(&glb, |root| {
                let nodes = root["nodes"].as_array().map_or(&[][..], Vec::as_slice);
                for (at, node) in with_mesh(nodes).into_iter().zip(self.placed_nodes()) {
                    let Some(AtRest { skin, place, mesh }) = people.get(&Arc::as_ptr(node.mesh)) else { continue };
                    performers.push(Performer { node: at, skin: Arc::clone(skin), place: *place, world: node.trs, mesh: Arc::clone(mesh) });
                }
            })?;
            let (with_people, nodes) = crate::export_skin::add_people(&glb, &performers, yup, scale, &mut bones)?;
            glb = with_people;
            carriers.extend(performers.iter().map(|person| person.node).zip(nodes));
        }
        let mut nodes_of_files = Vec::new();
        let glb = crate::export_motion::add_animation(&glb, timeline, &mut |nodes| {
            // Only they have the word and no mesh. A part that is empty has no node at all.
            nodes_of_files = (0..nodes.len()).filter(|at| nodes[*at].get("mesh").is_some_and(serde_json::Value::is_null)).collect();
            let mut tracks = crate::export_motion::Tracks { people: std::mem::take(&mut bones), nodes: Vec::new() };
            for (at, (node, track)) in with_mesh(nodes).into_iter().zip(self.nodes_in_time()) {
                let Some(track) = track else { continue };
                if nodes[at]["name"] != node.name {
                    return Err(format!("the glTF file has no node for '{}'", node.name));
                }
                let parent = node.group.and_then(|group| groups.get(group)).copied().unwrap_or(Trs::IDENTITY);
                // The skin of a person goes with the bones, wherever its own node is.
                let (at, parent) = carriers.get(&at).map_or((at, parent), |carrier| (*carrier, Trs::IDENTITY));
                let places = crate::export_motion::places(&nodes[at], track, &parent.to_gltf_space(yup, scale), yup, scale);
                tracks.nodes.push((at, places.ok_or_else(|| {
                    format!("'{}' would lean in a glTF file, which has no place for that. Give the same size in every axis", node.name)
                })?));
            }
            for (at, node) in nodes.iter().enumerate() {
                let Some(camera) = node["camera"].as_u64().filter(|_| !timeline.cameras.is_empty()) else { continue };
                let place = |now: &Vec<SceneCamera>| {
                    let now = now.get(camera as usize)?;
                    Some(Trs {
                        translation: (to_yup(now.eye) * scale).to_array(),
                        rotation: look_quat_yup(now.eye, now.target, now.up),
                        scale: [1.0; 3],
                    })
                };
                tracks.nodes.push((at, timeline.cameras.iter().map_while(place).collect()));
            }
            Ok(tracks)
        })?;
        if files.is_empty() {
            return Ok(glb);
        }
        crate::export_clips::add_files(&glb, files, &nodes_of_files, timeline.seconds)
    }

    /// Iterate named parts followed by lightweight instances, including each world placement.
    pub fn placed_nodes(&self) -> impl Iterator<Item = SceneExportNode<'_>> {
        let parts = self.parts.iter().map(|(name, entry)| SceneExportNode {
            name,
            group: self.part_group(name),
            mesh: &entry.mesh,
            trs: Trs::IDENTITY,
        });
        let instances = self
            .instances
            .values()
            .flat_map(|copies| copies.iter())
            .map(|inst| SceneExportNode {
                name: &inst.name,
                group: inst.group.as_deref(),
                mesh: &inst.mesh,
                trs: inst.trs,
            });
        parts.chain(instances)
    }

    /// The scene without these parts and copies, by the names of [`Self::placed_nodes`]. What was made from one
    /// of them stays as it is: a hole that it cut, or its copies.
    pub fn without(&self, names: &[&str]) -> Result<Cow<'_, Self>, SceneError> {
        if names.is_empty() {
            return Ok(Cow::Borrowed(self));
        }
        if let Some(name) = names.iter().find(|name| self.placed_nodes().all(|node| node.name != **name)) {
            return Err(SceneError::UnknownPart((*name).to_string(), self.part_list_str()));
        }
        let is_kept = |name: &str| !names.contains(&name);
        let mut rest = self.clone();
        rest.parts.retain(|name, _| is_kept(name));
        rest.part_order.retain(|name| is_kept(name));
        rest.instances.retain(|_, copies| {
            if copies.iter().any(|copy| !is_kept(&copy.name)) {
                Arc::make_mut(copies).retain(|copy| is_kept(&copy.name));
            }
            !copies.is_empty()
        });
        Ok(Cow::Owned(rest))
    }

    /// Build a new scene of named meshes by mapping every placed vertex in world space.
    /// Instances become independent parts. Groups and the selected named part are preserved.
    pub fn map_world_vertices(&self, map: impl Fn(Vec3) -> Vec3) -> Self {
        let mut out = Self::new();
        // Coordinate changes preserve face counts. Open meshes must remain available for diagnostics.
        out.strict_manifold = false;
        out.max_faces_per_part = 0;
        out.max_faces = usize::MAX;
        out.allow_fs_import = self.allow_fs_import;
        out.fs_import_root = self.fs_import_root.clone();
        out.meta.fs_import_roots = self.meta.fs_import_roots.clone();
        out.meta.script_dir = self.meta.script_dir.clone();
        out.max_statements = self.max_statements;
        out.assets = self.assets.clone();
        out.query_notes = self.query_notes.clone();
        out.eval_warnings = self.eval_warnings.clone();
        out.boolean_approximate = self.boolean_approximate;
        out.unit = self.unit;
        // As for part pivots, keep explicit world points and resolve bounds on the mapped geometry.
        out.meta.group_pivots = self.meta.group_pivots.clone();
        out.meta.group_frames = Arc::clone(&self.meta.group_frames);

        for node in self.placed_nodes() {
            let mut mesh = node.world_mesh().into_owned();
            for point in &mut mesh.verts {
                *point = map(*point);
            }
            // An instance's generated name can coincide with an existing named part.
            let mut name = node.name.to_owned();
            let mut suffix = 2;
            while out.parts.contains_key(&name) {
                name = format!("{}_{suffix}", node.name);
                suffix += 1;
            }
            if let Some(group) = node.group {
                out.meta.part_groups.insert(name.clone(), group.to_owned());
            }
            out.set_part(name, mesh)
                .expect("face budget and strict manifold checks are disabled");
        }
        // Keep converted instances as fallbacks behind the original named parts.
        out.part_order.retain(|name| !self.parts.contains_key(name));
        out.part_order.extend_from_slice(&self.part_order);
        out.strict_manifold = self.strict_manifold;
        out.max_faces_per_part = self.max_faces_per_part;
        out.max_faces = self.max_faces;
        out
    }

    /// Refuse a scene that would leave a file without geometry.
    pub(crate) fn require_faces(&self) -> Result<(), SceneError> {
        if self.placed_nodes().next().is_none() {
            return Err(SceneError::EmptyScene);
        }
        if self.placed_nodes().all(|node| node.mesh.faces.is_empty()) {
            return Err(SceneError::OpFailed(NO_FACES.into()));
        }
        Ok(())
    }

    /// Collect every named scene part and transformed lightweight instance for multi-object export.
    pub(crate) fn collect_scene_meshes(
        &self,
    ) -> Result<Vec<(String, std::borrow::Cow<'_, PolyMesh>)>, SceneError> {
        if self.parts.is_empty() && self.instances.is_empty() {
            return Err(SceneError::EmptyScene);
        }
        Ok(self
            .placed_nodes()
            .map(|node| (node.name.to_owned(), node.world_mesh()))
            .collect())
    }

    /// Export ALL named scene parts and lightweight instances to in-memory bytes, in any format that
    /// can be written without Blender.
    pub fn export_scene_bytes(&self, ext: &str) -> Result<Vec<u8>, SceneError> {
        self.require_unperturbed_session()?;
        let Some((format, write)) = Format::find(ext)
            .and_then(|format| Some((format, format.plugin().write_scene?)))
        else {
            // This message has always named `.svg` last.
            let mut supported = List::Scene.names::<{ List::Scene.len() }>();
            supported.sort_shared_by_key(|name| *name == "svg");
            return Err(SceneError::OpFailed(unsupported_export_extension(
                "scene export",
                ext,
                &supported,
            )));
        };
        self.check_room_to_write(format)?;
        write(&SceneInput::new(
            self,
            format.is_yup_by_default(),
            &ConvertOptions::default(),
        )?)
    }

    /// A web module has 4 GB. A GLB of the largest scene fits there, and the other formats take three times as much
    /// for a face. Running out would end the session.
    fn check_room_to_write(&self, format: Format) -> Result<(), SceneError> {
        const MOST: usize = crate::limits::USUAL.faces;
        let faces = self.faces_without("");
        if cfg!(target_arch = "wasm32") && faces > MOST && !matches!(format, Format::Glb) {
            return Err(SceneError::OpFailed(format!(
                "the scene has {faces} faces, and a .{} file with more than {MOST} does not fit in the memory of the web module. Write a .glb, or one part at a time",
                format.extensions()[0]
            )));
        }
        Ok(())
    }

    /// Export all named scene parts as a multi-part scene file, in any of
    /// [`Format::EXPORT_EXTENSIONS`].
    #[cfg(not(target_arch = "wasm32"))]
    pub fn export_scene_path(&self, path: &Path) -> Result<usize, SceneError> {
        self.require_unperturbed_session()?;
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
        let plugin = Format::find(ext).map(Format::plugin);
        if let Some(blender) = plugin.and_then(|p| p.blender.as_ref()) {
            let glb = self.export_scene_glb_bytes(true)?;
            (blender.write)(&glb, path).map_err(SceneError::OpFailed)?;
            return Ok(std::fs::metadata(path).map_or(0, |m| m.len() as usize));
        }
        if plugin.is_none_or(|p| p.write_scene.is_none()) {
            return Err(SceneError::OpFailed(unsupported_export_extension(
                "scene export",
                ext,
                &crate::export::file_extensions(true),
            )));
        }
        let bytes = self.export_scene_bytes(ext)?;
        std::fs::write(path, &bytes).map_err(|e| SceneError::OpFailed(e.to_string()))?;
        Ok(bytes.len())
    }

    pub fn part_names(&self) -> Vec<String> {
        self.parts.keys().cloned().collect()
    }

    fn part_list_str(&self) -> String {
        if !self.parts.is_empty() {
            return self.part_names().join(", ");
        }
        let total_inst = self.total_instance_count();
        if total_inst == 0 {
            return "none".into();
        }
        const MAX_SHOWN: usize = 8;
        let mut names: Vec<&str> = Vec::with_capacity(total_inst.min(MAX_SHOWN));
        'outer: for members in self.instances.values() {
            for inst in members.iter() {
                if names.len() >= MAX_SHOWN {
                    break 'outer;
                }
                names.push(inst.name.as_str());
            }
        }
        if total_inst > names.len() {
            format!("none; instances: {}, ... ({total_inst} total)", names.join(", "))
        } else {
            format!("none; instances: {}", names.join(", "))
        }
    }

    /// Resolve a single lightweight instance by its exported/lint node name (e.g. `"s_0"`),
    /// returning its world-space transformed `PolyMesh` (#809).
    pub fn resolve_instance_mesh(&self, name: &str) -> Option<PolyMesh> {
        let set = self.instance_set_with_node(name)?;
        let members = self.instances.get(set)?;
        let inst = members.iter().find(|m| m.name == name)?;
        Some(inst.trs.transform_mesh(&inst.mesh))
    }

    /// When an implicit export (`part == None && !scene`) keeps only `last_part_name()` and drops
    /// other visible named parts or lightweight instances, returns
    /// `Some((exported_part, omitted_sample, total_omitted))`.
    /// Returns `None` for single-object scenes and instance-only scenes (#808).
    pub fn implicit_single_export_omitted(&self) -> Option<(&str, Vec<String>, usize)> {
        let last = self.last_part_name()?;
        const MAX_NAMES: usize = 6;
        let mut omitted: Vec<String> = Vec::new();
        let mut total_omitted = 0usize;
        for name in self.parts.keys() {
            if name != last {
                total_omitted += 1;
                if omitted.len() < MAX_NAMES {
                    omitted.push(name.clone());
                }
            }
        }
        for members in self.instances.values() {
            for inst in members.iter() {
                total_omitted += 1;
                if omitted.len() < MAX_NAMES {
                    omitted.push(inst.name.clone());
                }
            }
        }
        (total_omitted > 0).then_some((last, omitted, total_omitted))
    }

    /// The mesh of a part, if there is one. For a question: [`Scene::get_part`] writes a message with the names of
    /// all the parts when there is none.
    pub fn find_part(&self, name: &str) -> Option<&Arc<PolyMesh>> {
        self.parts.get(name).map(|entry| &entry.mesh)
    }

    pub fn get_part(&self, name: &str) -> Result<&Arc<PolyMesh>, SceneError> {
        self.find_part(name).ok_or_else(|| SceneError::UnknownPart(name.to_string(), self.part_list_str()))
    }

    /// Return cached `MeshInvariants` for a named part without recomputing.
    pub fn get_invariants(&self, name: &str) -> Result<&MeshInvariants, SceneError> {
        self.parts
            .get(name)
            .map(|entry| &entry.inv)
            .ok_or_else(|| SceneError::UnknownPart(name.to_string(), self.part_list_str()))
    }

    /// Return `MeshInvariants` for a named part or lightweight instance node (`"s_0"`, #809).
    pub fn get_invariants_or_instance(&self, name: &str) -> Result<MeshInvariants, SceneError> {
        if let Some(entry) = self.parts.get(name) {
            return Ok(entry.inv.clone());
        }
        if let Some(mesh) = self.resolve_instance_mesh(name) {
            return Ok(MeshInvariants::compute(&mesh));
        }
        Err(SceneError::UnknownPart(
            name.to_string(),
            self.part_list_str(),
        ))
    }

    /// Every named part as it is now, to pass to [`Scene::observe`] after a change.
    pub fn part_states(&self) -> PartStates {
        PartStates {
            parts: self.parts.clone(),
            motions: self.pose().part_motions(),
        }
    }

    fn capture_snapshot(&self) -> SceneSnapshot {
        SceneSnapshot {
            boolean_approximate: self.boolean_approximate,
            parts: self.parts.clone(),
            part_groups: self.meta.part_groups.clone(),
            group_pivots: self.meta.group_pivots.clone(),
            group_frames: Arc::clone(&self.meta.group_frames),
            instances: self.instances.clone(),
            scalars: self.meta.scalars.clone(),
            consumed_operands: self.meta.consumed_operands.clone(),
            part_order: self.part_order.clone(),
            op_counter: self.op_counter,
            unit: self.unit,
            export_settings: self.export_settings,
            cameras: self.meta.cameras.clone(),
            lights: self.meta.lights.clone(),
            joints: self.meta.joints.clone(),
            timeline: self.meta.timeline.clone(),
        }
    }

    fn restore_snapshot(&mut self, snap: SceneSnapshot) {
        self.boolean_approximate = snap.boolean_approximate;
        self.parts = snap.parts;
        self.meta.part_groups = snap.part_groups;
        self.meta.group_pivots = snap.group_pivots;
        self.meta.group_frames = snap.group_frames;
        self.instances = snap.instances;
        self.meta.scalars = snap.scalars;
        self.meta.consumed_operands = snap.consumed_operands;
        self.part_order = snap.part_order;
        self.op_counter = snap.op_counter;
        self.unit = snap.unit;
        self.export_settings = snap.export_settings;
        self.meta.cameras = snap.cameras;
        self.meta.lights = snap.lights;
        self.meta.joints = snap.joints;
        self.meta.timeline = snap.timeline;
    }

    /// Execute `f` inside an isolated transaction: commits on `Ok`, rolls back completely on `Err`.
    pub fn with_transaction<T, E>(
        &mut self,
        f: impl FnOnce(&mut Self) -> Result<T, E>,
    ) -> Result<T, E> {
        let tx = self.begin_transaction();
        self.before = Some(Arc::clone(&tx.pre_snapshot));
        let result = f(self);
        self.before = None;
        match result {
            Ok(val) => {
                self.commit_transaction(tx);
                Ok(val)
            }
            Err(err) => {
                self.abort_transaction(tx);
                Err(err)
            }
        }
    }

    pub fn begin_transaction(&self) -> SceneTransaction {
        SceneTransaction {
            pre_snapshot: Arc::new(self.capture_snapshot()),
            pre_revision: self.revision,
            pre_warnings: self.eval_warnings.clone(),
            pre_notes: self.query_notes.clone(),
            pre_sections: self.meta.section_reports.clone(),
            history: self.history.clone(),
        }
    }

    pub fn commit_transaction(&mut self, tx: SceneTransaction) {
        // Each undo pops a snapshot and advances the revision. Compare with
        // the last state restored by undo, or the starting state for a plain eval.
        let remaining = self.history.undo_stack.len();
        let popped = tx.history.undo_stack.len().saturating_sub(remaining);
        let baseline = tx.history.undo_stack.get(remaining).and_then(scene_of).unwrap_or_else(|| Arc::clone(&tx.pre_snapshot));
        let settings_changed =
            self.unit != baseline.unit || self.export_settings != baseline.export_settings;
        let edits = self.revision - tx.pre_revision > popped as u64
            || settings_changed
            || self.meta.scalars != baseline.scalars;

        if self.revision > tx.pre_revision || settings_changed {
            self.revision = tx.pre_revision + 1;
        }
        // Queries and standalone undo calls leave no new frame. An edit
        // following an undo must still be reversible as a single eval.
        if edits {
            // A scripted rollback may already have pushed one or more frames.
            // Commit the whole eval as one edit, even when history was at capacity.
            self.history.undo_stack = tx.history.undo_stack;
            self.push_step(tx.pre_snapshot);
        }
    }

    pub fn abort_transaction(&mut self, tx: SceneTransaction) {
        self.restore_snapshot(Arc::unwrap_or_clone(tx.pre_snapshot));
        self.revision = tx.pre_revision;
        self.history = tx.history;
        self.drop_forgotten();
        self.query_notes = tx.pre_notes;
        self.meta.section_reports = tx.pre_sections;
        self.eval_warnings = tx.pre_warnings;
    }

    pub fn push_undo(&mut self) {
        let snap = self.capture_snapshot();
        self.push_step(Arc::new(snap));
    }

    fn push_step(&mut self, snap: Arc<SceneSnapshot>) {
        self.history.undo_stack.push(Arc::new(Mutex::new(Some(snap))));
        if self.history.undo_stack.len() > 64 {
            self.history.undo_stack.remove(0);
        }
        self.forget_steps(0, self.max_session_faces);
        self.drop_forgotten();
    }

    /// Empties the oldest steps until the session has at most `most` faces with `more` that come now.
    fn forget_steps(&self, more: usize, most: usize) {
        let steps = &self.history.undo_stack;
        let most_of = |scene: &SceneSnapshot| most_worth(&scene.parts, &scene.instances);
        // Together they are worth no more than when a mesh counts each time that it is there.
        let all = steps.iter().filter_map(scene_of).map(|scene| most_of(&scene)).sum::<usize>() + self.history.saved_scenes().map(most_of).sum::<usize>();
        if all + most_worth(&self.parts, &self.instances) + self.before.as_deref().map_or(0, most_of) + more <= most {
            return;
        }
        let mut count = self.kept_faces();
        for (age, step) in steps.iter().rev().enumerate() {
            let Some(scene) = scene_of(step) else { continue };
            count.add(&scene.parts, &scene.instances);
            if count.faces + more > most {
                steps[..steps.len() - age].iter().for_each(forget);
                break;
            }
        }
    }

    /// The scene, the one of before and the checkpoints
    fn kept_faces(&self) -> FaceCount {
        let mut count = FaceCount::default();
        count.add(&self.parts, &self.instances);
        for scene in self.history.saved_scenes().chain(self.before.as_deref()) {
            count.add(&scene.parts, &scene.instances);
        }
        count
    }

    fn drop_forgotten(&mut self) {
        let before = self.history.undo_stack.len();
        self.history.undo_stack.retain(|step| scene_of(step).is_some());
        self.history.has_forgotten |= self.history.undo_stack.len() < before;
    }

    /// How many steps are left, when older ones were forgotten to make room for large parts.
    pub fn steps_after_forgetting(&self) -> Option<usize> {
        self.history.has_forgotten.then_some(self.history.undo_stack.len())
    }

    pub fn checkpoint(&mut self, name: &str) {
        let scene = Arc::new(self.capture_snapshot());
        let saved = &mut self.history.snapshots;
        if let Some(at) = saved.iter().position(|(tag, _)| tag == name) {
            saved.remove(at);
        } else if saved.len() == 64 {
            saved.remove(0);
        }
        saved.push((name.to_string(), scene));
        self.history.saves += 1;
    }

    /// Tag of the most recently saved checkpoint, if any.
    pub fn latest_checkpoint_tag(&self) -> Option<&str> {
        self.history.snapshots.last().map(|(tag, _)| tag.as_str())
    }

    /// Roll back to the most recently saved checkpoint and return its tag name.
    pub fn rollback_latest(&mut self) -> Result<String, SceneError> {
        let tag = self
            .latest_checkpoint_tag()
            .map(str::to_owned)
            .ok_or(SceneError::NoCheckpoints)?;
        self.rollback(&tag)?;
        Ok(tag)
    }

    /// Saved checkpoint names in alphabetical order, for transaction diagnostics.
    pub fn checkpoint_tags(&self) -> Vec<&str> {
        let mut names: Vec<_> = self.history.snapshots.iter().map(|(tag, _)| tag.as_str()).collect();
        names.sort_shared();
        names
    }

    pub fn rollback(&mut self, name: &str) -> Result<(), SceneError> {
        let saved = &self.history.snapshots;
        let Some((_, scene)) = saved.iter().find(|(tag, _)| tag == name) else {
            let names = self.checkpoint_tags();
            let avail = if names.is_empty() {
                String::new()
            } else {
                format!(" (existing checkpoints: {})", names.join(", "))
            };
            return Err(SceneError::UnknownCheckpoint(name.to_string(), avail));
        };
        let snap = scene.as_ref().clone();
        self.push_undo();
        self.restore_snapshot(snap);
        self.revision += 1;
        self.query_notes.clear();
        self.meta.section_reports.clear();
        self.eval_warnings.clear();
        self.subsurf_seam_warnings.clear();
        Ok(())
    }

    pub fn undo(&mut self) -> Result<(), SceneError> {
        let snap = match self.history.undo_stack.pop() {
            None if self.history.has_forgotten => return Err(SceneError::StepsForgotten),
            None => return Err(SceneError::NothingToUndo),
            // A part of this script needed its room.
            Some(step) => scene_of(&step).ok_or(SceneError::StepsForgotten)?,
        };
        self.restore_snapshot(Arc::unwrap_or_clone(snap));
        self.revision += 1;
        self.query_notes.clear();
        self.meta.section_reports.clear();
        self.eval_warnings.clear();
        self.subsurf_seam_warnings.clear();
        Ok(())
    }

    pub fn next_op(&mut self) -> u32 {
        self.op_counter += 1;
        self.op_counter
    }

    fn validate_strict_solid(
        name: &str,
        kind_label: &str,
        mesh: &PolyMesh,
        inv: &MeshInvariants,
        si_certified: bool,
        known_checks: (Option<OverlapCheck>, Option<OverlapCheck>),
    ) -> Result<(Option<OverlapCheck>, Option<OverlapCheck>), SceneError> {
        if mesh.faces.is_empty() {
            let reason = if kind_label == "result" {
                "empty result: no geometry is left (for cut/intersect the tool contains the part, the operands do not overlap, or what remains is thinner than the boolean tolerance)".to_string()
            } else {
                format!("empty {kind_label}")
            };
            return Err(SceneError::InvariantViolation {
                part: name.to_string(),
                reason,
            });
        }
        if mesh.is_recorded() && inv.nan_verts == 0 {
            return Ok((None, None));
        }
        if !inv.watertight
            || !inv.consistent_winding
            || inv.non_manifold_edges > 0
            || inv.non_manifold_verts > 0
            || inv.nan_verts > 0
        {
            // Only sort all edges for a bad-edge diagnosis when invariants actually found an edge
            // or winding defect; pinched or NaN vertices have no bad edges (#829).
            let diag = if inv.boundary_edges > 0
                || inv.non_manifold_edges > 0
                || !inv.consistent_winding
            {
                crate::boolean::diagnose_bad_edges(mesh)
                    .map(|d| format!("; {d}"))
                    .unwrap_or_default()
            } else {
                String::new()
            };
            return Err(SceneError::InvariantViolation {
                part: name.to_string(),
                reason: format!(
                    "non-manifold {kind_label} (WT={}, CW={}, NM={}, NMV={}, B={}, NaN={}){diag}",
                    inv.watertight,
                    inv.consistent_winding,
                    inv.non_manifold_edges,
                    inv.non_manifold_verts,
                    inv.boundary_edges,
                    inv.nan_verts
                ),
            });
        }
        if inv.has_negligible_volume() {
            return Err(SceneError::InvariantViolation {
                part: name.to_string(),
                reason: format!(
                    "zero or negligible volume {kind_label} (vol={:.3e}, vol/area^1.5={:.1e}, minimum {:.0e})",
                    inv.signed_volume,
                    inv.compactness(),
                    crate::invariants::MIN_COMPACTNESS
                ),
            });
        }
        if inv.components > 1 && crate::boolean::has_inverted_outer_shell(mesh) {
            return Err(SceneError::InvariantViolation {
                part: name.to_string(),
                reason: format!(
                    "inverted (inside-out) outer shell in multi-shell {kind_label} ({} components); split shells or ensure outward winding",
                    inv.components
                ),
            });
        }
        // Its skin can touch itself, so nobody looks for that. Without an answer here, nothing calls it clear.
        if mesh.is_alive() {
            return Ok((None, None));
        }
        let overlap = if inv.components > 1 {
            known_checks
                .0
                .unwrap_or_else(|| crate::boolean::check_overlapping_components(mesh))
        } else {
            OverlapCheck::Clear
        };
        if overlap == OverlapCheck::Overlap {
            return Err(SceneError::InvariantViolation {
                part: name.to_string(),
                reason: format!(
                    "overlapping/self-intersecting multi-shell {kind_label} ({} components overlap). {OVERLAP_HINT}",
                    inv.components
                ),
            });
        }
        if overlap == OverlapCheck::Unverified {
            return Err(SceneError::InvariantViolation {
                part: name.to_string(),
                reason: format!(
                    "shell overlap check exceeded its work budget ({} shells too densely interleaved to verify; union or split the part, or run without --strict)",
                    inv.components
                ),
            });
        }
        if si_certified || known_checks.1 == Some(OverlapCheck::Clear) {
            return Ok((Some(overlap), Some(OverlapCheck::Clear)));
        }
        if known_checks.1 == Some(OverlapCheck::Unverified) {
            return Err(SceneError::InvariantViolation {
                part: name.to_string(),
                reason: "self-intersection check exceeded its work budget (mesh too dense to verify; simplify or run without --strict)".into(),
            });
        }
        match crate::boolean::check_self_intersections_with_witness(
            mesh,
            crate::boolean::self_intersection_budget(mesh),
        ) {
            (OverlapCheck::Clear, _) => Ok((Some(overlap), Some(OverlapCheck::Clear))),
            (OverlapCheck::Overlap, witness) => {
                let loc = witness
                    .filter(|p| p.is_finite())
                    .map(|p| {
                        format!(
                            " near ({:.3}, {:.3}, {:.3})",
                            p.x, p.y, p.z
                        )
                    })
                    .unwrap_or_default();
                Err(SceneError::InvariantViolation {
                    part: name.to_string(),
                    reason: format!(
                        "self-intersecting surface on {kind_label} (faces of one shell pass through each other){loc}. \
                         For a twist or bend, try more subdivs or a smaller angle. \
                         For bevel, shell or solidify, try a smaller width or thickness. \
                         For a cut or join, check the overlap and clearance"
                    ),
                })
            }
            (OverlapCheck::Unverified, _) => Err(SceneError::InvariantViolation {
                part: name.to_string(),
                reason: "self-intersection check exceeded its work budget (mesh too dense to verify; simplify or run without --strict)".into(),
            }),
        }
    }

    /// O(1) lookup of `(self_intersection_certified, manifold_certified)` when `arc` is the exact
    /// immutable `Arc<PolyMesh>` currently stored under `name`. Avoids re-hashing unchanged parts.
    #[doc(hidden)]
    pub fn part_certificates_for_arc(
        &self,
        name: &str,
        arc: &Arc<PolyMesh>,
    ) -> Option<(bool, bool)> {
        let cp = self.parts.get(name)?;
        Arc::ptr_eq(&cp.mesh, arc).then_some(cp.certs)
    }

    /// O(1) lookup of cached `(overlap, self_ix)` verdicts when `arc` is the exact immutable
    /// `Arc<PolyMesh>` currently stored under `name`, so rigid/uniform-scale transforms can
    /// carry already-computed verdicts without re-running BVH checks (#830).
    #[doc(hidden)]
    pub fn part_checks_for_arc(
        &self,
        name: &str,
        arc: &Arc<PolyMesh>,
    ) -> Option<(Option<OverlapCheck>, Option<OverlapCheck>)> {
        let cp = self.parts.get(name)?;
        if !Arc::ptr_eq(&cp.mesh, arc) {
            return None;
        }
        Some((cp.checks.overlap.get().copied(), cp.checks.self_ix.get().copied()))
    }

    /// Whether no part and no other set can have the name of a copy of `set`.
    pub fn has_room_for_copies(&self, set: &str) -> bool {
        let is_copy = |node: &str, of: &str| node.strip_prefix(of).and_then(|rest| rest.strip_prefix('_')).is_some_and(|index| index.parse::<usize>().is_ok());
        !self.parts.keys().any(|part| part == set || is_copy(part, set)) && !self.instances.keys().any(|other| is_copy(other, set) || is_copy(set, other))
    }

    /// The instance set that already exports a node called `name`: a one-member set is
    /// named `set`, a larger one `set_0`, `set_1`, ...
    fn instance_set_with_node<'a>(&'a self, name: &'a str) -> Option<&'a str> {
        if self
            .instances
            .get(name)
            .is_some_and(|members| members[0].name == name)
        {
            return Some(name);
        }
        let (set, index) = name.rsplit_once('_')?;
        let index: usize = index.parse().ok()?;
        let (set, members) = self.instances.get_key_value(set)?;
        // Parsing the suffix narrows the search, but peg_00 is distinct from peg_0. A copy that was taken out
        // leaves the ones after it a place further to the front.
        members.iter().take(index.saturating_add(1)).rev().any(|member| member.name == name).then_some(set.as_str())
    }

    pub fn set_part(
        &mut self,
        name: impl Into<String>,
        mesh: PolyMesh,
    ) -> Result<MeshInvariants, SceneError> {
        self.set_named_part(name.into(), mesh, None, (None, None))
    }

    /// Insert or replace `name` when the caller just produced `mesh` with known `(si_ok, manifold_ok)`
    /// certificates and has not mutated `mesh` since, avoiding an entry `geometry_fingerprint()` pass.
    #[doc(hidden)]
    pub fn set_part_certified(
        &mut self,
        name: impl Into<String>,
        mesh: PolyMesh,
        known_certs: Option<(bool, bool)>,
    ) -> Result<MeshInvariants, SceneError> {
        self.set_named_part(name.into(), mesh, known_certs, (None, None))
    }

    /// Like [`set_part_certified`], also seeding cached `(overlap, self_ix)` verdicts carried from
    /// an intersection-preserving transform such as translation, rotation, or uniform scale (#830).
    #[doc(hidden)]
    pub fn set_part_with_checks(
        &mut self,
        name: impl Into<String>,
        mesh: PolyMesh,
        known_certs: Option<(bool, bool)>,
        known_checks: (Option<OverlapCheck>, Option<OverlapCheck>),
    ) -> Result<MeshInvariants, SceneError> {
        self.set_named_part(name.into(), mesh, known_certs, known_checks)
    }

    /// Stops before a large part joins others that leave no room for it. [`Self::check_size`] looks at the small ones.
    fn check_room_for(&self, name: &str, mesh: &PolyMesh) -> Result<(), SceneError> {
        if mesh.faces.len() < self.max_faces / LARGE_SHARE {
            return Ok(());
        }
        let faces = worth(mesh);
        self.check_faces(self.faces_without(name) + faces)?;
        self.check_checkpoints(name, faces)?;
        self.forget_steps(faces, self.most_at_work());
        Ok(())
    }

    /// While a script runs, the scene of before is still there beside the new one.
    fn most_at_work(&self) -> usize {
        self.max_session_faces.max(self.max_faces.saturating_mul(2))
    }

    /// Nobody forgets a checkpoint, so a scene has to fit beside them.
    fn check_checkpoints(&self, name: &str, more: usize) -> Result<(), SceneError> {
        if self.history.snapshots.is_empty() {
            return Ok(());
        }
        let mut count = FaceCount::default();
        for scene in self.history.saved_scenes() {
            count.add(&scene.parts, &scene.instances);
        }
        let held = count.faces;
        // The part that this one replaces goes, unless a checkpoint has it.
        count.known.extend(self.parts.get(name).map(|part| Arc::as_ptr(&part.mesh)));
        let all = count.add(&self.parts, &self.instances).faces + more;
        // The scene of before has that part until the script ends.
        let at_work = self.before.as_ref().map_or(all, |_| self.kept_faces().faces + more);
        let (all, most) = if all > self.max_session_faces { (all, self.max_session_faces) } else { (at_work, self.most_at_work()) };
        if all <= most {
            return Ok(());
        }
        Err(SceneError::OpFailed(format!(
            "the checkpoints hold {held} faces, which leaves no room for this scene: together it takes {all}, and {most} is the most. Save over a checkpoint that you no longer need, or reset the scene"
        )))
    }

    /// Whether all parts together have no more faces than a scene can have.
    pub fn check_size(&self) -> Result<(), SceneError> {
        if self.history.snapshots.is_empty() && most_worth(&self.parts, &self.instances) <= self.max_faces {
            return Ok(());
        }
        self.check_faces(self.faces_without(""))?;
        self.check_checkpoints("", 0)
    }

    fn check_faces(&self, faces: usize) -> Result<(), SceneError> {
        if faces <= self.max_faces {
            return Ok(());
        }
        Err(SceneError::OpFailed(format!(
            "the scene would have {faces} faces, and {} is the most for all parts together. A face with its own colours or image counts twice. Place copies with inst(), lower subsurf levels, or decimate()",
            self.max_faces
        )))
    }

    fn faces_without(&self, name: &str) -> usize {
        let parts = self.parts.iter().filter(|(part, _)| *part != name).map(|(_, part)| worth(&part.mesh));
        let copies = self.instances.iter().filter(|(set, _)| *set != name).filter_map(|(_, copies)| copies.first()).map(|copy| worth(&copy.mesh));
        parts.chain(copies).sum()
    }

    /// Whether the scene takes a part with this name now.
    fn check_part_name(&self, name: &str) -> Result<(), SceneError> {
        self.require_unperturbed_session()?;
        if let Some(set) = self.instance_set_with_node(name) {
            return Err(SceneError::OpFailed(format!(
                "part '{name}' has the name of a node of instance set '{set}'. \
                 Pick another part name or another inst(..., name=)"
            )));
        }
        Ok(())
    }

    // Not generic over the name, so the body is compiled once. Same for the helpers below.
    fn set_named_part(
        &mut self,
        name: String,
        mut mesh: PolyMesh,
        known_certs: Option<(bool, bool)>,
        known_checks: (Option<OverlapCheck>, Option<OverlapCheck>),
    ) -> Result<MeshInvariants, SceneError> {
        self.check_part_name(&name)?;
        if self.max_faces_per_part > 0 && mesh.faces.len() > self.max_faces_per_part {
            return Err(SceneError::OpFailed(format!(
                "part '{name}' has {} faces, exceeding safety budget ({}). Lower segs/subsurf levels, decimate(), or split into separate parts / inst()",
                mesh.faces.len(),
                self.max_faces_per_part
            )));
        }
        self.check_room_for(&name, &mesh)?;
        let key = self.op_cache.as_ref().and_then(|_| {
            let mut key = OpKeyBuilder::default();
            key.mesh(&mesh);
            key.debug(&(self.strict_manifold, known_certs, known_checks));
            key.finish(self.op_counter)
        });
        if let Some(known) = key.as_ref().and_then(|k| self.lock_op_cache()?.part(k)) {
            if let Some(&certs) = known.checks.mesh_certs.get() {
                mesh.copy_certificates(certs);
            }
            let inv = known.inv.clone();
            let entry = CachedPart {
                mesh: Arc::new(mesh),
                inv: known.inv,
                certs: known.certs,
                given: known.given,
                checks: known.checks,
                content: key.map(|k| k.hash),
                track: None,
            };
            self.insert_part(name, Arc::new(entry));
            return Ok(inv);
        }
        let mut flipped = false;
        let mut certs_stamped = known_certs.is_none();
        // One fingerprint pass (or zero when `known_certs` is supplied) answers both certificates.
        let (mut si_ok, mut manifold_ok) = known_certs.unwrap_or_else(|| mesh.certificates());
        let mut inv = MeshInvariants::compute_known(&mesh, manifold_ok);
        if inv.boundary_edges == 0 && inv.signed_volume < 0.0 {
            mesh.flip_winding();
            flipped = true;
            certs_stamped = false;
            (si_ok, manifold_ok) = if known_certs.is_some() {
                (si_ok, manifold_ok)
            } else {
                mesh.certificates()
            };
            inv = MeshInvariants::compute_known(&mesh, manifold_ok);
        }
        let (final_certs, (cached_overlap, cached_self_ix)) = if self.strict_manifold {
            let shape = mesh.geometry_fingerprint();
            let known_checks = match known_checks {
                (None, None) if self.proof_of(shape).is_clear => ALL_CLEAR,
                known => known,
            };
            let checks = Self::validate_strict_solid(&name, "result", &mesh, &inv, si_ok, known_checks).map_err(|why| {
                // What is wrong with the solid helps nobody here: a character is made of open pieces.
                if mesh.recording.is_some() || !mesh.intents.iter().any(|intent| intent.starts_with(crate::mesh::CLIP)) {
                    return why;
                }
                SceneError::InvariantViolation {
                    part: name.clone(),
                    reason: "a step gives a file that moves another shape, which has no skeleton and no clips, and is no closed solid. Take the step out, or turn strict mode off".into(),
                }
            })?;
            if checks == ALL_CLEAR {
                self.keep_proof(shape, Proof { is_clear: true, ..self.proof_of(shape) });
            }
            // Later booleans on this part then only re-check the faces they create, and later
            // invariant passes skip the edge and vertex-fan checks just made.
            let newly_mf = !manifold_ok
                && inv.watertight
                && inv.boundary_edges == 0
                && inv.non_manifold_edges == 0
                && mesh.faces_have_distinct_verts(0);
            let final_si = si_ok || checks.1 == Some(OverlapCheck::Clear);
            let final_mf = manifold_ok || newly_mf;
            let stamp_si = final_si && (!certs_stamped || !si_ok);
            let stamp_mf = final_mf && (!certs_stamped || newly_mf);
            mesh.add_certificates(stamp_si, stamp_mf);
            ((final_si, final_mf), checks)
        } else {
            if !certs_stamped {
                mesh.add_certificates(si_ok, manifold_ok);
            }
            let ov = if inv.components <= 1 {
                Some(OverlapCheck::Clear)
            } else {
                known_checks.0
            };
            ((si_ok, manifold_ok), (ov, known_checks.1))
        };
        let mut entry = CachedPart::new(
            Arc::new(mesh),
            inv.clone(),
            final_certs,
            cached_overlap,
            cached_self_ix,
        );
        // A flipped part no longer has the content its key describes.
        if let Some(key) = key.filter(|_| !flipped) {
            entry.content = Some(key.hash);
            let _ = entry.checks.mesh_certs.set(entry.mesh.raw_certificates());
            if let Some(mut cache) = self.lock_op_cache() {
                let verdict = PartVerdict {
                    inv: inv.clone(),
                    certs: entry.certs,
                    given: entry.given,
                    checks: Arc::clone(&entry.checks),
                };
                cache.put_part(&key, verdict);
            }
        }
        self.insert_part(name, Arc::new(entry));
        Ok(inv)
    }

    fn insert_part(&mut self, name: String, entry: Arc<CachedPart>) {
        if self.parts.contains_key(&name) {
            self.part_order.retain(|part| part != &name);
        }
        self.part_order.push(name.clone());
        self.meta.scalars.remove(&name);
        self.meta.consumed_operands.remove(&name);
        self.parts.insert(name, entry);
        self.revision += 1;
    }

    /// Reuse the results of expensive operations and checks when a later script repeats them,
    /// keeping at most about `max_bytes` of meshes. For sessions that evaluate many scripts.
    #[doc(hidden)]
    pub fn enable_op_cache(&mut self, max_bytes: usize) {
        self.op_cache = Some(Arc::new(Mutex::new(OpCache::new(max_bytes))));
    }

    /// Empty scene that keeps this one's operation cache.
    #[doc(hidden)]
    #[must_use]
    pub fn fresh_with_same_cache(&self) -> Self {
        Self {
            op_cache: self.op_cache.clone(),
            proofs: Arc::clone(&self.proofs),
            ..Self::new()
        }
    }

    fn proof_of(&self, shape: u128) -> Proof {
        self.proofs.lock().map(|mut proofs| proofs.of(shape)).unwrap_or_default()
    }

    fn keep_proof(&self, shape: u128, proof: Proof) {
        if let Ok(mut proofs) = self.proofs.lock() {
            proofs.keep(shape, proof);
        }
    }

    /// For a mesh that is free of overlaps, the faces to look at again when it is moved, turned or gets another
    /// size as a whole. `None` when that needs the whole check. It looks once for each shape.
    #[doc(hidden)]
    pub fn close_faces(&self, mesh: &PolyMesh) -> Option<Arc<CloseFaces>> {
        if mesh.is_alive() {
            return None;
        }
        let shape = mesh.geometry_fingerprint();
        let known = self.proof_of(shape);
        match known.elsewhere {
            Elsewhere::Only(close) => return Some(close),
            Elsewhere::Everything => return None,
            Elsewhere::NobodyLooked => {}
        }
        let is_clear = |close: &CloseFaces| {
            known.is_clear || !close.cross(mesh) && crate::boolean::check_overlapping_components(mesh) == OverlapCheck::Clear
        };
        let close = CloseFaces::of(mesh).filter(is_clear).map(Arc::new);
        let elsewhere = close.clone().map_or(Elsewhere::Everything, Elsewhere::Only);
        self.keep_proof(shape, Proof { is_clear: known.is_clear || close.is_some(), elsewhere, ..known });
        close
    }

    /// Whether `mesh`, a shape with these [`Scene::close_faces`] at another place, is still free of overlaps.
    #[doc(hidden)]
    pub fn is_clear_elsewhere(&self, mesh: &PolyMesh, close: &Arc<CloseFaces>) -> bool {
        let is_clear = !close.cross(mesh);
        if is_clear {
            let shape = mesh.geometry_fingerprint();
            self.keep_proof(shape, Proof { is_clear, elsewhere: Elsewhere::Only(Arc::clone(close)), ..self.proof_of(shape) });
        }
        is_clear
    }

    /// Remembers that `mesh` is the shape with the fingerprint `source` at another place, or at another equal size.
    #[doc(hidden)]
    pub fn keep_origin(&self, mesh: &PolyMesh, source: u128) {
        let shape = mesh.geometry_fingerprint();
        // An edit of a step in the middle makes that shape new, and the first one stays.
        let first = self.proof_of(source).placed_from.unwrap_or(source);
        if first != shape {
            self.keep_proof(shape, Proof { placed_from: Some(first), ..self.proof_of(shape) });
        }
    }

    /// Answers the two checks of a part, from what was proved when that is enough. Only a part that passes both is
    /// remembered, so one with a defect is always looked at from zero.
    fn check_once(&self, entry: &CachedPart) {
        let (mesh, checks) = (&*entry.mesh, &entry.checks);
        let is_answered = checks.overlap.get().is_some() && checks.self_ix.get().is_some();
        if is_answered || mesh.is_alive() || mesh.faces.len() < WORTH_A_PROOF {
            return;
        }
        let shape = mesh.geometry_fingerprint();
        let known = self.proof_of(shape);
        // What is inside an open shell can depend on the angle.
        let first = known.placed_from.filter(|_| entry.inv.is_valid_solid());
        let shown = first.map(|first| self.proof_of(first).where_shown);
        let is_clear = known.is_clear || matches!(&shown, Some(Elsewhere::Only(close)) if !close.cross(mesh));
        if is_clear {
            let _ = checks.overlap.set(OverlapCheck::Clear);
            let _ = checks.self_ix.set(OverlapCheck::Clear);
        }
        if let (Some(first), Some(Elsewhere::NobodyLooked)) = (first, shown) {
            // The list looks at every two faces, so when none of the close ones cross, no face crosses another.
            let close = CloseFaces::of(mesh).filter(|close| !close.cross(mesh) && entry.overlap_check() == OverlapCheck::Clear);
            if close.is_some() {
                let _ = checks.self_ix.set(OverlapCheck::Clear);
            }
            let where_shown = close.map_or(Elsewhere::Everything, |close| Elsewhere::Only(Arc::new(close)));
            self.keep_proof(first, Proof { where_shown, ..self.proof_of(first) });
        }
        if entry.overlap_check() == OverlapCheck::Clear && entry.self_ix_check() == OverlapCheck::Clear {
            self.keep_proof(shape, Proof { is_clear: true, ..known });
        }
    }

    pub(crate) fn lock_op_cache(&self) -> Option<std::sync::MutexGuard<'_, OpCache>> {
        self.op_cache.as_ref()?.lock().ok()
    }

    #[doc(hidden)]
    pub fn has_op_cache(&self) -> bool {
        self.op_cache.is_some()
    }

    /// Finish the key of an operation about to run in this scene.
    #[doc(hidden)]
    pub fn op_key(&self, key: OpKeyBuilder) -> Option<OpKey> {
        key.finish(self.op_counter)
    }

    /// Replay a stored operation: its mesh, its notes and the operation ids it takes.
    #[doc(hidden)]
    pub fn cached_op(&mut self, key: &OpKey) -> Option<OpResult> {
        let hit = self.lock_op_cache()?.get(key)?;
        self.op_counter += hit.used;
        self.query_notes.extend(hit.notes);
        Some((hit.mesh, hit.certs, hit.checks))
    }

    /// State to compare with after an operation, to see what it did besides its result.
    #[doc(hidden)]
    pub fn op_mark(&self) -> OpMark {
        OpMark {
            op_counter: self.op_counter,
            notes: self.query_notes.len(),
            warnings: self.eval_warnings.len() + self.subsurf_seam_warnings.len(),
        }
    }

    /// Store an operation that raised no warning since `mark`.
    #[doc(hidden)]
    pub fn store_op(&self, key: OpKey, mark: &OpMark, res: &OpResult) {
        if self.eval_warnings.len() + self.subsurf_seam_warnings.len() != mark.warnings {
            return;
        }
        let used = self.op_counter - mark.op_counter;
        if let Some(mut cache) = self.lock_op_cache() {
            let notes = self.query_notes.get(mark.notes..).unwrap_or_default();
            cache.put(key, (&res.0, res.1, res.2), notes, used);
        }
    }

    /// Record that `name` was consumed as a boolean or in-place refinement operand of another part.
    /// Consumed helper parts are skipped by default in `Scene::lint` unless `include_consumed_helpers` is set.
    pub fn mark_consumed_operand(&mut self, name: &str) {
        if self.parts.contains_key(name) {
            self.meta.consumed_operands.insert(name.to_string());
        }
    }

    /// Promote a previously consumed helper back to an active scene part.
    pub fn unmark_consumed_operand(&mut self, name: &str) {
        self.meta.consumed_operands.remove(name);
    }

    /// True if `name` has been consumed as a boolean/refinement operand of a downstream part.
    pub fn is_consumed_operand(&self, name: &str) -> bool {
        self.meta.consumed_operands.contains(name)
    }

    /// Sorted names of parts currently in the scene that were consumed as intermediate helpers.
    pub fn consumed_helper_names(&self) -> Vec<&str> {
        self.meta
            .consumed_operands
            .iter()
            .filter(|n| self.parts.contains_key(n.as_str()))
            .map(String::as_str)
            .collect()
    }

    pub fn last_part_name(&self) -> Option<&str> {
        self.part_order.last().map(String::as_str)
    }

    pub fn remove_part(&mut self, name: &str) -> Result<(), SceneError> {
        let removed_part = self.parts.remove(name).is_some();
        let removed_inst = self.instances.remove(name).is_some();
        self.meta.part_groups.remove(name);
        self.meta.consumed_operands.remove(name);
        if removed_part || removed_inst {
            if removed_part {
                self.part_order.retain(|part| part != name);
            }
            self.revision += 1;
            Ok(())
        } else {
            Err(SceneError::UnknownPart(
                name.to_string(),
                self.part_list_str(),
            ))
        }
    }

    /// Attach or replace a named OBB [`crate::mesh::DecalAnchor`] on `part` (or the last modified part
    /// when `part` is `None`) with O(1) invariant preservation and undo support.
    pub fn add_part_decal_anchor(
        &mut self,
        part: Option<&str>,
        anchor: crate::mesh::DecalAnchor,
    ) -> Result<(), SceneError> {
        let target = match part {
            Some(p) => p.to_string(),
            None => self
                .last_part_name()
                .ok_or(SceneError::EmptyScene)?
                .to_string(),
        };
        let entry = Arc::clone(
            self.parts
                .get(&target)
                .ok_or_else(|| SceneError::UnknownPart(target.clone(), self.part_list_str()))?,
        );
        let mut updated = (*entry.mesh).clone();
        updated.add_decal_anchor(anchor);
        let next = CachedPart::new(
            Arc::new(updated),
            entry.inv.clone(),
            entry.certs,
            entry.checks.overlap.get().copied(),
            entry.checks.self_ix.get().copied(),
        );
        self.parts.insert(target, Arc::new(next));
        self.revision += 1;
        Ok(())
    }

    fn group_path(group: &str) -> String {
        group
            .split('/')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("/")
    }

    /// Set the export origin of a whole group path, including future descendants.
    pub fn set_group_pivot(&mut self, group: &str, pivot: Pivot) -> Result<(), SceneError> {
        let path = Self::group_path(group);
        if path.is_empty() {
            return Err(SceneError::OpFailed(
                "group pivot requires a non-empty path".into(),
            ));
        }
        if let Pivot::Point(p) = pivot {
            if p.iter().any(|v| !(*v as f32).is_finite()) {
                return Err(SceneError::OpFailed(
                    "group pivot exceeds glTF coordinate range".into(),
                ));
            }
        }
        if pivot == Pivot::Origin {
            self.meta.group_pivots.remove(&path);
        } else {
            self.meta.group_pivots.insert(path, pivot);
        }
        self.revision += 1;
        Ok(())
    }

    // A rotated instance can have a tighter box than its transformed prototype AABB.
    // Visit its vertices once and share the result across all interested ancestors.
    fn group_transforms(&self) -> HashMap<&str, Trs> {
        let mut frames: HashMap<_, _> = self.meta.group_frames.iter().map(|(path, &frame)| (path.as_str(), frame)).collect();
        if self.meta.group_pivots.is_empty() {
            return frames;
        }
        let mut bounds = HashMap::new();
        for node in self.placed_nodes() {
            let mut group = node.group;
            let mut placed = None;
            while let Some(path) = group {
                if matches!(
                    self.meta.group_pivots.get(path),
                    Some(Pivot::Base | Pivot::Center)
                ) {
                    let bb = placed.get_or_insert_with(|| {
                        let mut bb = Aabb::empty();
                        for &v in &node.mesh.verts {
                            bb.include(node.trs.apply_point(v));
                        }
                        bb
                    });
                    if bb.is_valid() {
                        let total = bounds.entry(path).or_insert_with(Aabb::empty);
                        total.include(bb.min);
                        total.include(bb.max);
                    }
                }
                group = path.rsplit_once('/').map(|(parent, _)| parent);
            }
        }
        for (path, pivot) in &self.meta.group_pivots {
            let origin = pivot.resolve_bounds(|| {
                bounds
                    .get(path.as_str())
                    .copied()
                    .unwrap_or_else(Aabb::empty)
            });
            frames
                .entry(path.as_str())
                .or_insert(Trs::IDENTITY)
                .translation = [origin.x, origin.y, origin.z];
        }
        frames
    }

    /// Assign a hierarchical slash-separated group path (e.g. `"pavilion/drum"`) to an existing part
    /// or instance set. Used by glTF scene export to build clean parent/child node hierarchies.
    pub fn set_part_group(&mut self, name: &str, group: impl AsRef<str>) -> Result<(), SceneError> {
        self.set_clean_part_group(name, Self::group_path(group.as_ref()))
    }

    fn set_clean_part_group(&mut self, name: &str, clean: String) -> Result<(), SceneError> {
        let mut found = false;
        if self.parts.contains_key(name) {
            self.meta.consumed_operands.remove(name);
            if clean.is_empty() {
                self.meta.part_groups.remove(name);
            } else {
                self.meta.part_groups.insert(name.to_string(), clean.clone());
            }
            found = true;
        }
        if let Some(list) = self.instances.get_mut(name) {
            let grp_opt = if clean.is_empty() { None } else { Some(clean) };
            for inst in Arc::make_mut(list) {
                inst.group = grp_opt.clone();
            }
            found = true;
        }
        if !found {
            return Err(SceneError::UnknownPart(
                name.to_string(),
                self.part_list_str(),
            ));
        }
        self.revision += 1;
        Ok(())
    }

    /// Look up the hierarchical group path assigned to a named part, if any.
    pub fn part_group(&self, name: &str) -> Option<&str> {
        self.meta.part_groups.get(name).map(String::as_str)
    }

    /// Register a lightweight instanced set sharing ONE `Arc<PolyMesh>` prototype across `transforms`.
    /// Under `strict_manifold`, validates the prototype ONCE (O(1) per instance!).
    pub fn add_instances(
        &mut self,
        name: impl Into<String>,
        proto: PolyMesh,
        transforms: Vec<Trs>,
        group: Option<String>,
    ) -> Result<usize, SceneError> {
        self.add_named_instances(name.into(), proto, transforms, group)
    }

    fn add_named_instances(
        &mut self,
        name: String,
        mut proto: PolyMesh,
        transforms: Vec<Trs>,
        group: Option<String>,
    ) -> Result<usize, SceneError> {
        self.require_unperturbed_session()?;
        if transforms.is_empty() {
            return Err(SceneError::OpFailed(format!(
                "inst '{name}' requires at least 1 transform"
            )));
        }
        if self.max_faces_per_part > 0 && proto.faces.len() > self.max_faces_per_part {
            return Err(SceneError::OpFailed(format!(
                "instance prototype '{name}' has {} faces, exceeding safety budget ({}). Lower prototype segs/subsurf levels or decimate() before inst()",
                proto.faces.len(),
                self.max_faces_per_part
            )));
        }
        self.check_room_for(&name, &proto)?;
        let mut inv = MeshInvariants::compute(&proto);
        if inv.boundary_edges == 0 && inv.signed_volume < 0.0 {
            proto.flip_winding();
            inv = MeshInvariants::compute(&proto);
        }
        if self.strict_manifold {
            let _ = Self::validate_strict_solid(
                &name,
                "instance prototype",
                &proto,
                &inv,
                false,
                (None, None),
            )?;
        }
        let clean_group = group.and_then(|g| {
            let s = Self::group_path(&g);
            if s.is_empty() {
                None
            } else {
                Some(s)
            }
        });
        let arc_proto = Arc::new(proto);
        let count = transforms.len();
        let entries: Vec<SceneInstance> = transforms
            .into_iter()
            .enumerate()
            .map(|(i, trs)| SceneInstance {
                name: if count == 1 {
                    name.clone()
                } else {
                    format!("{name}_{i}")
                },
                mesh: Arc::clone(&arc_proto),
                trs,
                group: clean_group.clone(),
                track: None,
            })
            .collect();
        // Check the actual generated names before replacing any existing set.
        for member in &entries {
            let node = &member.name;
            if self.parts.contains_key(node) {
                return Err(SceneError::OpFailed(format!(
                    "inst '{name}' would export a node '{node}', which is already a part. \
                     Pick another name= or rename the part"
                )));
            }
            if let Some(owner) = self
                .instance_set_with_node(node)
                .filter(|&owner| owner != name)
            {
                return Err(SceneError::OpFailed(format!(
                    "inst '{name}' would export a node '{node}' already in instance set '{owner}'"
                )));
            }
        }
        self.instances.insert(name, Arc::new(entries));
        self.revision += 1;
        Ok(count)
    }

    /// The copies of a set.
    pub fn copies(&self, set: &str) -> &[SceneInstance] {
        self.instances.get(set).map_or(&[], |copies| copies.as_slice())
    }

    /// A set with everything in it, to put in another scene.
    pub fn shared_copies(&self, set: &str) -> Option<Copies> {
        self.instances.get(set).map(Arc::clone)
    }

    pub fn put_copies(&mut self, set: &str, copies: Copies) {
        self.instances.insert(set.to_string(), copies);
        self.revision += 1;
    }

    /// Gives every copy of a set another place, or `only` one of them, which goes from where it stands and not from
    /// the middle of the world. When one has none, all stay where they are.
    pub fn place_copies(&mut self, set: &str, only: Option<usize>, place: impl Fn(&Trs, &str) -> Result<Trs, String>) -> Result<(), String> {
        let copies = self.instances.get_mut(set).map_or(&mut [][..], |copies| Arc::make_mut(copies).as_mut_slice());
        let copies = match only {
            Some(only) => &mut copies[only..=only],
            None => copies,
        };
        let places = copies.iter().map(|copy| {
            if only.is_none() {
                return place(&copy.trs, &copy.name);
            }
            let mut placed = place(&Trs { translation: [0.0; 3], ..copy.trs }, &copy.name)?;
            placed.translation = [0, 1, 2].map(|side| placed.translation[side] + copy.trs.translation[side]);
            Ok(placed)
        });
        let places = places.collect::<Result<Vec<_>, _>>()?;
        copies.iter_mut().zip(places).for_each(|(copy, place)| copy.trs = place);
        self.revision += 1;
        Ok(())
    }

    /// Takes one copy out of a set. The others keep their places and their names.
    pub fn take_out_copy(&mut self, set: &str, only: Option<usize>) -> Result<(), String> {
        if let (Some(only), Some(copies)) = (only, self.instances.get_mut(set)) {
            if copies.len() == 1 {
                return Err(format!("no copy of '{set}' would be left. Take its inst() out"));
            }
            Arc::make_mut(copies).remove(only);
            self.revision += 1;
        }
        Ok(())
    }

    /// Whether there is a set of instances called `name`.
    pub fn has_instances(&self, name: &str) -> bool {
        self.instances.contains_key(name)
    }

    /// Total number of lightweight scene instances currently registered across all instance sets.
    pub fn total_instance_count(&self) -> usize {
        self.instances.values().map(|copies| copies.len()).sum()
    }

    // --- High-level modeling commands ---

    pub fn add_box(
        &mut self,
        name: &str,
        sx: f64,
        sy: f64,
        sz: f64,
        at: Vec3,
    ) -> Result<MeshInvariants, SceneError> {
        if !sx.is_finite()
            || !sy.is_finite()
            || !sz.is_finite()
            || sx <= 1e-9
            || sy <= 1e-9
            || sz <= 1e-9
        {
            return Err(SceneError::OpFailed(format!(
                "box requires finite dimensions > 1e-9 (sx={sx}, sy={sy}, sz={sz})"
            )));
        }
        let op = self.next_op();
        let mut m = primitives::make_box(sx, sy, sz, op);
        m.translate(at);
        self.set_part(name, m)
    }

    pub fn add_cyl(
        &mut self,
        name: &str,
        r: f64,
        h: f64,
        segs: usize,
        at: Vec3,
        axis: char,
    ) -> Result<MeshInvariants, SceneError> {
        if !r.is_finite() || !h.is_finite() || r <= 1e-9 || h <= 1e-9 {
            return Err(SceneError::OpFailed(format!(
                "cyl requires positive radius and height (r={r}, h={h})"
            )));
        }
        let op = self.next_op();
        let mut m = primitives::make_cylinder(r, h, segs, op);
        match axis.to_ascii_lowercase() {
            'x' => m.rotate_deg(0.0, 90.0, 0.0),
            'y' => m.rotate_deg(90.0, 0.0, 0.0),
            _ => {}
        }
        m.translate(at);
        self.set_part(name, m)
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "public Scene primitive constructor API"
    )]
    pub fn add_cone(
        &mut self,
        name: &str,
        r_bot: f64,
        r_top: f64,
        h: f64,
        segs: usize,
        at: Vec3,
        axis: char,
    ) -> Result<MeshInvariants, SceneError> {
        if !h.is_finite()
            || h <= 1e-9
            || !r_bot.is_finite()
            || !r_top.is_finite()
            || r_bot < 0.0
            || r_top < 0.0
            || r_bot.max(r_top) <= 1e-9
        {
            return Err(SceneError::OpFailed(format!(
                "cone requires positive height and at least one positive radius (r0={r_bot}, r1={r_top}, h={h})"
            )));
        }
        let op = self.next_op();
        let mut m = primitives::make_cone(r_bot, r_top, h, segs, op);
        match axis.to_ascii_lowercase() {
            'x' => m.rotate_deg(0.0, 90.0, 0.0),
            'y' => m.rotate_deg(90.0, 0.0, 0.0),
            _ => {}
        }
        m.translate(at);
        self.set_part(name, m)
    }

    pub fn add_sphere(
        &mut self,
        name: &str,
        r: f64,
        u: usize,
        v: usize,
        at: Vec3,
    ) -> Result<MeshInvariants, SceneError> {
        if !r.is_finite() || r <= 1e-9 {
            return Err(SceneError::OpFailed(format!(
                "sphere requires positive radius (r={r})"
            )));
        }
        let op = self.next_op();
        let mut m = primitives::make_sphere(r, u, v, op);
        m.translate(at);
        self.set_part(name, m)
    }

    pub fn add_torus(
        &mut self,
        name: &str,
        major: f64,
        minor: f64,
        maj_s: usize,
        min_s: usize,
        at: Vec3,
    ) -> Result<MeshInvariants, SceneError> {
        primitives::validate_torus_radii(major, minor).map_err(SceneError::OpFailed)?;
        let op = self.next_op();
        let mut m = primitives::make_torus(major, minor, maj_s, min_s, op);
        m.translate(at);
        self.set_part(name, m)
    }

    pub fn add_revolve(
        &mut self,
        name: &str,
        profile: &[(f64, f64)],
        segs: usize,
        at: Vec3,
    ) -> Result<MeshInvariants, SceneError> {
        let op = self.next_op();
        let (mut m, warning) = primitives::make_revolve_with_warning(profile, segs, op)
            .map_err(SceneError::OpFailed)?;
        m.translate(at);
        let inv = self.set_part(name, m)?;
        if let Some(msg) = warning {
            self.push_warning(msg);
        }
        Ok(inv)
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "public Scene primitive constructor API"
    )]
    pub fn add_arc_tube(
        &mut self,
        name: &str,
        center: Vec3,
        rx: f64,
        rz: f64,
        start_deg: f64,
        end_deg: f64,
        tube_r: f64,
        arc_segs: usize,
        ring_segs: usize,
    ) -> Result<MeshInvariants, SceneError> {
        let op = self.next_op();
        let m = primitives::make_arc_tube(
            center, rx, rz, start_deg, end_deg, tube_r, arc_segs, ring_segs, op,
        )
        .map_err(SceneError::OpFailed)?;
        self.set_part(name, m)
    }

    pub fn add_tube(
        &mut self,
        name: &str,
        pts: &[Vec3],
        r: f64,
        ring_segs: usize,
        closed: bool,
    ) -> Result<MeshInvariants, SceneError> {
        let op = self.next_op();
        let m =
            primitives::make_tube(pts, r, ring_segs, closed, op).map_err(SceneError::OpFailed)?;
        self.set_part(name, m)
    }

    pub fn add_extrude_2d(
        &mut self,
        name: &str,
        pts: &[(f64, f64)],
        z0: f64,
        z1: f64,
    ) -> Result<MeshInvariants, SceneError> {
        let op = self.next_op();
        let m = primitives::make_extrude_2d(pts, z0, z1, op).map_err(SceneError::OpFailed)?;
        self.set_part(name, m)
    }

    pub fn boolean_parts(
        &mut self,
        target: &str,
        other: &str,
        op_kind: BoolOp,
        keep_other: bool,
    ) -> Result<MeshInvariants, SceneError> {
        let a = Arc::clone(self.get_part(target)?);
        let a_certs = self.part_certificates_for_arc(target, &a);
        let b = Arc::clone(self.get_part(other)?);
        let op = self.next_op();
        let ((res, certs), events) = with_tool_nudge_report(|| {
            boolean_op_certified(&a, a_certs, &b, op_kind, Some(other), op)
        })
        .map_err(SceneError::OpFailed)?;
        let op_word = match op_kind {
            BoolOp::Union => "add",
            BoolOp::Difference => "cut",
            BoolOp::Intersect => "intersect",
        };
        let pair = (!events.is_empty()).then(|| format!("{target} {op_word} {other}"));
        let inv = self.set_reported_part_with_operands(
            target,
            pair.as_deref(),
            res,
            Some(certs),
            &events,
        )?;
        if !keep_other && target != other {
            self.parts.remove(other);
            self.part_order.retain(|name| name != other);
        }
        Ok(inv)
    }

    pub fn extrude(
        &mut self,
        target: &str,
        sel: &FaceSelector,
        dist: f64,
        dir: Option<Vec3>,
    ) -> Result<MeshInvariants, SceneError> {
        let m = Arc::clone(self.get_part(target)?);
        let op = self.next_op();
        let (res, events) = with_tool_nudge_report(|| ops::extrude_faces(&m, sel, dist, dir, op))
            .map_err(SceneError::OpFailed)?;
        self.set_reported_part(target, res, None, &events)
    }

    pub fn inset(
        &mut self,
        target: &str,
        sel: &FaceSelector,
        amount: f64,
        depth: f64,
    ) -> Result<MeshInvariants, SceneError> {
        let m = Arc::clone(self.get_part(target)?);
        let op = self.next_op();
        let res = ops::inset_faces(&m, sel, amount, depth, op).map_err(SceneError::OpFailed)?;
        self.set_part(target, res)
    }

    pub fn bevel(
        &mut self,
        target: &str,
        sel: &EdgeSelector,
        width: f64,
        segments: usize,
    ) -> Result<MeshInvariants, SceneError> {
        let m = Arc::clone(self.get_part(target)?);
        let op = self.next_op();
        let ((res, warn), events) =
            with_tool_nudge_report(|| ops::bevel_edges_with_warning(&m, sel, width, segments, op))
                .map_err(SceneError::OpFailed)?;
        let inv = self.set_reported_part(target, res, None, &events)?;
        if let Some(msg) = warn {
            self.push_warning(msg);
        }
        Ok(inv)
    }

    pub fn subsurf(&mut self, target: &str, levels: usize) -> Result<MeshInvariants, SceneError> {
        let m = Arc::clone(self.get_part(target)?);
        let op = self.next_op();
        if levels > 4 {
            self.push_warning(format!(
                "subsurf: levels={levels} clamped to 4 (supported range 0..=4)"
            ));
        }
        let res = ops::subsurf_catmull_clark(&m, levels, op);
        self.set_part(target, res)
    }

    pub fn shell(
        &mut self,
        target: &str,
        thickness: f64,
        open_top: bool,
    ) -> Result<MeshInvariants, SceneError> {
        let m = Arc::clone(self.get_part(target)?);
        let op = self.next_op();
        let (res, events) =
            with_tool_nudge_report(|| ops::shell_solid(&m, thickness, open_top, op))
                .map_err(SceneError::OpFailed)?;
        self.set_reported_part(target, res, None, &events)
    }

    pub fn transform(
        &mut self,
        target: &str,
        translate: Vec3,
        rotate_deg: Vec3,
        scale: Vec3,
    ) -> Result<MeshInvariants, SceneError> {
        if !scale.x.is_finite()
            || !scale.y.is_finite()
            || !scale.z.is_finite()
            || scale.x.abs() <= 1e-9
            || scale.y.abs() <= 1e-9
            || scale.z.abs() <= 1e-9
        {
            return Err(SceneError::OpFailed(format!(
                "scale requires non-zero finite axes (sx={}, sy={}, sz={})",
                scale.x, scale.y, scale.z
            )));
        }
        let mut m = (**self.get_part(target)?).clone();
        if (scale.x - 1.0).abs() > 1e-12
            || (scale.y - 1.0).abs() > 1e-12
            || (scale.z - 1.0).abs() > 1e-12
        {
            m.scale(scale);
        }
        if rotate_deg.len_sq() > 1e-12 {
            m.rotate_deg(rotate_deg.x, rotate_deg.y, rotate_deg.z);
        }
        if translate.len_sq() > 1e-12 {
            m.translate(translate);
        }
        self.set_part(target, m)
    }

    /// Relational placement: place `target` resting on `z = z_val` (min_z aligned).
    pub fn align_bottom_z(
        &mut self,
        target: &str,
        z_val: f64,
    ) -> Result<MeshInvariants, SceneError> {
        let mut m = (**self.get_part(target)?).clone();
        let bb = m.aabb();
        if bb.is_valid() {
            m.translate(Vec3::new(0.0, 0.0, z_val - bb.min.z));
        }
        self.set_part(target, m)
    }

    /// Relational placement: place `target` directly on top of `base` (flush in Z).
    pub fn place_on(&mut self, target: &str, base: &str) -> Result<MeshInvariants, SceneError> {
        let base_bb = self.get_part(base)?.aabb();
        self.align_bottom_z(target, base_bb.max.z)
    }

    pub fn mirror(
        &mut self,
        target: &str,
        axis: char,
        union_with_orig: bool,
    ) -> Result<MeshInvariants, SceneError> {
        let m = Arc::clone(self.get_part(target)?);
        let op = self.next_op();
        let (res, events) =
            with_tool_nudge_report(|| ops::mirror_mesh(&m, axis, union_with_orig, op))
                .map_err(SceneError::OpFailed)?;
        self.set_reported_part(target, res, None, &events)
    }

    pub fn array_linear(
        &mut self,
        target: &str,
        count: usize,
        step: Vec3,
        union_all: bool,
    ) -> Result<MeshInvariants, SceneError> {
        let m = Arc::clone(self.get_part(target)?);
        let op = self.next_op();
        let (res, events) = with_tool_nudge_report(|| {
            ops::array_linear_bounded(&m, count, step, union_all, self.max_faces_per_part, op)
        })
        .map_err(SceneError::OpFailed)?;
        self.set_reported_part(target, res, None, &events)
    }

    pub fn array_radial(
        &mut self,
        target: &str,
        count: usize,
        union_all: bool,
    ) -> Result<MeshInvariants, SceneError> {
        let m = Arc::clone(self.get_part(target)?);
        let op = self.next_op();
        let (res, events) = with_tool_nudge_report(|| {
            ops::array_radial_ex_bounded(
                &m,
                count,
                0.0,
                'z',
                union_all,
                self.max_faces_per_part,
                op,
            )
        })
        .map_err(SceneError::OpFailed)?;
        self.set_reported_part(target, res, None, &events)
    }

    /// Combine ALL named scene parts into a single `PolyMesh`, preserving every part's materials and colors.
    pub fn merged_scene_mesh(&self) -> Result<PolyMesh, SceneError> {
        self.require_unperturbed_session()?;
        if self.parts.is_empty() && self.instances.is_empty() {
            return Err(SceneError::EmptyScene);
        }
        let mut out: Option<PolyMesh> = None;
        for p in self.parts.values() {
            let mesh = with_places(&p.mesh, 1.0, true);
            match &mut out {
                None => out = Some(mesh.into_owned()),
                Some(acc) => acc.append_mesh(&mesh),
            }
        }
        for inst_list in self.instances.values() {
            for inst in inst_list.iter() {
                let transformed = inst.trs.transform_mesh(&with_places(&inst.mesh, 1.0, true));
                match &mut out {
                    None => out = Some(transformed),
                    Some(acc) => acc.append_mesh(&transformed),
                }
            }
        }
        out.ok_or(SceneError::EmptyScene)
    }

    /// Return the requested named part or lightweight instance node (`"s_0"`), or the last
    /// modified part (avoiding exporting leaked temp operands).
    pub fn merged_mesh(&self, part_opt: Option<&str>) -> Result<PolyMesh, SceneError> {
        self.require_unperturbed_session()?;
        if let Some(p) = part_opt {
            if let Some(entry) = self.parts.get(p) {
                return Ok((*entry.mesh).clone());
            }
            if let Some(mesh) = self.resolve_instance_mesh(p) {
                return Ok(mesh);
            }
            return Err(SceneError::UnknownPart(p.to_string(), self.part_list_str()));
        }
        if let Some(entry) = self.last_part_name().and_then(|last| self.parts.get(last)) {
            return Ok((*entry.mesh).clone());
        }
        self.merged_scene_mesh()
    }

    /// Export the part that [`Scene::merged_mesh`] selects to memory, with its name where the format
    /// has one. The formats that need Blender only go to a file.
    pub fn export_part_bytes(&self, ext: &str, part: Option<&str>) -> Result<Vec<u8>, SceneError> {
        let ext = ext.trim_start_matches('.').to_ascii_lowercase();
        match ext.as_str() {
            "glb" => self.export_part_glb_bytes(part),
            "gltf" => crate::export::glb_to_gltf_bytes(&self.export_part_glb_bytes(part)?).map_err(SceneError::OpFailed),
            _ => {
                let mesh = self.merged_mesh(part)?;
                let name = part.or_else(|| self.last_part_name());
                PartInput::new(&mesh, name, self.unit, Some(&self.glb_options(true)))
                    .and_then(|input| write_part_bytes(&ext, &input))
                    .map_err(SceneError::OpFailed)
            }
        }
    }

    pub fn export(
        &self,
        path: &Path,
        part_opt: Option<&str>,
    ) -> Result<MeshInvariants, SceneError> {
        self.require_unperturbed_session()?;
        if let Some(p) = part_opt.or_else(|| self.last_part_name()) {
            let resolved_inst;
            let (mesh_ref, inv): (&PolyMesh, MeshInvariants) = if let Some(entry) = self.parts.get(p) {
                (&entry.mesh, entry.inv.clone())
            } else if let Some(inst_mesh) = self.resolve_instance_mesh(p) {
                let inv = MeshInvariants::compute(&inst_mesh);
                resolved_inst = inst_mesh;
                (&resolved_inst, inv)
            } else {
                return Err(SceneError::UnknownPart(p.to_string(), self.part_list_str()));
            };
            if path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("glb"))
            {
                let bytes = self.export_part_glb_bytes(Some(p))?;
                std::fs::write(path, bytes)
                    .map_err(|e| SceneError::OpFailed(format!("create {}: {e}", path.display())))?;
            } else if path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("gltf"))
            {
                let glb = self.export_part_glb_bytes(Some(p))?;
                let bytes = crate::export::glb_to_gltf_bytes(&glb).map_err(SceneError::OpFailed)?;
                std::fs::write(path, bytes)
                    .map_err(|e| SceneError::OpFailed(format!("create {}: {e}", path.display())))?;
            } else {
                export_mesh_with_options_named(mesh_ref, path, &self.glb_options(true), p)
                    .map_err(SceneError::OpFailed)?;
            }
            return Ok(inv);
        }
        let mesh = self.merged_scene_mesh()?;
        export_mesh_with_options(&mesh, path, &self.glb_options(true))
            .map_err(SceneError::OpFailed)?;
        Ok(MeshInvariants::compute(&mesh))
    }

    /// Build a compact (~80-150 token) spatial & topological observation of the scene.
    pub fn observe(
        &self,
        elapsed_ms: f64,
        prev: Option<&PartStates>,
    ) -> Observation {
        let pose = self.pose();
        let mut invs = BTreeMap::new();
        let mut warnings = self.eval_warnings.clone();
        if self.boolean_approximate
            && !warnings
                .iter()
                .any(|w| w.contains(BOOLEAN_APPROXIMATE_CODE))
        {
            warnings.push(format!("{BOOLEAN_APPROXIMATE_CODE}: scene history includes a Boolean with a shifted tool. Individual affected parts are unknown."));
        }
        warnings.extend(pose.rig.diagnostics.iter().map(ToString::to_string));
        let mut lines = vec![String::new()];

        let mut all_manifold = true;
        let collapse_unchanged = prev.is_some() && self.parts.len() > 2;
        let mut unchanged_names: Vec<&str> = Vec::new();
        let mut diff_parts: Vec<String> = Vec::new();
        for (name, entry) in &self.parts {
            let inv = &entry.inv;
            let mut part_has_issue = false;
            if entry.mesh.faces.is_empty() {
                // Same explanation strict mode gives when it rolls an empty result back (#242).
                all_manifold = false;
                part_has_issue = true;
                warnings.push(format!(
                    "part '{name}' is empty: no geometry is left (for cut/intersect the tool contains the part, \
                     the operands do not overlap, or what remains is thinner than the boolean tolerance)"
                ));
            } else if entry.mesh.is_recorded() && inv.nan_verts == 0 {
                // It is drawn, and nobody asks it to be a solid.
            } else if !inv.watertight
                || !inv.consistent_winding
                || inv.non_manifold_edges > 0
                || inv.nan_verts > 0
                || inv.has_negligible_volume()
            {
                all_manifold = false;
                part_has_issue = true;
                // Repeated observations of an unchanged part should not sort all its edges again.
                // Pinched or NaN vertices have no bad edges to diagnose (#829).
                let diag = entry.checks.bad_edges.get_or_init(|| {
                    if inv.boundary_edges > 0
                        || inv.non_manifold_edges > 0
                        || !inv.consistent_winding
                    {
                        crate::boolean::diagnose_bad_edges(&entry.mesh)
                    } else {
                        None
                    }
                });
                let mut warning = format!(
                    "part '{name}' invalid solid (WT={} CW={} NM={} B={} vol={:.3e})",
                    inv.watertight,
                    inv.consistent_winding,
                    inv.non_manifold_edges,
                    inv.boundary_edges,
                    inv.volume
                );
                if let Some(diag) = diag {
                    warning.push(' ');
                    warning.push_str(diag);
                }
                warnings.push(warning);
            }
            self.check_once(entry);
            let overlap = entry.overlap_check();
            if overlap == OverlapCheck::Overlap {
                all_manifold = false;
                part_has_issue = true;
                warnings.push(format!(
                    "part '{name}' has overlapping/self-intersecting shells ({} components). {OVERLAP_HINT}",
                    inv.components
                ));
            }
            if overlap == OverlapCheck::Unverified {
                part_has_issue = true;
                warnings.push(format!(
                    "part '{name}': shell overlap check unverified (work budget exceeded; {} shells too densely interleaved to verify)",
                    inv.components
                ));
            }
            if overlap != OverlapCheck::Overlap {
                match entry.self_ix_check() {
                    OverlapCheck::Clear => {}
                    OverlapCheck::Overlap => {
                        all_manifold = false;
                        part_has_issue = true;
                        warnings.push(format!("part '{name}' has a self-intersecting surface (faces pass through each other)"));
                    }
                    OverlapCheck::Unverified => {
                        part_has_issue = true;
                        warnings.push(format!("part '{name}': self-intersection check unverified (work budget exceeded)"));
                    }
                }
            }
            if inv.degenerate_faces > 0 && !entry.mesh.is_recorded() {
                part_has_issue = true;
                warnings.push(format!(
                    "part '{name}' has {} micro-sliver faces",
                    inv.degenerate_faces
                ));
            }
            let before = prev.and_then(|state| state.parts.get(name));
            let part_changed = match (prev, before) {
                (Some(state), Some(old)) => {
                    let was = state.motions.get(name).copied().unwrap_or(Motion::REST);
                    let now = pose.of(name).unwrap_or(Motion::REST);
                    let changes = part_changes(old, entry, was != now);
                    if !changes.is_empty() {
                        diff_parts.push(format!("{name}: {changes}"));
                    }
                    !changes.is_empty()
                }
                (Some(_), None) => {
                    diff_parts.push(format!("+{name} (vol={})", DisplayVolume(inv.volume)));
                    true
                }
                (None, _) => true,
            };
            if collapse_unchanged && !part_changed && !part_has_issue {
                unchanged_names.push(name.as_str());
            } else {
                lines.push(inv.summary_line(name));
            }
            invs.insert(name.clone(), inv.clone());
        }
        if !unchanged_names.is_empty() {
            const MAX_LISTED: usize = 12;
            let preview = if unchanged_names.len() <= MAX_LISTED {
                unchanged_names.join(", ")
            } else {
                format!(
                    "{}, +{} more",
                    unchanged_names[..MAX_LISTED].join(", "),
                    unchanged_names.len() - MAX_LISTED
                )
            };
            lines.push(format!(
                "unchanged({}): {} (all WT=ok)",
                unchanged_names.len(),
                preview
            ));
        }

        if !self.instances.is_empty() {
            let total_inst = self.total_instance_count();
            let summary: Vec<String> = self
                .instances
                .iter()
                .map(|(k, v)| {
                    if let Some(g) = v.first().and_then(|e| e.group.as_deref()) {
                        format!("{k} x{} [{g}]", v.len())
                    } else {
                        format!("{k} x{}", v.len())
                    }
                })
                .collect();
            lines.push(format!(
                "instances: {} ({} proto{}: {})",
                total_inst,
                self.instances.len(),
                if self.instances.len() == 1 { "" } else { "s" },
                summary.join(", ")
            ));
        }

        let chord_features = self.compute_chord_feature_reports();
        let mut chord_ok = !self.meta.chord_cap_exceeded;
        for cf in &chord_features {
            if !cf.met {
                chord_ok = false;
                warnings.push(format!(
                    "chord_tol: {} {} (r={:.4}) achieved radial deviation {:.6} > target {:.6}",
                    cf.part, cf.kind, cf.radius, cf.achieved_dev, cf.target_tol
                ));
            }
        }
        // Without strict, a part that is not a solid is accepted. The warnings still say so.
        let ok = !self.strict_manifold || (all_manifold && chord_ok);
        let status = if ok { "OK" } else { "ERR" };
        let inst_suffix = if self.instances.is_empty() {
            String::new()
        } else {
            format!(" insts={}", self.total_instance_count())
        };
        lines[0] = if self.unit == Unit::default() {
            format!(
                "{status} [{elapsed_ms:.2}ms] parts={}{inst_suffix}",
                self.parts.len()
            )
        } else {
            format!(
                "{status} [{elapsed_ms:.2}ms] parts={}{inst_suffix} unit={}",
                self.parts.len(),
                self.unit
            )
        };

        let removed = prev.into_iter().flat_map(|state| state.parts.keys()).filter(|name| !invs.contains_key(*name));
        diff_parts.extend(removed.map(|name| format!("-{name}")));
        let diff = diff_parts.join("; ");
        if !diff.is_empty() {
            lines.push(format!("diff: {diff}"));
        }
        if !warnings.is_empty() {
            lines.push(format!("WARN: {}", warnings.join(" | ")));
        }
        for note in &self.query_notes {
            lines.push(format!("query: {note}"));
        }
        if let Some(sync) = self.sync_status(true) {
            lines.push(sync);
        }

        Observation {
            ok,
            boolean_approximate: self.boolean_approximate,
            elapsed_ms,
            parts: invs,
            diff,
            warnings,
            sections: self.meta.section_reports.clone(),
            chord_features,
            text: lines.join("\n"),
        }
    }

    /// Return a compact invariant & tag report for a single named part or lightweight instance
    /// node (`"s_0"`, #809) for on-demand drill-down.
    pub fn observe_part(&self, name: &str) -> Result<String, SceneError> {
        let summary = if let Some(entry) = self.parts.get(name) {
            entry.inv.summary_line(name)
        } else if let Some(mesh) = self.resolve_instance_mesh(name) {
            MeshInvariants::compute(&mesh).summary_line(name)
        } else {
            return Err(SceneError::UnknownPart(
                name.to_string(),
                self.part_list_str(),
            ));
        };
        let mut lines = vec![summary];
        if self.unit != Unit::default() {
            lines.push(format!("unit={}", self.unit));
        }
        if let Some(sync) = self.sync_status(false) {
            lines.push(sync);
        }
        Ok(lines.join("\n"))
    }

    /// Every part and copy as the contact sweep takes them, in the order of their lowest x.
    fn contact_meshes(&self, include_consumed_helpers: bool) -> Vec<ContactMesh<'_>> {
        let mut entries = Vec::with_capacity(self.parts.len() + self.total_instance_count());
        for (name, part) in &self.parts {
            if !include_consumed_helpers && self.meta.consumed_operands.contains(name) {
                continue;
            }
            entries.push(ContactMesh {
                name,
                set: None,
                source: &part.mesh,
                transform: None,
                bounds: Aabb {
                    min: Vec3::from_array(part.inv.bbox_min),
                    max: Vec3::from_array(part.inv.bbox_max),
                },
                content: part.content,
                transformed: Default::default(),
                surface: Default::default(),
            });
        }
        for (set, instances) in &self.instances {
            let Some(first) = instances.first() else {
                continue;
            };
            let local = first.mesh.aabb();
            for inst in instances.iter() {
                entries.push(ContactMesh {
                    name: &inst.name,
                    set: Some(set),
                    source: &inst.mesh,
                    transform: (!inst.trs.is_identity()).then_some(inst.trs),
                    bounds: inst.trs.transform_aabb(local),
                    content: None,
                    transformed: Default::default(),
                    surface: Default::default(),
                });
            }
        }
        entries.sort_shared_by(|a, b| {
            a.bounds
                .min
                .x
                .total_cmp(&b.bounds.min.x)
                .then_with(|| a.name.cmp(b.name))
        });
        entries
    }

    fn gap_message(gap: &str, intended: bool) -> String {
        if intended {
            format!("micro-gap (min_dist={gap}; intended: reveal)")
        } else {
            format!("unintended micro-gap (min_dist={gap}); seat flush with on()/align() or widen clearance")
        }
    }

    /// Keep every pair in JSON. In the text, say once how many pairs of the same
    /// copies have the same problem. A single clash still names the exact copy.
    pub fn summarize_lint(&self, report: &mut crate::invariants::LintReport) {
        use crate::spatial::ContactKind;
        if self.instances.is_empty() || report.findings.len() < 2 {
            return;
        }
        struct Group {
            index: usize,
            pair: String,
            count: usize,
            some: Vec<String>,
            range: Option<(f64, f64)>,
        }
        // lint emits each gap contact and its finding together, in the same order.
        let mut gaps = report.contacts.iter().filter(|c| c.kind == ContactKind::NearGap);
        let before = report.findings.len();
        let mut groups = HashMap::new();
        let mut counts = Vec::new();
        let mut kept = 0;
        report.findings.retain(|finding| {
            let index = kept;
            kept += 1;
            if !matches!(finding.code.as_str(), "PART_INTERSECTION" | "GRAZING_GAP") {
                return true;
            }
            let distance = if finding.code == "GRAZING_GAP" { gaps.next().map(|c| c.min_distance) } else { None };
            let Some((a, b)) = finding.part.split_once("<->") else { return true };
            let (left, right) = (self.instance_set_with_node(a), self.instance_set_with_node(b));
            if left.is_none() && right.is_none() {
                return true;
            }
            let (a, b) = (left.unwrap_or(a), right.unwrap_or(b));
            let pair = if a <= b { format!("{a}<->{b}") } else { format!("{b}<->{a}") };
            let key = format!("{pair} {} {}", finding.code, finding.severity.as_str());
            let slot = *groups.entry(key).or_insert(counts.len());
            if slot == counts.len() {
                counts.push(Group { index, pair, count: 1, some: vec![finding.part.clone()], range: distance.map(|d| (d, d)) });
                true
            } else {
                let group = &mut counts[slot];
                group.count += 1;
                if group.some.len() < 3 {
                    group.some.push(finding.part.clone());
                }
                if let (Some((lo, hi)), Some(d)) = (&mut group.range, distance) {
                    *lo = lo.min(d);
                    *hi = hi.max(d);
                }
                kept -= 1;
                false
            }
        });
        if kept == before {
            return;
        }
        for Group { index, pair, count, some, range } in counts {
            if count > 1 {
                let finding = &mut report.findings[index];
                let more = if count > some.len() { ", ..." } else { "" };
                finding.part = format!("{pair} ({count} pairs: {}{more})", some.join(", "));
                if let Some((lo, hi)) = range {
                    let gap = format!("{}..{}", length_text(lo, lo, 5), length_text(hi, hi, 5));
                    finding.message = Self::gap_message(&gap, finding.severity == crate::invariants::LintSeverity::Info);
                }
            }
        }
        // These pairs already have a finding. Keep flush and requested disjoint contacts.
        report.contacts.retain(|c| !matches!(c.kind, ContactKind::Intersecting | ContactKind::NearGap));
    }

    /// Run deterministic Layer A geometric craftsmanship lint & pairwise assembly contact graph.
    pub fn lint(&self, opts: crate::invariants::LintOptions) -> crate::invariants::LintReport {
        use crate::invariants::{lint_part, LintFinding, LintReport, LintSeverity};
        use crate::spatial::{classify_contact, ContactKind, PartContact};

        let mut findings: Vec<LintFinding> = Vec::new();
        if self.boolean_approximate {
            findings.push(LintFinding {
                severity: LintSeverity::Warn,
                code: BOOLEAN_APPROXIMATE_CODE.into(),
                part: "scene".into(),
                message: "A Boolean used a shifted tool. Its displacement does not bound the output error.".into(),
            });
        }
        for warn in &self.subsurf_seam_warnings {
            findings.push(LintFinding {
                severity: LintSeverity::Warn,
                code: "SUBSURF_SEAM_WRINKLE".into(),
                part: "scene".into(),
                message: warn.clone(),
            });
        }
        let active_parts: Vec<(&String, &Arc<CachedPart>)> = self
            .parts
            .iter()
            .filter(|(name, _)| {
                opts.include_consumed_helpers || !self.meta.consumed_operands.contains(name.as_str())
            })
            .collect();
        let total_parts = active_parts.len();
        let total_objs = total_parts + self.instances.len();
        if total_objs == 0 {
            findings.push(LintFinding {
                severity: LintSeverity::Warn,
                code: "EMPTY_SCENE".into(),
                part: "scene".into(),
                message: "no parts or instances to check".into(),
            });
        }
        for &(name, entry) in &active_parts {
            // It is drawn, and nobody asks it to be a solid.
            if entry.mesh.is_recorded() {
                continue;
            }
            lint_part(
                name,
                &entry.inv,
                entry.mesh.placement_count,
                &entry.mesh.intents,
                || entry.sealed_cavities(),
                total_objs,
                opts,
                &mut findings,
            );
            if entry.inv.is_valid_solid() {
                self.check_once(entry);
                if entry.overlap_check() == OverlapCheck::Overlap {
                    findings.push(LintFinding {
                        severity: LintSeverity::Warn,
                        code: "OVERLAPPING_SHELLS".into(),
                        part: name.clone(),
                        message: format!(
                            "overlapping multi-shell mesh ({} components overlap; boolean-union or split)",
                            entry.inv.components
                        ),
                    });
                } else if entry.self_ix_check() == OverlapCheck::Overlap {
                    findings.push(LintFinding {
                        severity: LintSeverity::Warn,
                        code: "SELF_INTERSECTION".into(),
                        part: name.clone(),
                        message:
                            "self-intersecting surface (faces of one shell pass through each other)"
                                .into(),
                    });
                }
            }
        }
        for (inst_name, list) in &self.instances {
            if let Some(first) = list.first().filter(|first| !first.mesh.is_recorded()) {
                let inv = MeshInvariants::compute(&first.mesh);
                let cavities = || crate::boolean::count_sealed_cavities(&first.mesh);
                lint_part(
                    inst_name,
                    &inv,
                    first.mesh.placement_count,
                    &first.mesh.intents,
                    cavities,
                    total_objs,
                    opts,
                    &mut findings,
                );
                if inv.is_valid_solid() && !first.mesh.is_person() {
                    let overlap = if inv.components > 1 {
                        crate::boolean::check_overlapping_components(&first.mesh)
                    } else {
                        OverlapCheck::Clear
                    };
                    if overlap == OverlapCheck::Overlap {
                        findings.push(LintFinding {
                            severity: LintSeverity::Warn,
                            code: "OVERLAPPING_SHELLS".into(),
                            part: inst_name.clone(),
                            message: format!(
                                "instance prototype has overlapping shells ({} components)",
                                inv.components
                            ),
                        });
                    } else if crate::boolean::check_self_intersections(
                        &first.mesh,
                        crate::boolean::self_intersection_budget(&first.mesh),
                    ) == OverlapCheck::Overlap
                    {
                        findings.push(LintFinding {
                            severity: LintSeverity::Warn,
                            code: "SELF_INTERSECTION".into(),
                            part: inst_name.clone(),
                            message: "self-intersecting instance prototype".into(),
                        });
                    }
                }
            }
        }

        let entries = self.contact_meshes(opts.include_consumed_helpers);
        let mut scene_bounds = Aabb::empty();
        for entry in &entries {
            scene_bounds.include(entry.bounds.min);
            scene_bounds.include(entry.bounds.max);
        }
        // `DISJOINT` reporting has to look at every pair the budget allows, so it disables the
        // near-window prune instead of silently listing only the pairs that happened to fall in it.
        let margin = if opts.report_disjoint {
            f64::INFINITY
        } else {
            opts.contact_tolerance.map_or(
                opts.grazing_ratio * scene_bounds.size().len().max(1e-9),
                |t| t.max(1e-12),
            )
        };
        const PAIR_BUDGET: usize = 4096;
        const COUNT_PROBE_LIMIT: usize = 65_536;
        let mut candidate_pairs: Vec<(usize, usize)> = Vec::new();
        let mut skipped = 0u64;
        let mut count_probes = 0;
        let mut truncated = false;
        'pairs: for (i, a) in entries.iter().enumerate() {
            for (offset, b) in entries[i + 1..].iter().enumerate() {
                // After the first skipped candidate, bound the work spent on the
                // diagnostic, including comparisons that reject a pair.
                if skipped > 0 {
                    if count_probes == COUNT_PROBE_LIMIT {
                        truncated = true;
                        break 'pairs;
                    }
                    count_probes += 1;
                }
                if b.bounds.min.x > a.bounds.max.x + margin {
                    break;
                }
                if !opts.report_disjoint && !a.bounds.overlaps(&b.bounds, margin) {
                    continue;
                }
                if candidate_pairs.len() == PAIR_BUDGET {
                    if opts.report_disjoint {
                        // Every unordered pair qualifies, even outside the near window.
                        let n = entries.len() as u64;
                        skipped = n * (n - 1) / 2 - PAIR_BUDGET as u64;
                        break 'pairs;
                    }
                    skipped += 1;
                    continue;
                }
                let j = i + 1 + offset;
                if a.name <= b.name {
                    candidate_pairs.push((i, j));
                } else {
                    candidate_pairs.push((j, i));
                }
            }
        }
        candidate_pairs.sort_shared_by(|&(i1, j1), &(i2, j2)| {
            entries[i1]
                .name
                .cmp(entries[i2].name)
                .then_with(|| entries[j1].name.cmp(entries[j2].name))
        });

        let mut contacts = Vec::new();
        for (ia, ib) in candidate_pairs {
            let a = &entries[ia];
            let b = &entries[ib];
            let key = a.content.zip(b.content).map(|(ka, kb)| {
                let tolerance = opts.contact_tolerance.map(f64::to_bits);
                (ka, kb, opts.grazing_ratio.to_bits(), tolerance)
            });
            let known = key.and_then(|k| self.lock_op_cache()?.contact(&k));
            let (kind, dist) = known.unwrap_or_else(|| {
                let found = classify_contact(
                    a.mesh(),
                    b.mesh(),
                    opts.grazing_ratio,
                    opts.contact_tolerance,
                );
                if let Some((k, mut cache)) = key.zip(self.lock_op_cache()) {
                    cache.put_contact(k, found);
                }
                found
            });
            if kind != ContactKind::Disjoint || opts.report_disjoint {
                contacts.push(PartContact {
                    a: a.name.into(),
                    b: b.name.into(),
                    kind,
                    min_distance: dist,
                });
            }
            match kind {
                ContactKind::Intersecting => {
                    let intended = a.source.intents.contains("seated")
                        || b.source.intents.contains("seated");
                    if intended {
                        findings.push(LintFinding {
                            severity: LintSeverity::Info,
                            code: "PART_INTERSECTION".into(),
                            part: format!("{}<->{}", a.name, b.name),
                            message: "parts volumetrically interpenetrate (intended: seated)".into(),
                        });
                    } else {
                        findings.push(LintFinding {
                            severity: LintSeverity::Warn,
                            code: "PART_INTERSECTION".into(),
                            part: format!("{}<->{}", a.name, b.name),
                            message: "parts volumetrically interpenetrate (add clearance or boolean-union)".into(),
                        });
                    }
                }
                ContactKind::NearGap => {
                    let gap = length_text(dist, dist, 5);
                    let intended = a.source.intents.contains("reveal")
                        || b.source.intents.contains("reveal");
                    findings.push(LintFinding {
                        severity: if intended { LintSeverity::Info } else { LintSeverity::Warn },
                        code: "GRAZING_GAP".into(),
                        part: format!("{}<->{}", a.name, b.name),
                        message: Self::gap_message(&gap, intended),
                    });
                }
                ContactKind::FlushContact | ContactKind::Disjoint => {}
            }
        }
        if skipped > 0 {
            let counts = if truncated {
                format!("{PAIR_BUDGET} candidate pairs checked, at least {skipped} skipped")
            } else {
                let total = PAIR_BUDGET as u64 + skipped;
                format!("{PAIR_BUDGET} of {total} candidate pairs checked, {skipped} skipped")
            };
            findings.push(LintFinding {
                severity: LintSeverity::Warn,
                code: "CONTACT_CHECK_INCOMPLETE".into(),
                part: "scene".into(),
                message: format!("contact check reached its pair budget ({counts})"),
            });
        }

        let clean = !findings
            .iter()
            .any(|f| f.severity == LintSeverity::Warn || !f.message.contains("intended:"));
        LintReport {
            clean,
            findings,
            contacts,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lint_tells_a_sealed_void_from_an_inside_out_shell_outside_the_body() {
        let body = crate::primitives::make_box(2.0, 2.0, 2.0, 0);
        let mut void = crate::primitives::make_box(1.0, 1.0, 1.0, 0);
        void.flip_winding();
        let mut hollow = body.clone();
        hollow.append_mesh(&void);
        // Same inward-facing shell, but outside the body: no material around it, so not a void.
        let mut stray = body;
        void.translate(Vec3::new(5.0, 0.0, 0.0));
        stray.append_mesh(&void);
        for (mesh, floating) in [(hollow, false), (stray, true)] {
            let mut s = Scene::new();
            s.set_part("p", mesh).unwrap();
            let report = s.lint(crate::invariants::LintOptions::default());
            assert_eq!(
                report.findings.iter().any(|f| f.code == "FLOATING_SHELL"),
                floating,
                "{:?}",
                report.findings
            );
        }
    }

    #[test]
    fn cached_part_persists_across_snapshots_and_unverified_still_checks_self_ix() {
        let mut s = Scene::new();
        s.strict_manifold = true;
        s.add_box("a", 2.0, 2.0, 2.0, Vec3::ZERO).unwrap();
        let entry_ptr = Arc::clone(s.parts.get("a").unwrap());
        assert_eq!(entry_ptr.checks.overlap.get(), Some(&OverlapCheck::Clear));
        assert_eq!(entry_ptr.checks.self_ix.get(), Some(&OverlapCheck::Clear));

        s.checkpoint("v1");
        s.add_box("a", 4.0, 4.0, 4.0, Vec3::ZERO).unwrap();
        assert!(!Arc::ptr_eq(&entry_ptr, s.parts.get("a").unwrap()));
        s.rollback("v1").unwrap();
        assert!(Arc::ptr_eq(&entry_ptr, s.parts.get("a").unwrap()));

        // Simulate an Unverified multi-shell overlap alongside a self-intersecting single shell:
        // observe() must NOT skip self_ix_check() when overlap is Unverified.
        let mut m = primitives::make_box(2.0, 2.0, 2.0, 1);
        let corner = m
            .verts
            .iter()
            .position(|v| v.x > 0.0 && v.y > 0.0 && v.z > 0.0)
            .unwrap();
        m.verts[corner] = Vec3::new(-3.0, -3.0, -0.2);
        let inv = MeshInvariants::compute(&m);
        let entry = Arc::new(CachedPart::new(
            Arc::new(m),
            inv,
            (false, false),
            Some(OverlapCheck::Unverified),
            None,
        ));
        let mut s2 = Scene::new();
        s2.strict_manifold = true;
        s2.parts.insert("bad".into(), entry);
        let obs = s2.observe(1.0, None);
        assert!(
            !obs.ok,
            "self-intersection must mark ok=false even when overlap is Unverified"
        );
        assert!(
            obs.text.starts_with("ERR [1.00ms]"),
            "obs.text={}",
            obs.text
        );
        assert!(
            obs.warnings.iter().any(|w| w.contains("unverified")),
            "{:?}",
            obs.warnings
        );
        assert!(
            obs.warnings.iter().any(|w| w.contains("self-intersecting")),
            "{:?}",
            obs.warnings
        );
        assert_eq!(
            s2.parts.get("bad").unwrap().checks.self_ix.get(),
            Some(&OverlapCheck::Overlap),
            "self_ix result should be cached after observe()"
        );
    }

    #[test]
    fn linear_operator_invariance_and_scene_lint_hardening() {
        // 1. Negative-determinant Trs::transform_mesh preserves outward winding & positive signed volume
        let base = primitives::make_box(2.0, 3.0, 4.0, 1);
        let refl = Trs {
            translation: [0.0, 0.0, 0.0],
            rotation: [0.0, 0.0, 0.0, 1.0],
            scale: [-1.0, 1.0, 1.0],
        };
        let reflected = refl.transform_mesh(&base);
        let inv_refl = MeshInvariants::compute(&reflected);
        assert!(inv_refl.watertight && inv_refl.consistent_winding);
        assert!((reflected.signed_volume() - 24.0).abs() < 1e-9);

        // 2. Axis-aligned box wall-thickness extraction (zero-direction ray_hits_aabb NaN safety)
        //    and ULP-safe interpolated wall_p01 on <100-face meshes
        let feats = extract_features(&base);
        let wt = feats
            .wall_thickness
            .expect("box should report wall thickness");
        assert!(
            wt.min.is_finite() && (wt.min - 2.0).abs() < 1e-4,
            "wt={wt:?}"
        );
        assert!(wt.p01 >= wt.min && wt.p01 <= wt.median && (wt.median - 3.0).abs() < 1e-4);

        // 3. Micrometer-scale GLB/STL/OBJ import round-trip without weld collapse
        let um_box = primitives::make_box(50.0, 40.0, 30.0, 1);
        let glb =
            crate::export::write_glb_bytes_with_unit(&um_box, true, Unit::Micrometer).unwrap();
        let re_glb = crate::import::read_glb_bytes(&glb).unwrap();
        let inv_glb = MeshInvariants::compute(&re_glb);
        let expected_m3 = 50e-6 * 40e-6 * 30e-6;
        assert!(inv_glb.watertight && ((inv_glb.volume - expected_m3) / expected_m3).abs() < 1e-3);

        let tiny_m = primitives::make_box(5e-5, 4e-5, 3e-5, 1);
        let stl = crate::export::write_stl_binary_bytes(&tiny_m).unwrap();
        let re_stl = crate::import::read_stl_bytes(&stl).unwrap();
        let inv_stl = MeshInvariants::compute(&re_stl);
        assert!(inv_stl.watertight && ((inv_stl.volume - expected_m3) / expected_m3).abs() < 1e-3);

        // 4. Rigid move emits bbox delta in observe().diff
        let mut s = Scene::new();
        s.add_box("b", 2.0, 2.0, 2.0, Vec3::ZERO).unwrap();
        let prev = s.part_states();
        s.transform("b", Vec3::new(5.0, 0.0, 0.0), Vec3::ZERO, Vec3::splat(1.0))
            .unwrap();
        let obs = s.observe(0.1, Some(&prev));
        assert!(obs.diff.contains("b: bbox="), "diff={}", obs.diff);

        // 5. Scene::lint catches non-strict SELF_INTERSECTION
        let mut s_self = Scene::new();
        let mut bad_m = primitives::make_box(2.0, 2.0, 2.0, 1);
        let c = bad_m
            .verts
            .iter()
            .position(|v| v.x > 0.0 && v.y > 0.0 && v.z > 0.0)
            .unwrap();
        bad_m.verts[c] = Vec3::new(-3.0, -3.0, -0.2);
        s_self.set_part("self_ix", bad_m).unwrap();
        let rep_self = s_self.lint(crate::invariants::LintOptions::default());
        assert!(rep_self
            .findings
            .iter()
            .any(|f| f.code == "SELF_INTERSECTION"));
    }

    #[test]
    fn checkpoint_rollback_latest_and_fifo_eviction() {
        let mut s = Scene::new();
        assert!(matches!(
            s.rollback_latest(),
            Err(SceneError::NoCheckpoints)
        ));

        s.add_box("p", 1.0, 1.0, 1.0, Vec3::ZERO).unwrap();
        s.checkpoint("before");
        s.add_box("q", 2.0, 2.0, 2.0, Vec3::ZERO).unwrap();
        s.checkpoint("middle");
        s.add_box("r", 3.0, 3.0, 3.0, Vec3::ZERO).unwrap();

        assert_eq!(s.latest_checkpoint_tag(), Some("middle"));
        let tag = s.rollback_latest().unwrap();
        assert_eq!(tag, "middle");
        assert_eq!(s.part_names(), vec!["p".to_string(), "q".to_string()]);

        // Re-saving an existing tag moves it to the most-recent position.
        s.checkpoint("before");
        assert_eq!(s.latest_checkpoint_tag(), Some("before"));

        // Aborted transactions restore checkpoint recency order too.
        let tx = s.begin_transaction();
        s.checkpoint("transient");
        assert_eq!(s.latest_checkpoint_tag(), Some("transient"));
        s.abort_transaction(tx);
        assert_eq!(s.latest_checkpoint_tag(), Some("before"));

        // Eviction drops the oldest saved checkpoint (not alphabetically first).
        let mut s_evict = Scene::new();
        s_evict.add_box("p", 1.0, 1.0, 1.0, Vec3::ZERO).unwrap();
        s_evict.checkpoint("zzz_oldest");
        for i in 0..64 {
            s_evict.checkpoint(&format!("ckpt_{i:02}"));
        }
        assert!(matches!(
            s_evict.rollback("zzz_oldest"),
            Err(SceneError::UnknownCheckpoint(_, _))
        ));
        assert!(s_evict.rollback("ckpt_00").is_ok());
        assert_eq!(s_evict.latest_checkpoint_tag(), Some("ckpt_63"));
    }

    #[test]
    fn scene_stays_compact_for_enum_variants() {
        let diff = std::mem::size_of::<Scene>().saturating_sub(std::mem::size_of::<PolyMesh>());
        assert!(
            diff < 160,
            "Scene ({}) - PolyMesh ({}) = {diff} bytes; keep under Clippy's 200-byte large_enum_variant threshold",
            std::mem::size_of::<Scene>(),
            std::mem::size_of::<PolyMesh>(),
        );
    }
}
