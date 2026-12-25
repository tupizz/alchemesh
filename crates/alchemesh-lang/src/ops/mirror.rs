//! `| mirror(x)`: the part and its image in a mirror through the origin, across that axis.
//! `union=false` keeps only the image.

use crate::operations::{args, step, Operation};
use alchemesh_core::ops::mirror_mesh;

pub(super) const ROW: Operation = step(&["mirror"], args(2, &["axis: axis", "union: yes = true"]))
    .change(|work, part, given| mirror_mesh(&part, given.get("axis"), given.get("union"), work.origin()));
