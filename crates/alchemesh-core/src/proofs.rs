//! What was proved about a shape, kept by its corners and faces.
//!
//! A colour, a function or a list does not change them, so the proof is found again without a rule for each
//! step. A shape with room between its faces also keeps it when it is moved, turned or resized as a whole.

use std::collections::HashMap;

/// Shapes in each half, at about 40 bytes for a shape
const MOST_SHAPES: usize = 2048;

/// No face of the shape crosses another, and no shell overlaps or is inside another.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Proof {
    pub(crate) is_clear: bool,
    /// Whether that stays true at every place. `None` when nobody looked.
    pub(crate) at_every_place: Option<bool>,
}

/// The shapes of late. When the new half is full the old one is forgotten, so a long session stays within two
/// halves and keeps what it still uses.
#[derive(Debug, Default)]
pub(crate) struct Proofs {
    new: HashMap<u128, Proof>,
    old: HashMap<u128, Proof>,
}

impl Proofs {
    pub(crate) fn of(&mut self, shape: u128) -> Proof {
        if let Some(&proof) = self.new.get(&shape) {
            return proof;
        }
        let Some(proof) = self.old.remove(&shape) else { return Proof::default() };
        self.keep(shape, proof);
        proof
    }

    pub(crate) fn keep(&mut self, shape: u128, proof: Proof) {
        if self.new.len() >= MOST_SHAPES && !self.new.contains_key(&shape) {
            self.old = std::mem::take(&mut self.new);
        }
        self.new.insert(shape, proof);
    }
}
