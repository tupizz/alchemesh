//! The operations that have a file of their own, with everything about each one in it: its row in the
//! table and the code that runs it.
//!
//! To add one, write `name.rs` in this folder and put its name in `operations!` below.
//! `docs/how-to/add-an-operation.md` goes through an example.

use crate::operations::Operation;
use crate::pipeline::resolve_circular_segs;
use alchemesh_core::primitives::MAX_CHORD_SEGS;
use alchemesh_core::Scene;

/// Declares the file of each operation and makes the table of their rows.
macro_rules! operations {
    ($($file:ident),+ $(,)?) => {
        $(mod $file;)+
        pub(crate) const ROWS: &[Operation] = &[$($file::ROW),+];
    };
}

// `r#` is how Rust writes a name that is also one of its own words. The file is `box.rs`.
operations! {
    array,
    r#box,
    cyl,
    inset,
    mirror,
    person,
}

/// What an operation can ask besides its arguments. It cannot reach the parts of the scene: what an
/// operation needs from one comes as an argument.
pub(crate) struct Work<'a> {
    scene: &'a mut Scene,
    origin: u32,
}

impl<'a> Work<'a> {
    pub(crate) fn new(scene: &'a mut Scene, origin: u32) -> Self {
        Self { scene, origin }
    }

    /// The number of this operation, which the faces that it makes keep.
    pub(crate) fn origin(&self) -> u32 {
        self.origin
    }

    /// How many faces a part may have, or 0 for no limit.
    pub(crate) fn max_faces(&self) -> usize {
        self.scene.max_faces_per_part
    }

    /// A file that the host makes, by the name that says what is in it.
    pub(crate) fn made(&self, name: &str) -> Result<impl std::ops::Deref<Target = Vec<u8>>, String> {
        self.scene.made(name)
    }

    /// Says what a person should know about a shape that is made anyway.
    pub(crate) fn warn(&mut self, text: String) {
        self.scene.push_warning(text);
    }

    /// How long a metre is in the unit of the script.
    pub(crate) fn metre(&self) -> f64 {
        1.0 / self.scene.unit.meters_per_unit()
    }

    /// How many sides a circle gets, and the most that it may have. `chord_tol()` can ask for more than
    /// the script wrote. A number out of `least..=most` becomes the nearest one, with a warning.
    pub(crate) fn sides(&mut self, name: &str, radius: f64, wanted: usize, least: usize, most: usize) -> (usize, usize) {
        let sides = resolve_circular_segs(self.scene, name, radius, wanted, least, most);
        (sides, if self.scene.chord_tol().is_some() { MAX_CHORD_SEGS } else { most })
    }
}
