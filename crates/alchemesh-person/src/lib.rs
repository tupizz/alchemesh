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
mod moves;
mod number;
mod pack;
mod points;
mod poses;
mod shape;

pub use bend::{Pose, Side};
pub use moves::Move;
pub use points::Part;
pub use shape::{Shape, Shaped};

use alchemesh_geometry::math::Vec3;

/// How many joints one vertex can follow: what glTF, the engines and the graphics cards have in one set.
pub const MOST_JOINTS: usize = 4;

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

/// How far every vertex goes, for one whole step in one direction.
#[derive(Debug, Clone, PartialEq)]
struct Moves(Vec<Vec3>);

/// Everything that `assets/person/person.bin` has.
#[derive(Debug, Clone, PartialEq)]
pub struct Body {
    joints: Vec<Joint>,
    bones: usize,
    twists: Vec<Twist>,
    folds: Vec<fold::Fold>,
    verts: Vec<Vec3>,
    quads: Vec<[u32; 4]>,
    regions: Vec<String>,
    region_of: Vec<u8>,
    weights: Vec<[(u8, u8); MOST_JOINTS]>,
    taller: Moves,
    taller_joints: Vec<Vec3>,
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

    /// The names of the expressions, for [`Shape::face`].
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
