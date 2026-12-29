//! The joints of a scene: which parts each one holds, and the scene with every part where they take it.
//!
//! The parts keep the shape and the place that the script gives them. So a joint costs nothing until
//! something shows the scene, and a measure is the one of the part at rest.

use super::{CachedPart, Scene, SceneError};
use crate::invariants::MeshInvariants;
use crate::math::Vec3;
use crate::rig::{Aim, Diagnostic, Joint, Limb, Motion, Rig};
use crate::sorting::map_of;
use std::borrow::Cow;
use std::collections::BTreeMap;
use std::sync::Arc;

/// What the script says about joints.
#[derive(Debug, Clone, Default)]
pub(super) struct Joints {
    joints: Vec<Joint>,
    aims: Vec<Aim>,
    limbs: Vec<Limb>,
    /// The joint that holds each part or set of copies, by its place in `joints`
    held: BTreeMap<String, usize>,
}

/// Where the joints of a scene are now.
pub(crate) struct Pose<'a> {
    pub(crate) rig: Rig,
    motions: Vec<Motion>,
    held: &'a BTreeMap<String, usize>,
}

impl Pose<'_> {
    /// The joint that holds a part or a set of copies, and how it moves it.
    pub(crate) fn joint_of(&self, part: &str) -> Option<(usize, Motion)> {
        self.held.get(part).map(|joint| (*joint, self.motions[*joint]))
    }

    /// Capture just the held parts. The scene can reassign them before the next observation.
    pub(super) fn part_motions(&self) -> BTreeMap<String, Motion> {
        map_of(self.held.iter().map(|(name, &joint)| (name.clone(), self.motions[joint])))
    }

    pub(crate) fn of(&self, part: &str) -> Option<Motion> {
        self.joint_of(part).map(|(_, motion)| motion)
    }
}

impl Scene {
    /// Adds a joint that holds these parts and sets of copies. One of the same name is replaced.
    pub fn add_joint(&mut self, joint: Joint, parts: &[&str]) -> Result<(), SceneError> {
        joint.check().map_err(SceneError::OpFailed)?;
        let Joints { joints, held, .. } = &self.meta.joints;
        let place = joints.iter().position(|known| known.name == joint.name).unwrap_or(joints.len());
        for part in parts {
            if !self.parts.contains_key(*part) && !self.instances.contains_key(*part) {
                return Err(SceneError::UnknownPart(part.to_string(), self.part_list_str()));
            }
            if let Some(other) = held.get(*part).filter(|other| **other != place) {
                return Err(SceneError::OpFailed(format!("'{part}' is already on '{}', and a part has one joint", joints[*other].name)));
            }
        }
        let Joints { joints, held, .. } = &mut self.meta.joints;
        match joints.get_mut(place) {
            Some(known) => {
                *known = joint;
                held.retain(|_, at| *at != place);
            }
            None => joints.push(joint),
        }
        held.extend(parts.iter().map(|part| (part.to_string(), place)));
        self.revision += 1;
        Ok(())
    }

    /// Turns a joint to a point. What the joint followed before is replaced.
    pub fn add_aim(&mut self, aim: Aim) -> Result<(), SceneError> {
        aim.check().map_err(SceneError::OpFailed)?;
        let Joints { joints, aims, .. } = &mut self.meta.joints;
        if !joints.iter().any(|known| known.name == aim.joint) {
            return Err(SceneError::OpFailed(format!("there is no joint '{}' to aim", aim.joint)));
        }
        match aims.iter_mut().find(|known| known.joint == aim.joint) {
            Some(known) => *known = aim,
            None => {
                self.meta.joints.free(&[&aim.joint]);
                self.meta.joints.aims.push(aim);
            }
        }
        self.revision += 1;
        Ok(())
    }

    /// Bends two joints so that a point comes to a target. What the two followed before is replaced.
    pub fn add_limb(&mut self, limb: Limb) -> Result<(), SceneError> {
        limb.check(&self.meta.joints.joints).map_err(SceneError::OpFailed)?;
        self.meta.joints.free(&limb.joints().collect::<Vec<_>>());
        self.meta.joints.limbs.push(limb);
        self.revision += 1;
        Ok(())
    }

    pub fn joints(&self) -> &[Joint] {
        &self.meta.joints.joints
    }

    /// The target that a joint gives its name to, and whether it is locked.
    pub fn target_of(&self, joint: &str) -> Option<([f64; 3], bool)> {
        let rig = self.meta.joints.rig();
        let found = rig.targets().find(|(name, ..)| *name == joint);
        found.map(|(_, target, locked)| (target, locked))
    }

    /// What the target of a joint asks for and the pose cannot give, also at the hand of a limb.
    pub fn problem_of(&self, joint: &str) -> Option<Diagnostic> {
        let limb = self.meta.joints.limbs.iter().find(|limb| limb.joint == joint);
        let is_its_own = |problem: &Diagnostic| problem.joint == joint || limb.is_some_and(|limb| limb.joints().any(|own| own == problem.joint));
        self.joint_problems().into_iter().find(is_its_own)
    }

    pub(crate) fn pose(&self) -> Pose<'_> {
        let mut rig = self.meta.joints.rig();
        let (motions, diagnostics) = rig.motions(&[]);
        rig.diagnostics = diagnostics;
        Pose { rig, motions, held: &self.meta.joints.held }
    }

    /// What the targets ask for and the joints cannot give.
    pub fn joint_problems(&self) -> Vec<Diagnostic> {
        self.pose().rig.diagnostics
    }

    /// The scene with every part where its joint takes it, as a file and a picture have it.
    pub fn posed(&self) -> Cow<'_, Self> {
        let pose = self.pose();
        if pose.held.is_empty() {
            return Cow::Borrowed(self);
        }
        let mut posed = self.clone();
        for (name, part) in &mut posed.parts {
            let Some(motion) = pose.of(name) else { continue };
            let mut mesh = (*part.mesh).clone();
            mesh.turn(&motion.turn);
            mesh.translate(Vec3::from_array(motion.shift));
            let inv = MeshInvariants::compute(&mesh);
            let moved = CachedPart::new(Arc::new(mesh), inv, part.certs, None, None);
            *part = Arc::new(CachedPart { track: part.track.clone(), ..moved });
        }
        for (set, copies) in &mut posed.instances {
            let Some(motion) = pose.of(set) else { continue };
            for copy in Arc::make_mut(copies) {
                copy.trs = copy.trs.then_turned_by(&motion.turn).then_moved(Vec3::from_array(motion.shift));
            }
        }
        // It is there already, so nothing may take it there again.
        posed.meta.joints = Joints::default();
        Cow::Owned(posed)
    }
}

impl Joints {
    fn rig(&self) -> Rig {
        Rig { joints: self.joints.clone(), aims: self.aims.clone(), limbs: self.limbs.clone(), ..Rig::default() }
    }

    /// Forgets the targets of these joints. A limb goes as a whole.
    fn free(&mut self, joints: &[&str]) {
        self.aims.retain(|aim| !joints.contains(&&*aim.joint));
        self.limbs.retain(|limb| !limb.joints().any(|joint| joints.contains(&joint)));
    }
}
