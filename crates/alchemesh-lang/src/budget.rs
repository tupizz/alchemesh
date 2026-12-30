//! How much work one evaluation may do.
//!
//! Everything that a script can repeat is counted here, in one number, so a scene is refused for
//! what it costs and not for how it is written. A unit is about the time and the memory of one
//! number: each value that is calculated is one, and so is each list item that is made or copied.
//!
//! The count depends only on the script and on the scene that it starts from. It is never a time,
//! so a script gets the same answer on a slow computer, on a fast one and in a browser.

use alchemesh_core::PolyMesh;

/// Well above what the heaviest scene that we have needs, an armchair painted by formulas. What this
/// many units can make still fits in the 4 GB that a browser gives.
const LIMIT: usize = limit!(work);

/// How many bytes of a text count for one unit.
pub(crate) const TEXT: usize = 16;

/// A line that a call adds to the answer, such as a measure or a warning. Someone has to read it.
const LINE: usize = 1000;

/// A copy that a step places again: the three numbers of its place, the four of its turn and the three of
/// its size.
pub(crate) const COPY: usize = 10;

/// What a mesh takes to read or to make. A face is worth about three numbers and a vertex four, and a
/// list of tiny meshes still fills the memory, so each one costs something before its first face.
pub(crate) fn mesh_units(mesh: &PolyMesh) -> usize {
    SAME_MESH + 3 * mesh.faces.len() + 4 * mesh.verts.len()
}

/// A mesh that goes in or out of a function of the script. It is the same one, and who made it paid for it.
pub(crate) const SAME_MESH: usize = 40;

/// What an evaluation has spent.
#[derive(Default)]
pub(crate) struct WorkBudget {
    spent: usize,
}

impl WorkBudget {
    pub(crate) fn spent(&self) -> usize {
        self.spent
    }

    pub(crate) fn fits(&self, units: usize) -> bool {
        self.spent.saturating_add(units) <= LIMIT
    }

    pub(crate) fn spend(&mut self, units: usize, line: usize) -> Result<(), String> {
        let allowed = self.check(units, line);
        self.spent = self.spent.saturating_add(units);
        allowed
    }

    /// The error of [`Self::spend`] without spending. For what is counted after it is made and could
    /// take all the memory before that.
    pub(crate) fn check(&self, units: usize, line: usize) -> Result<(), String> {
        if self.fits(units) {
            return Ok(());
        }
        Err(Self::refusal(line))
    }

    pub(crate) fn left(&self) -> usize {
        LIMIT.saturating_sub(self.spent)
    }

    pub(crate) fn refusal(line: usize) -> String {
        format!(
            "line {line}: the script needs more than its work budget of {LIMIT} units (values, list items, faces). \
             Repeat less, place copies with inst(), or split it across eval calls"
        )
    }

    pub(crate) fn spend_lines(&mut self, lines: usize, line: usize) -> Result<(), String> {
        self.spend(lines.saturating_mul(LINE), line)
    }

    /// Counts again what a result took when it was calculated. Ask [`Self::fits`] first.
    pub(crate) fn replay(&mut self, units: usize) {
        self.spent += units;
    }
}
