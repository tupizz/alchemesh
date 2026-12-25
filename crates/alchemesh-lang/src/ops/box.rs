//! `box(2, 3, 1)`: a box around the origin. A size that is missing is the same as the one before it.

use crate::operations::{args, call, Operation};
use alchemesh_core::primitives::make_box;

const ARGUMENTS: &[&str] = &[
    "sx x w width: number",
    "sy y d depth: number = sx",
    "sz z h height: number = sy",
    "rot rotate",
    "at center",
    "z0",
];

pub(super) const ROW: Operation = call(&["box"], args(3, ARGUMENTS)).make(|work, given| {
    let (sx, sy, sz): (f64, f64, f64) = (given.get("sx"), given.get("sy"), given.get("sz"));
    // Not of the kind `size`, because the three sizes go in one message, which `Scene::add_box` and
    // Alchemesh-DSL also give.
    if [sx, sy, sz].iter().any(|size| !size.is_finite() || *size <= 1e-9) {
        return Err(format!("box requires finite dimensions > 1e-9 (sx={sx}, sy={sy}, sz={sz})"));
    }
    Ok(make_box(sx, sy, sz, work.origin()))
});
