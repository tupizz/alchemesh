//! Bounded cache of expensive modeling operations for long-lived sessions.
//!
//! An agent refining a model sends the same script again and again with small edits. Operation
//! ids keep growing between those runs, so the inputs are never bit-identical; but an id is only
//! a label, compared for equality and order. Keys therefore use the position of an id among the
//! ids of the inputs, or its distance from the scene's operation counter when it is newer than
//! that, and a hit renames the ids of the stored result to the current ones: the mesh is exactly
//! the one a fresh computation returns.
//!
//! Off by default. [`crate::Scene::enable_op_cache`] turns it on.

use crate::boolean::OverlapCheck;
use crate::mesh::{Face, PolyMesh};
use crate::scene::PartChecks;
use crate::spatial::ContactKind;
use crate::MeshInvariants;
use std::collections::HashMap;
use std::mem::size_of;
use std::sync::Arc;

pub use alchemesh_geometry::op_key::{OpKey, OpKeyBuilder};

type Certs = Option<(bool, bool)>;
type Checks = (Option<OverlapCheck>, Option<OverlapCheck>);

/// Part verdicts kept (a few hundred bytes each).
const MAX_PARTS: usize = 256;
/// Contact results kept (under 100 bytes each).
const MAX_CONTACTS: usize = 4096;

#[derive(Debug)]
struct OpEntry {
    mesh: PolyMesh,
    certs: Certs,
    checks: Checks,
    notes: Vec<String>,
    /// Ids of the inputs, the scene's operation counter before the call and how far it moved it.
    ids: Vec<u32>,
    base: u32,
    used: u32,
    bytes: usize,
    last_use: u64,
}

/// What a part's strict validation and invariant pass found, valid for one mesh content.
#[derive(Debug, Clone)]
pub(crate) struct PartVerdict {
    pub(crate) inv: MeshInvariants,
    pub(crate) certs: (bool, bool),
    pub(crate) given: Checks,
    pub(crate) checks: Arc<PartChecks>,
}

/// Two part contents, grazing ratio and absolute tolerance.
type ContactKey = (u128, u128, u64, Option<u64>);

#[derive(Debug, Default)]
pub(crate) struct OpCache {
    ops: HashMap<u128, OpEntry>,
    parts: HashMap<u128, PartVerdict>,
    contacts: HashMap<ContactKey, (ContactKind, f64)>,
    budget: usize,
    bytes: usize,
    clock: u64,
}

/// A stored result with ids renamed for the current scene.
pub(crate) struct OpHit {
    pub(crate) mesh: PolyMesh,
    pub(crate) certs: Certs,
    pub(crate) checks: Checks,
    pub(crate) notes: Vec<String>,
    pub(crate) used: u32,
}

impl OpCache {
    pub(crate) fn new(budget: usize) -> Self {
        Self {
            budget,
            ..Self::default()
        }
    }

    pub(crate) fn get(&mut self, key: &OpKey) -> Option<OpHit> {
        self.clock += 1;
        let e = self.ops.get_mut(&key.hash)?;
        e.last_use = self.clock;
        let mut mesh = e.mesh.clone();
        let mut last = (u32::MAX, 0);
        for f in &mut mesh.faces {
            if f.op_id != last.0 {
                let id = f.op_id;
                let now = if id > e.base {
                    key.base.checked_add(id - e.base)?
                } else {
                    key.ids[e.ids.iter().position(|&x| x == id)?]
                };
                last = (id, now);
            }
            f.op_id = last.1;
        }
        Some(OpHit {
            mesh,
            certs: e.certs,
            checks: e.checks,
            notes: e.notes.clone(),
            used: e.used,
        })
    }

    pub(crate) fn put(
        &mut self,
        key: OpKey,
        (mesh, certs, checks): (&PolyMesh, Certs, Checks),
        notes: &[String],
        used: u32,
    ) {
        // Copying a mesh that does not fit takes its memory a second time for nothing.
        if mesh.faces.len() * size_of::<Face>() > self.budget / 2 {
            return;
        }
        // A copy has none of the room that the lists of the mesh reserved while they grew.
        let mesh = mesh.clone();
        let bytes = mesh.heap_bytes();
        // Every id of the result must be new or one of the inputs'.
        let known = |id: u32| id > key.base || key.ids.contains(&id);
        let mut last = None;
        let ids_ok = mesh.faces.iter().all(|f| {
            last == Some(f.op_id) || {
                last = Some(f.op_id);
                known(f.op_id)
            }
        });
        if bytes > self.budget / 2 || !ids_ok {
            return;
        }
        self.clock += 1;
        let entry = OpEntry {
            mesh,
            certs,
            checks,
            notes: notes.to_vec(),
            ids: key.ids,
            base: key.base,
            used,
            bytes,
            last_use: self.clock,
        };
        self.bytes += bytes;
        if let Some(old) = self.ops.insert(key.hash, entry) {
            self.bytes -= old.bytes;
        }
        while self.bytes > self.budget {
            let Some((&oldest, _)) = self.ops.iter().min_by_key(|(_, e)| e.last_use) else {
                break;
            };
            if let Some(old) = self.ops.remove(&oldest) {
                self.bytes -= old.bytes;
            }
        }
    }

    pub(crate) fn contact(&self, key: &ContactKey) -> Option<(ContactKind, f64)> {
        self.contacts.get(key).copied()
    }

    pub(crate) fn put_contact(&mut self, key: ContactKey, found: (ContactKind, f64)) {
        if self.contacts.len() >= MAX_CONTACTS {
            self.contacts.clear();
        }
        self.contacts.insert(key, found);
    }

    pub(crate) fn part(&self, key: &OpKey) -> Option<PartVerdict> {
        self.parts.get(&key.hash).cloned()
    }

    pub(crate) fn put_part(&mut self, key: &OpKey, verdict: PartVerdict) {
        if self.parts.len() >= MAX_PARTS {
            self.parts.clear();
        }
        self.parts.insert(key.hash, verdict);
    }
}
