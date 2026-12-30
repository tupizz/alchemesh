//! `| array(3, (2, 0, 0))`: copies of the part in a line, each one a step further.

use crate::operations::{args, step, Operation};
use alchemesh_core::ops::array_linear_bounded;

const ARGUMENTS: &[&str] = &["count n: whole", "step: point", "union: yes = true"];

pub(super) const ROW: Operation = step(&["array", "pattern_linear"], args(3, ARGUMENTS)).change(|work, part, given| {
    array_linear_bounded(&part, given.get("count"), given.get("step"), given.get("union"), work.max_faces_per_part(), work.origin())
});
