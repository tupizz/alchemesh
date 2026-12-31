//! A person to put in a scene.
//!
//! One body of 36,333 vertices takes a height and a mix of expressions, and bends with 64 joints. Its
//! shape and its weights come from GNM Body by Google, packed by `scripts/person_pack.py` into
//! `assets/person/person.bin`. The crate knows no scene, language or file format.
//!
//! Lengths are metres. A person stands on z = 0, with the hips above the origin, and looks along -y, so
//! that the front view shows the face. Their left hand is at +x.

mod answer;
mod bend;
mod fold;
mod ground;
mod moves;
mod number;
mod pack;
mod points;
mod poses;
mod room;
mod shape;

pub use bend::{Pose, Side};
pub use ground::Ground;
pub use moves::{Act, Hands, Move};
pub use points::Part;
pub use shape::{Shape, Shaped};

use alchemesh_geometry::math::Vec3;

/// How many joints one vertex can follow: what glTF, the engines and the graphics cards have in one set.
pub const MOST_JOINTS: usize = 4;
/// The bones that a vertex follows and how much, in parts of 255.
type Follows = [(u8, u8); MOST_JOINTS];

/// The joint of a person that a pose turns.
#[derive(Debug, Clone, PartialEq)]
pub struct Joint {
    pub name: String,
    /// The joint that carries it, always an earlier one
    pub parent: Option<usize>,
    pub at: Vec3,
}

/// A bone that has its own share of a twist, so that a turned hand does not wring the forearm.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Twist {
    bone: usize,
    /// The joint that it moves with
    follows: usize,
    /// The joint whose twist it shares, and how much of it
    twisted: usize,
    share: f64,
}

/// How far every vertex goes, for one whole step in one direction. A person has forty of these, so the
/// numbers stay as small as they are in the pack.
#[derive(Debug, Clone, Default, PartialEq)]
struct Moves {
    /// The size of 1, in metres
    step: f64,
    ways: Vec<[i16; 3]>,
}

/// One way in which bodies differ.
#[derive(Debug, Clone, Default, PartialEq)]
struct Direction {
    moves: Moves,
    /// How far every joint goes with it
    joints: Vec<Vec3>,
}

/// Hair and brows, which are skin that goes further out and has a region of its own.
#[derive(Debug, Clone, PartialEq)]
struct Haircut {
    name: String,
    moves: Moves,
    /// The region of each face that is one of these, and 0 for the others
    regions: Vec<u8>,
    /// The faces that lie over an ear
    over_ears: Vec<[u32; 4]>,
}

/// Everything that `assets/person/person.bin` has.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Body {
    joints: Vec<Joint>,
    bones: usize,
    twists: Vec<Twist>,
    folds: Vec<fold::Fold>,
    verts: Vec<Vec3>,
    quads: Vec<[u32; 4]>,
    regions: Vec<String>,
    region_of: Vec<u8>,
    weights: Vec<Follows>,
    /// One more metre of skeleton
    taller: Direction,
    /// From -1 to 1
    proportions: Vec<(String, Direction)>,
    haircuts: Vec<Haircut>,
    face_parts: Vec<Direction>,
    /// For each face how much of every part, one face after the other
    mixes: Vec<f64>,
    expressions: Vec<(String, Moves)>,
}

impl Body {
    /// Reads the pack.
    ///
    /// # Errors
    /// Says that the file is not a pack, or is damaged.
    pub fn read(file: &[u8]) -> Result<Self, String> {
        Ok(pack::read(file)?)
    }

    /// The joints that a pose can turn. The ones of the left side start with `left_`.
    #[must_use]
    pub fn joints(&self) -> &[Joint] {
        &self.joints
    }

    /// The place of a joint in [`Body::joints`]. The names are those of the pack, which has them all.
    pub(crate) fn joint(&self, name: &str) -> usize {
        self.joints.iter().position(|joint| joint.name == name).expect("a joint of the pack")
    }

    /// The same for parts of an arm or a leg.
    pub(crate) fn limb<const N: usize>(&self, side: Side, parts: [&str; N]) -> [usize; N] {
        parts.map(|part| self.joint(&[side.name(), "_", part].concat()))
    }

    /// The names of the proportions, for [`Shape::proportions`].
    pub fn proportions(&self) -> impl Iterator<Item = &str> {
        self.proportions.iter().map(|(name, _)| &**name)
    }

    /// The names of the haircuts, for [`Shape::haircut`].
    pub fn haircuts(&self) -> impl Iterator<Item = &str> {
        self.haircuts.iter().map(|cut| &*cut.name)
    }

    /// How many faces there are after the first one, for [`Shape::face`].
    #[must_use]
    pub fn faces(&self) -> usize {
        self.mixes.len() / self.face_parts.len().max(1)
    }

    /// The names of the expressions, for [`Shape::expression`].
    pub fn expressions(&self) -> impl Iterator<Item = &str> {
        self.expressions.iter().map(|(name, _)| &**name)
    }

    /// The faces, seen from outside against the clock.
    #[must_use]
    pub fn quads(&self) -> &[[u32; 4]] {
        &self.quads
    }

    /// What a face shows: `skin`, `top`, `trousers`, `shoes`, `eyes` and so on.
    #[must_use]
    pub fn region(&self, quad: usize) -> &str {
        &self.regions[usize::from(self.region_of[quad])]
    }

    /// The bones that a vertex follows and how much, in parts of 255. The first bones are the joints, and
    /// the ones after them share out the twist of a limb or stand in the middle of a fold.
    #[must_use]
    pub fn weights(&self) -> &[[(u8, u8); MOST_JOINTS]] {
        &self.weights
    }
}
