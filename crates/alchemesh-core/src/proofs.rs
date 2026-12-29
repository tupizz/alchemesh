//! What was proved about a shape, kept by its corners and faces.
//!
//! A colour, a function or a list does not change them, so the proof is found again without a rule for each
//! step. A shape with room between its faces also keeps it when it is moved, turned or resized as a whole.

use crate::room::CloseFaces;
use std::collections::HashMap;
use std::sync::Arc;

/// Shapes in each half, at about 40 bytes for a shape
const MOST_SHAPES: usize = 2048;
/// Close faces in each half, at 12 bytes for a pair
const MOST_CLOSE: usize = 1 << 18;
/// A solid with fewer faces is checked again in less time than it takes to keep anything.
pub const WORTH_A_PROOF: usize = 1000;

/// No face of the shape crosses another, and no shell overlaps or is inside another.
#[derive(Debug, Clone, Default)]
pub(crate) struct Proof {
    pub(crate) is_clear: bool,
    pub(crate) elsewhere: Elsewhere,
    /// The shape that was only moved, turned or resized to get this one
    pub(crate) placed_from: Option<u128>,
    /// The same as `elsewhere`, found at the first place where a scene without strict showed this shape. The
    /// two are apart because strict looks at the shape itself, before it goes anywhere.
    pub(crate) where_shown: Elsewhere,
}

/// What has to be looked at again when the shape is at another place
#[derive(Debug, Clone, Default)]
pub(crate) enum Elsewhere {
    #[default]
    NobodyLooked,
    Everything,
    Only(Arc<CloseFaces>),
}

/// The shapes of late. When the new half is full the old one is forgotten, so a long session stays within two
/// halves and keeps what it still uses.
#[derive(Debug, Default)]
pub(crate) struct Proofs {
    new: HashMap<u128, Proof>,
    old: HashMap<u128, Proof>,
    /// How many close faces the new half has
    close: usize,
}

impl Proofs {
    pub(crate) fn of(&mut self, shape: u128) -> Proof {
        if let Some(proof) = self.new.get(&shape) {
            return proof.clone();
        }
        let Some(proof) = self.old.remove(&shape) else { return Proof::default() };
        self.keep(shape, proof.clone());
        proof
    }

    pub(crate) fn keep(&mut self, shape: u128, proof: Proof) {
        if (self.new.len() >= MOST_SHAPES || self.close >= MOST_CLOSE) && !self.new.contains_key(&shape) {
            self.old = std::mem::take(&mut self.new);
            self.close = 0;
        }
        for elsewhere in [&proof.elsewhere, &proof.where_shown] {
            if let Elsewhere::Only(close) = elsewhere {
                self.close += close.count();
            }
        }
        self.new.insert(shape, proof);
    }
}
