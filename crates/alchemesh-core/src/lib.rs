//! alchemesh-core: Headless, transactional, agent-native 3D polyhedral modeling kernel.
//!
//! Designed around:
//! - Double-precision polyhedral meshes with persistent topological lineage/tags
//! - Semantic & geometric selectors (zero reliance on fragile integer indices)
//! - Tolerance-guided BVH-localized CSG booleans with coplanar tie-breaking, repair, and perturbation retry
//! - Catmull-Clark subdivision, polyhedral bevel, extrude, inset, revolve, sweep, shell, solidify, deformers
//! - Copy-on-write (Arc) transactional snapshots/rollback and automatic topological invariants
//! - Compact (~100-token) spatial/topological observation & delta channel
//! - Native binary GLB (glTF 2.0 Y-up), analytic B-Rep STEP AP214, 3MF, OBJ, and binary STL export
//! - A scene-level model length unit (default metre) that unit-aware exporters (3MF, STEP, GLB) honour

pub(crate) mod codecs;
pub mod change;
pub mod convert;
pub mod export;
mod export_clips;
mod export_motion;
mod export_skin;
pub mod export_opts;
pub mod file_notes;
pub(crate) mod formats;
pub mod fs_roots;
mod image_places;
pub use image_places::lost_image;
pub mod import;
mod glb;
pub mod instancing;
pub mod limits;
pub mod look;
pub mod made;
#[doc(hidden)]
pub mod op_cache;
mod proofs;
mod pattern;
mod pattern_places;
pub mod person;
mod recording;
pub mod render;
pub mod scene;
pub mod screen;
pub mod step_brep;
mod step_facets;
pub mod written;

// The two crates below this one, under the names they have always had here.
#[doc(hidden)]
pub use alchemesh_geometry::bvh4;
pub use alchemesh_geometry::{
    analytic, boolean, heights, influence, invariants, math, mesh, selector, spatial, units,
};
use alchemesh_geometry::fasthash;
#[doc(hidden)]
pub use alchemesh_geometry::room;
#[doc(hidden)]
pub use alchemesh_geometry::sorting;
pub use alchemesh_modeling::{
    boundary, box_grid, bridge, curves, deform, edge_split, features, ops, painted, primitives,
    quad_ring, repair, sketch2d, ttf,
};
pub use alchemesh_surface::{remesh, sdf_blend, uv, uv_policy};
pub use alchemesh_rig as rig;

pub use analytic::{AnalyticSurface, SurfaceRef, MIN_ANALYTIC_CURVED_SEGS};
pub use change::changed_nodes;
pub use codecs::base64_encode;
pub use convert::{
    convert_bytes, convert_file, ConvertError, ConvertOptions, ConvertReport, Encoding, Format,
    PartMode, UpAxis,
};
pub use export_opts::{ExportSettings, GlbOptions};
pub use features::{CylindricalFeature, MeshFeatures, PlanarRegion, WallThicknessReport};
pub use invariants::{
    LintFinding, LintOptions, LintProfile, LintReport, LintSeverity, MeshInvariants,
};
pub use mesh::{
    AlphaRule, DecalAnchor, Face, LineageId, Material, Pivot, PlanarTriangleJoin, PolyMesh, Tag, TangentMode,
    Texture,
};
pub use pattern_places::lay_pattern;
pub use ops::{grid_on_faces, FaceGridOptions};
#[doc(hidden)]
pub use proofs::WORTH_A_PROOF;
pub use render::{BlueprintOptions, FitCalloutSpec, PreviewOptions, RenderMode};
pub use repair::{repair_mesh, RepairOptions, RepairReport};
pub use scene::{
    Observation, PlacedPart, Scene, SceneCamera, SceneError, SceneLight, SceneLightKind, SceneMark, SceneSettings,
    SceneTraces, SectionObservation,
};
pub use sdf_blend::{smooth_boolean, SmoothBoolOp};
pub use selector::{EdgeSelector, FaceSelector};
pub use sketch2d::{
    boolean_2d, chamfer_2d, circle_2d, clip_grid_on_region_2d, ellipse_2d, extrude_region_2d,
    fillet_2d, offset_2d, rect_2d, regpoly_2d, slot_2d, BoolOp2d, JoinStyle2d, Pt2,
};
pub use spatial::{
    is_assembly_connected, slide_clearance, swing_clearance, AnalyticClearanceReport,
    ClearanceReport, ClearanceSource, ContactKind, PartContact, SectionReport,
    SweepClearanceReport,
};
pub use units::Unit;
