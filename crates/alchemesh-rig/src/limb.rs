//! The turns of two joints that bring a point to its target, with both bones as long as they are, and the
//! turn of the hand at that point.

use crate::reach::{direction, length, reach};
use crate::solve::{around, within};
use crate::{finite, Code, Diagnostic, Joint, Limb, Motion, Tip};
use alchemesh_geometry::math::Vec3;

/// How the shoulder, the elbow and the hand move, each with its place in the list, and what each target
/// could not have.
type Posed = ([Option<(usize, Motion)>; 3], [Option<Diagnostic>; 2]);

impl Limb {
    /// The names of the joints that it moves: the shoulder, the elbow and the hand, if a joint holds one.
    pub fn joints(&self) -> impl Iterator<Item = &str> {
        [&*self.from, &*self.joint].into_iter().chain(self.hand())
    }

    fn hand(&self) -> Option<&str> {
        match &self.tip {
            Tip::Joint(name) => Some(name),
            Tip::At(_) => None,
        }
    }

    /// The places of the shoulder and the elbow in the list, and the one of the hand.
    pub(crate) fn places(&self, joints: &[Joint]) -> Result<([usize; 2], Option<usize>), String> {
        let Self { joint, from, turn, .. } = self;
        if joint == from {
            return Err(format!("a reach bends two joints, and '{joint}' is one"));
        }
        if let Some(name) = self.hand().filter(|name| name == joint || name == from) {
            return Err(format!("the tip of a reach is one more joint, and '{name}' already bends in it"));
        }
        if turn.is_some() && self.hand().is_none() {
            return Err(format!("`turn` of '{joint}' turns the joint at the tip, so `tip` has to be its name, as in tip=\"ankle\""));
        }
        let place = |name: &str| joints.iter().position(|known| known.name == *name).ok_or_else(|| format!("there is no joint '{name}' to reach with"));
        Ok(([place(from)?, place(joint)?], self.hand().map(place).transpose()?))
    }

    /// Whether these joints can bend to its target or to the nearest place.
    pub fn check(&self, joints: &[Joint]) -> Result<(), String> {
        let Self { joint, target, tip, bend, turn, .. } = self;
        finite("target", joint, target).and(finite("bend", joint, &bend.unwrap_or_default())).and(finite("turn", joint, &turn.unwrap_or_default()))?;
        if let Tip::At(tip) = tip {
            finite("tip", joint, tip)?;
        }
        self.pose(joints, *target).map(|_| ())
    }

    /// How its joints move, and what the pose cannot give.
    ///
    /// The arm swings from its rest to the target by the shortest way, and the side of the elbow goes with
    /// it. So an elbow that goes back when the arm hangs goes down when it reaches forward.
    pub(crate) fn pose(&self, joints: &[Joint], target: [f64; 3]) -> Result<Posed, String> {
        let (places, hand) = self.places(joints)?;
        let [shoulder, elbow] = places.map(|place| &joints[place]);
        let tip = match (&self.tip, hand) {
            (Tip::At(tip), _) => *tip,
            (_, hand) => hand.map_or([0.0; 3], |hand| joints[hand].at),
        };
        if let Some(Joint { name, .. }) = [shoulder, elbow].into_iter().find(|joint| joint.limit < 180.0) {
            return Err(format!("'{name}' has a limit, and a reach cannot keep it yet. Take the limit away"));
        }
        let [root, middle, tip] = [shoulder.at, elbow.at, tip].map(Vec3::from_array);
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
        let short = is_short.then(|| Diagnostic { missing: Some(found.missing), ..Diagnostic::new(Code::OutOfReach, &self.joint) });
        let (held, capped) = match (hand, self.turn) {
            (Some(hand), Some([x, y, z])) => {
                let (turn, problem) = within(&joints[hand], &fore.turn, &Vec3::euler_xyz_deg_matrix(x, y, z));
                (Motion { turn, shift: (end - tip.mul_mat3(&turn)).to_array() }, problem)
            }
            _ => (fore, None),
        };
        Ok(([Some((places[0], upper)), Some((places[1], fore)), hand.map(|hand| (hand, held))], [short, capped]))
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
