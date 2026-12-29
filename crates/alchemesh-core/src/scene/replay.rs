//! What a live session needs from a scene to put a result back without calculating it again.
//!
//! A part keeps its checks and its operation ids. An id is only a label, compared for equality and
//! order, so a part that comes back in a script with more operations before it gets the ids that a
//! fresh calculation gives, and keeps everything else.

use super::{CachedPart, KnownChecks, Scene, SceneError, SectionObservation};
use crate::export_opts::ExportSettings;
use crate::invariants::MeshInvariants;
use crate::mesh::PolyMesh;
use crate::units::Unit;
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use std::sync::Arc;

/// A part of a scene, with its checks. Copies are cheap.
#[derive(Debug, Clone)]
pub struct PlacedPart(Arc<CachedPart>);

impl PlacedPart {
    pub fn mesh(&self) -> &Arc<PolyMesh> {
        &self.0.mesh
    }

    /// Whether both are the same part, and not two equal ones.
    pub fn is(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }

    /// The same part around `mesh`, which differs only in operation ids.
    #[must_use]
    pub fn with_ids_of(&self, mesh: Arc<PolyMesh>) -> Self {
        let CachedPart { inv, certs, given, checks, content, mesh: _, track: _ } = &*self.0;
        Self(Arc::new(CachedPart {
            mesh,
            inv: inv.clone(),
            certs: *certs,
            given: *given,
            checks: Arc::clone(checks),
            content: *content,
            track: None,
        }))
    }

    /// The same part at another place, where `mesh` is.
    #[must_use]
    pub fn moved(&self, mesh: Arc<PolyMesh>) -> Self {
        let CachedPart { inv, certs, given, .. } = &*self.0;
        let bounds = mesh.aabb();
        let inv = MeshInvariants { bbox_min: bounds.min.to_array(), bbox_max: bounds.max.to_array(), size: bounds.size().to_array(), ..inv.clone() };
        Self(Arc::new(CachedPart { mesh, inv, certs: *certs, given: *given, checks: Arc::default(), content: None, track: None }))
    }
}

/// What the result of an operation depends on besides its values.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SceneSettings {
    unit: Unit,
    export: ExportSettings,
    chord_tol: Option<f64>,
    strict: bool,
    max_faces: usize,
    /// What earlier operations already caused: they change what the next one reports.
    approximate: bool,
    chord_cap_exceeded: bool,
}

/// How many times a scene read attached files and files of the disk.
#[derive(Debug, Default)]
pub struct FileReads {
    attached: AtomicU32,
    disk: AtomicU32,
}

impl FileReads {
    pub(super) fn count_attached(&self) {
        self.attached.fetch_add(1, Relaxed);
    }

    pub(super) fn count_disk(&self) {
        self.disk.fetch_add(1, Relaxed);
    }
}

/// See [`Scene::mark`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SceneMark {
    op_counter: u32,
    revision: u64,
    settings: SceneSettings,
    notes: usize,
    warnings: usize,
    seams: usize,
    sections: usize,
    nodes: usize,
    checkpoint: u64,
    attached: u32,
    disk: u32,
}

/// What a calculation left in the scene besides its value.
#[derive(Debug, Clone, Default)]
pub struct SceneTraces {
    /// How many operation ids it took.
    pub ops: u32,
    /// Whether it read an attached file.
    pub reads_attached: bool,
    /// How many times it changed the scene, besides the sets of copies that it leaves.
    pub revisions: u64,
    approximate: bool,
    chord_cap_exceeded: bool,
    notes: Vec<String>,
    warnings: Vec<String>,
    seams: Vec<String>,
    sections: Vec<SectionObservation>,
}

impl SceneTraces {
    /// Whether it left a text, which can name a line of the script.
    pub fn has_text(&self) -> bool {
        !(self.notes.is_empty() && self.warnings.is_empty() && self.seams.is_empty())
    }
}

impl Scene {
    pub fn settings(&self) -> SceneSettings {
        SceneSettings {
            unit: self.unit,
            export: self.export_settings,
            chord_tol: self.meta.chord_tol,
            strict: self.strict_manifold,
            max_faces: self.max_faces_per_part,
            approximate: self.boolean_approximate,
            chord_cap_exceeded: self.meta.chord_cap_exceeded,
        }
    }

    /// Count the files that this scene and its copies read from now on.
    pub fn count_file_reads(&mut self) {
        self.meta.file_reads = Some(Arc::default());
    }

    /// State to compare with after a calculation, to see what it did besides its value.
    pub fn mark(&self) -> SceneMark {
        let reads = self.meta.file_reads.as_deref();
        let read = |count: fn(&FileReads) -> &AtomicU32| reads.map_or(0, |reads| count(reads).load(Relaxed));
        SceneMark {
            op_counter: self.op_counter,
            revision: self.revision,
            settings: self.settings(),
            notes: self.query_notes.len(),
            warnings: self.eval_warnings.len(),
            seams: self.subsurf_seam_warnings.len(),
            sections: self.meta.section_reports.len(),
            nodes: self.meta.cameras.len() + self.meta.lights.len(),
            checkpoint: self.history.snapshots.values().map(|snapshot| snapshot.saved_seq).max().unwrap_or(0),
            attached: read(|reads| &reads.attached),
            disk: read(|reads| &reads.disk),
        }
    }

    /// What happened since `mark`. `None` when it is more than [`Scene::leave_traces`] can repeat:
    /// a part, a setting, a camera or a checkpoint that changed, or a file read from the disk. `placed` is how
    /// many of the changes only placed copies, which the caller can repeat.
    pub fn traces_since(&self, mark: &SceneMark, placed: u64) -> Option<SceneTraces> {
        let now = self.mark();
        let (before, after) = (mark.settings, now.settings);
        let settled = SceneSettings { approximate: true, chord_cap_exceeded: true, ..before };
        let same = settled == SceneSettings { approximate: true, chord_cap_exceeded: true, ..after }
            && (after.approximate || !before.approximate)
            && (after.chord_cap_exceeded || !before.chord_cap_exceeded)
            && now.revision == mark.revision + placed
            && now.nodes == mark.nodes
            && now.checkpoint == mark.checkpoint
            && now.disk == mark.disk;
        same.then_some(())?;
        Some(SceneTraces {
            ops: now.op_counter.checked_sub(mark.op_counter)?,
            reads_attached: now.attached != mark.attached,
            revisions: placed,
            approximate: after.approximate,
            chord_cap_exceeded: after.chord_cap_exceeded,
            notes: self.query_notes.get(mark.notes..)?.to_vec(),
            warnings: self.eval_warnings.get(mark.warnings..)?.to_vec(),
            seams: self.subsurf_seam_warnings.get(mark.seams..)?.to_vec(),
            sections: self.meta.section_reports.get(mark.sections..)?.to_vec(),
        })
    }

    /// Leave the same traces again.
    pub fn leave_traces(&mut self, traces: &SceneTraces) {
        self.op_counter += traces.ops;
        self.revision += traces.revisions;
        self.boolean_approximate |= traces.approximate;
        self.meta.chord_cap_exceeded |= traces.chord_cap_exceeded;
        self.query_notes.extend_from_slice(&traces.notes);
        self.eval_warnings.extend_from_slice(&traces.warnings);
        self.subsurf_seam_warnings.extend_from_slice(&traces.seams);
        self.meta.section_reports.extend_from_slice(&traces.sections);
    }

    /// How many operation ids were given.
    pub fn op_count(&self) -> u32 {
        self.op_counter
    }

    /// Count the ids that an operation gave to the faces of `mesh` besides its own. A Boolean of many
    /// pieces gives one to each join, and the next operation must not give the same again.
    pub fn count_ops_of(&mut self, mesh: &PolyMesh) {
        self.op_counter = mesh.faces.iter().map(|face| face.op_id).fold(self.op_counter, u32::max);
    }

    pub fn placed_part(&self, name: &str) -> Option<PlacedPart> {
        self.parts.get(name).map(|part| PlacedPart(Arc::clone(part)))
    }

    /// Put a part that this session already checked, with the same settings.
    pub fn place_part(&mut self, name: &str, part: &PlacedPart) -> Result<(), SceneError> {
        self.check_part_name(name)?;
        self.insert_part(name.to_string(), Arc::clone(&part.0));
        Ok(())
    }

    /// Like [`Scene::part_checks_for_arc`], without what was found after the part was made. A scene
    /// that was observed knows more about its parts than a script that runs for the first time.
    pub fn first_part_checks_for_arc(&self, name: &str, arc: &Arc<PolyMesh>) -> Option<KnownChecks> {
        let part = self.parts.get(name)?;
        Arc::ptr_eq(&part.mesh, arc).then_some(part.given)
    }
}
