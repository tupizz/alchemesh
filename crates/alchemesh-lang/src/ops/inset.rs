//! `| inset(top, 0.1)`: a smaller face inside of each selected one. `depth` also moves it out, or in when
//! it is negative.

use crate::operations::{args, step, Operation};
use alchemesh_core::ops::inset_faces;
use alchemesh_core::FaceSelector;

const ARGUMENTS: &[&str] = &["faces: faces", "amt amount: number", "depth: number = 0"];

pub(super) const ROW: Operation = step(&["inset"], args(3, ARGUMENTS)).cached().refines().change(|work, part, given| {
    let faces: FaceSelector = given.get("faces");
    inset_faces(&part, &faces, given.get("amt"), given.get("depth"), work.origin())
});
