//! The operations that have a file of their own, with everything about each one in it: its row in the
//! table and the code that runs it.
//!
//! To add one, write `name.rs` in this folder and put its name in `operations!` below.
//! `docs/how-to/add-an-operation.md` goes through an example.

use crate::operations::Operation;
use crate::pipeline::resolve_circular_segs;
use alchemesh_core::primitives::MAX_CHORD_SEGS;
use alchemesh_core::{PolyMesh, Scene};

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
    pull,
}

/// What an operation can ask besides its arguments. A part of the scene comes as an argument, or by its name
/// when the row of the operation says which ones it needs with `parts`.
pub(crate) struct Work<'a> {
    scene: &'a mut Scene,
    origin: u32,
    target: Option<&'a str>,
}

impl<'a> Work<'a> {
    pub(crate) fn new(scene: &'a mut Scene, origin: u32, target: Option<&'a str>) -> Self {
        Self { scene, origin, target }
    }

    /// The name that the statement gives to what this operation makes, if it does.
    pub(crate) fn target(&self) -> Option<&str> {
        self.target
    }

    /// A part of the scene as it is on this line.
    pub(crate) fn part(&self, name: &str) -> Option<&PolyMesh> {
        self.scene.find_part(name).map(|part| &**part)
    }

    /// The names of the parts for an error, in the order of the script.
    pub(crate) fn part_names(&self) -> Vec<String> {
        self.scene.part_names()
    }

    /// The number of this operation, which the faces that it makes keep.
    pub(crate) fn origin(&self) -> u32 {
        self.origin
    }

    /// How many faces a part may have, or 0 for no limit.
    pub(crate) fn max_faces_per_part(&self) -> usize {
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
