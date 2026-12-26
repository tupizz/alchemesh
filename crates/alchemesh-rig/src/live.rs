//! A rig in the hands of a person: the matrices of now, and new targets for them.

use crate::{Code, Diagnostic, Motion, Rig};

/// It keeps the last good pose. A pose that cannot be is refused, and changes nothing.
#[derive(Debug, Clone)]
pub struct Live {
    rig: Rig,
    matrices: Vec<[f32; 16]>,
}

impl Live {
    /// Starts in the pose that the script asks for, or in the nearest one that the limits allow. The
    /// diagnostics of [`Live::rig`] say what is missing.
    pub fn new(mut rig: Rig) -> Result<Self, String> {
        rig.check()?;
        let (motions, diagnostics) = rig.motions(&[]);
        rig.diagnostics = diagnostics;
        let mut live = Self { matrices: vec![[0.0; 16]; rig.nodes.len()], rig };
        live.place(&motions);
        Ok(live)
    }

    /// The rig as the script wrote it, and what its own pose could not have.
    pub fn rig(&self) -> &Rig {
        &self.rig
    }

    /// From the mesh of each of [`Rig::nodes`] to the scene, column by column.
    pub fn matrices(&self) -> &[[f32; 16]] {
        &self.matrices
    }

    /// Shows the rig with other targets, one for each of [`Rig::aims`]. `None` is the one of the script,
    /// and so is every aim after the end of the list.
    pub fn pose(&mut self, targets: &[Option<[f64; 3]>]) -> Result<(), Vec<Diagnostic>> {
        let locked = self.rig.aims.iter().zip(targets).filter(|(aim, target)| aim.locked && target.is_some_and(|target| target != aim.target));
        let mut refused: Vec<Diagnostic> =
            locked.map(|(aim, _)| Diagnostic { code: Code::Locked, joint: aim.joint.clone(), needed: None, limit: None }).collect();
        let (motions, diagnostics) = self.rig.motions(targets);
        refused.extend(diagnostics);
        if !refused.is_empty() {
            return Err(refused);
        }
        self.place(&motions);
        Ok(())
    }

    fn place(&mut self, motions: &[Motion]) {
        for (matrix, node) in self.matrices.iter_mut().zip(&self.rig.nodes) {
            *matrix = motions[node.joint].of(&node.rest).map(|number| number as f32);
        }
    }
}
