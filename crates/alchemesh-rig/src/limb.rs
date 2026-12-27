//! The turns of two joints that bring a point to its target, with both bones as long as they are.

use crate::reach::{direction, length, reach};
use crate::solve::around;
use crate::{finite, Code, Diagnostic, Joint, Limb, Motion};
use alchemesh_geometry::math::Vec3;

impl Limb {
    /// The two joints by their places in the list, first the one of the shoulder.
    pub(crate) fn places(&self, joints: &[Joint]) -> Result<[usize; 2], String> {
        let Self { joint, from, .. } = self;
        if joint == from {
            return Err(format!("a reach bends two joints, and '{joint}' is one"));
        }
        let place = |name: &String| joints.iter().position(|known| known.name == *name).ok_or_else(|| format!("there is no joint '{name}' to reach with"));
        Ok([place(from)?, place(joint)?])
    }

    /// Whether these joints can bend to its target or to the nearest place.
    pub fn check(&self, joints: &[Joint]) -> Result<(), String> {
        let Self { joint, target, tip, bend, .. } = self;
        finite("target", joint, target).and(finite("tip", joint, tip)).and(finite("bend", joint, &bend.unwrap_or_default()))?;
        let [shoulder, elbow] = self.places(joints)?;
        self.pose(&joints[shoulder], &joints[elbow], *target).map(|_| ())
    }

    /// How the two joints move, and how far from the target the tip stays.
    ///
    /// The arm swings from its rest to the target by the shortest way, and the side of the elbow goes with
    /// it. So an elbow that goes back when the arm hangs goes down when it reaches forward.
    pub(crate) fn pose(&self, shoulder: &Joint, elbow: &Joint, target: [f64; 3]) -> Result<([Motion; 2], Option<Diagnostic>), String> {
        if let Some(Joint { name, .. }) = [shoulder, elbow].into_iter().find(|joint| joint.limit < 180.0) {
            return Err(format!("'{name}' has a limit, and a reach cannot keep it yet. Take the limit away"));
        }
        let [root, middle, tip] = [shoulder.at, elbow.at, self.tip].map(Vec3::from_array);
        let bones = [middle - root, tip - middle];
        let lengths = bones.map(length);
        if lengths.contains(&0.0) {
            return Err(format!("the bones of '{}' need a length: put '{}', '{}' and the tip in three places", self.joint, self.from, self.joint));
        }
        let rest = direction(tip - root);
        if rest == Vec3::ZERO {
            return Err(format!("the tip of '{}' is on '{}' at rest, so the arm has no direction", self.joint, self.from));
        }
        let (side, hinge) = self.sides(bones[0], rest, lengths)?;

        let toward = direction(Vec3::from_array(target) - root);
        let swing = match rest.cross(toward) {
            // On the shoulder the target has no direction.
            _ if toward == Vec3::ZERO => Motion::REST.turn,
            across => {
                let axis = match across.normalized() {
                    Vec3::ZERO => rest.cross(side),
                    axis => axis,
                };
                around(Vec3::ZERO, axis, across.len().atan2(rest.dot(toward))).turn
            }
        };
        let found = reach(shoulder.at, lengths, target, side.mul_mat3(&swing).to_array())?;
        let [bent, end, normal] = [found.middle, found.end, found.normal].map(Vec3::from_array);
        let upper = carry([root, bones[0], hinge], [root, bent - root, normal]);
        let fore = carry([middle, bones[1], hinge], [bent, end - bent, normal]);
        // A target at the full length of the arm can be a few floating-point steps too far.
        let is_short = found.missing > 1e-9 * (lengths[0] + lengths[1]);
        let problem = is_short.then(|| Diagnostic { missing: Some(found.missing), ..Diagnostic::new(Code::OutOfReach, &self.joint) });
        Ok(([upper, fore], problem))
    }

    /// At rest: the side where the elbow goes, across the arm, and the axis that it bends around.
    fn sides(&self, upper: Vec3, rest: Vec3, lengths: [f64; 2]) -> Result<(Vec3, Vec3), String> {
        let across = |v: Vec3| v - rest * v.dot(rest);
        let elbow = across(upper);
        // Less than this is the noise of the arithmetic in a script.
        let own = (length(elbow) > 1e-6 * lengths[0].min(lengths[1])).then(|| direction(elbow));
        let side = match (self.bend, own) {
            (Some(bend), _) => {
                let side = across(direction(Vec3::from_array(bend)));
                if length(side) < 1e-6 {
                    return Err(format!("`bend` of '{}' has to point across the arm, to the side where it bends", self.joint));
                }
                direction(side)
            }
            (None, Some(own)) => own,
            (None, None) => return Err(format!("the arm of '{}' is straight at rest, so say to which side it bends with bend=(x, y, z)", self.joint)),
        };
        Ok((side, rest.cross(own.unwrap_or(side))))
    }
}

/// The motion that takes a bone from one place to another. Each one is a point of the bone, where the
/// bone goes from there and the axis of its elbow.
fn carry(before: [Vec3; 3], after: [Vec3; 3]) -> Motion {
    let axes = |[_, bone, hinge]: [Vec3; 3]| {
        let bone = direction(bone);
        let hinge = direction(hinge - bone * hinge.dot(bone));
        [bone, hinge, bone.cross(hinge)].map(Vec3::to_array)
    };
    let [from, to] = [axes(before), axes(after)];
    let turn = [0, 1, 2].map(|row| [0, 1, 2].map(|column| (0..3).map(|axis| to[axis][row] * from[axis][column]).sum()));
    Motion { turn, shift: (after[0] - before[0].mul_mat3(&turn)).to_array() }
}
