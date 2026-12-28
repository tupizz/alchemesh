//! Animated characters: a GLB with a skin, and what its hands and feet hold on to.
//!
//! [`Model`] opens the file, calculates any moment of any clip as a player does, and saves it again
//! with everything that it did not change. A [`Motion`] says which hand is on what and when. [`Take`]
//! has both and the edits of a person: move the handle, open the gate less, let go sooner. The arms and
//! legs come from [`alchemesh_rig::reach`], and a pose depends only on the file, the motion, the edits
//! and the time.
//!
//! A [`Rig`] makes such a file out of a still scene: its groups are the bones, and it says which parts bend
//! between two of them and what the clips do.
//!
//! Lengths and axes are the ones of glTF: metres, with Y up.

mod bind;
mod contact;
mod file;
mod model;
mod place;
mod rig;
mod take;

pub use bind::{Bone, Bound};
pub use contact::{Carry, Contact, Hold, Key, Motion, Part, Roll};
pub use model::{Model, Pose};
pub use place::Place;
pub use rig::{Bend, Recorded, Rig, Track};
pub use take::{Edit, Missed, Problem, Take};
