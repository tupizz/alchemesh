//! `cyl(0.5, 2)`: a cylinder around the origin, along z or along another axis. With few sides it is a
//! prism.

use crate::operations::{args, call, Operation};
use crate::pipeline::stand_along;
use alchemesh_core::primitives::make_cylinder_with_max_segs;

const ARGUMENTS: &[&str] = &[
    "r radius: size",
    "h height len length: size",
    "segs segments sides: whole = 32",
    "axis: axis = z",
    "rot rotate",
    "at center",
    "z0",
];

pub(super) const ROW: Operation = call(&["cyl", "cylinder", "prism"], args(4, ARGUMENTS)).make(|work, given| {
    let radius = given.get("r");
    let (sides, most) = work.sides("cyl", radius, given.get("segs"), 3, 128);
    let mut cylinder = make_cylinder_with_max_segs(radius, given.get("h"), sides, most, work.origin());
    stand_along(&mut cylinder, given.get("axis"));
    Ok(cylinder)
});
