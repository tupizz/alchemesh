//! Animated characters: a GLB with a skin, and what its hands and feet hold on to.
//!
//! [`Model`] opens the file, calculates any moment of any clip as a player does, and saves it again
//! with everything that it did not change. A [`Motion`] says which hand is on what and when. [`Take`]
//! has both and the edits of a person: move the handle, open the gate less, let go sooner. The arms and
//! legs come from [`alchemesh_rig::reach`], and a pose depends only on the file, the motion, the edits
//! and the time.
//!
//! Lengths and axes are the ones of glTF: metres, with Y up.

mod bind;
mod contact;
mod file;
mod model;
mod place;
mod take;

pub use bind::{Bone, Bound};
pub use contact::{Carry, Contact, Hold, Key, Motion, Part, Roll};
pub use model::{Model, Pose};
pub use place::Place;
pub use take::{Edit, Missed, Problem, Take};
