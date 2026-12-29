//! Takes the joints of a body through a pose, and the skin with them.

use std::f64::consts::PI;

use alchemesh_geometry::math::Vec3;
use alchemesh_rig::Motion;

use crate::fold::Fold;
use crate::number::sin_cos;
use crate::{Body, Joint, Part, Shaped, Twist};

/// A turn as a quaternion `[x, y, z, w]`, as glTF has it.
pub(crate) type Turn = [f64; 4];

/// How far an arm goes before its collar bone does, which part of the rest the collar bone takes, and the
/// most that it turns.
const FREE_ARM: f64 = 30.0 * PI / 180.0;
const COLLAR_SHARE: f64 = 1.0 / 3.0;
/// How far the jaw turns for a mouth that is open.
const OPEN: f64 = 14.0 * PI / 180.0;
const MOST_COLLAR: f64 = 40.0 * PI / 180.0;

/// The person's own left and right.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
}

impl Side {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Right => "right",
        }
    }

    pub(crate) fn hand(self) -> Part {
        match self {
            Self::Left => Part::LeftHand,
            Self::Right => Part::RightHand,
        }
    }
}

/// What carries a bone, and the joint that it turns around.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Bone {
    pub parent: Option<usize>,
    pub joint: usize,
}

pub(crate) const SIDES: [Side; 2] = [Side::Left, Side::Right];

/// How every joint turns, from the body as drawn.
#[derive(Debug, Clone, PartialEq)]
pub struct Pose {
    /// For every joint of [`Body::joints`], a turn from the joint that carries it, in the axes of the person
    pub turns: Vec<Turn>,
    /// How far the hips go
    pub shift: Vec3,
    /// How far the mouth is open, from 0 to 1, for a body [with a jaw](Body::with_jaw)
    pub mouth: f64,
}

impl Pose {
    /// The body as drawn.
    #[must_use]
    pub fn rest(body: &Body) -> Self {
        Self { turns: vec![[0.0, 0.0, 0.0, 1.0]; body.joints.len()], shift: Vec3::ZERO, mouth: 0.0 }
    }

    /// Turns an arm from the chest. The collar bone takes a third of what is over 30 degrees, as it does
    /// in people, so that a raised arm brings its shoulder along.
    pub fn arm(&mut self, body: &Body, side: Side, turn: Turn) {
        let [collar, arm] = body.limb(side, ["shoulder", "arm"]);
        let turn = unit(turn);
        let axis = Vec3::new(turn[0], turn[1], turn[2]) * turn[3].signum();
        let angle = 2.0 * axis.len().atan2(turn[3].abs());
        let share = ((angle - FREE_ARM) * COLLAR_SHARE).clamp(0.0, MOST_COLLAR);
        let axis = axis.normalized();
        self.turns[collar] = around(axis, share);
        self.turns[arm] = after(around(axis, -share), turn);
    }
}

impl Body {
    /// Where a pose takes every bone: first the joints, then the bones that share out a twist, and
    /// then the ones in the middle of a fold.
    #[must_use]
    pub fn motions(&self, shaped: &Shaped, pose: &Pose) -> Vec<Motion> {
        self.gone(shaped, pose).into_iter().zip(self.bones(shaped)).map(|((turn, place), Bone { joint, .. })| motion(turn, shaped.joints[joint], place)).collect()
    }

    /// How every bone is turned in a pose, and where it is.
    pub(crate) fn gone(&self, shaped: &Shaped, pose: &Pose) -> Vec<(Turn, Vec3)> {
        let mut gone: Vec<(Turn, Vec3)> = Vec::with_capacity(self.bones);
        for (Bone { parent, joint }, own) in self.bones(shaped).into_iter().zip(self.turns(shaped, pose)) {
            let at = shaped.joints[joint];
            gone.push(match parent {
                Some(parent) => {
                    let (carried, place) = gone[parent];
                    (after(carried, own), place + turn(carried, at - shaped.joints[parent]))
                }
                None => (own, at + pose.shift),
            });
        }
        gone
    }

    /// Every bone. The ones after the joints have a joint for a parent, and nothing else follows them.
    pub(crate) fn bones(&self, shaped: &Shaped) -> Vec<Bone> {
        let mut bones: Vec<Bone> = self.joints.iter().enumerate().map(|(joint, Joint { parent, .. })| Bone { parent: *parent, joint }).collect();
        bones.resize(self.bones, Bone { parent: Some(0), joint: 0 });
        for Twist { bone, follows, .. } in &self.twists {
            bones[*bone] = Bone { parent: Some(*follows), joint: *follows };
        }
        for Fold { bone, joint } in &self.folds {
            bones[*bone] = Bone { parent: self.joints[*joint].parent, joint: *joint };
        }
        // The jaw is the last one, and turns around the joint of the head.
        if shaped.jaw.is_some() {
            let head = self.joint("head");
            bones.push(Bone { parent: Some(head), joint: head });
        }
        bones
    }

    /// How a pose turns every bone, from the bone that carries it.
    pub(crate) fn turns(&self, shaped: &Shaped, pose: &Pose) -> Vec<Turn> {
        let mut turns: Vec<Turn> = pose.turns.iter().map(|own| unit(*own)).collect();
        turns.resize(self.bones, [0.0, 0.0, 0.0, 1.0]);
        for Twist { bone, follows, twisted, share } in &self.twists {
            let Some(next) = self.joints.iter().position(|joint| joint.parent == Some(*follows)) else { continue };
            let along = (shaped.joints[next] - shaped.joints[*follows]).normalized();
            // The joint of the twist already has all of it, and the one before it has nothing.
            let share = if follows == twisted { share - 1.0 } else { *share };
            turns[*bone] = around(along, share * twist(turns[*twisted], along));
        }
        for Fold { bone, joint } in &self.folds {
            turns[*bone] = half(turns[*joint]);
        }
        if shaped.jaw.is_some() {
            turns.push(around(Vec3::X, OPEN * pose.mouth));
        }
        turns
    }

    /// The same person with a bone for the jaw. A vertex goes with it as far as it does in a shout, and that
    /// part comes from the head.
    #[must_use]
    pub fn with_jaw(&self, mut shaped: Shaped) -> Shaped {
        let head = self.joint("head");
        let mut shout = vec![Vec3::ZERO; self.verts.len()];
        for (_, moves) in self.expressions.iter().filter(|(name, _)| name == "shout") {
            moves.add(&mut shout, 1.0);
        }
        let follows = self.weights.iter().zip(&self.verts).zip(&shout).map(|((follows, at), moved)| {
            let mut follows = *follows;
            let way = Vec3::X.cross(*at - self.joints[head].at) * OPEN;
            let share = (moved.dot(way) / way.dot(way).max(1e-9)).clamp(0.0, 1.0);
            let of_head = follows.iter().position(|(bone, part)| usize::from(*bone) == head && *part > 0);
            if let (Some(from), Some(free)) = (of_head, follows.iter().position(|(_, part)| *part == 0)) {
                let part = (share * f64::from(follows[from].1)).round() as u8;
                follows[from].1 -= part;
                follows[free] = (self.bones as u8, part);
            }
            follows
        });
        shaped.jaw = Some(follows.collect());
        shaped
    }

    /// The bones of every vertex of this person.
    pub(crate) fn follows<'a>(&'a self, shaped: &'a Shaped) -> &'a [crate::Follows] {
        shaped.jaw.as_ref().unwrap_or(&self.weights)
    }

    /// Where the vertices go with their bones.
    #[must_use]
    pub fn bend(&self, shaped: &Shaped, motions: &[Motion]) -> Vec<Vec3> {
        (0..shaped.verts.len()).map(|v| self.bent(shaped, motions, v)).collect()
    }

    /// Where the vertices are in a pose.
    pub(crate) fn skin(&self, shaped: &Shaped, pose: &Pose) -> Vec<Vec3> {
        self.bend(shaped, &self.motions(shaped, pose))
    }

    /// Where one vertex goes with its bones.
    pub(crate) fn bent(&self, shaped: &Shaped, motions: &[Motion], v: usize) -> Vec3 {
        self.follows(shaped)[v].iter().filter(|(_, part)| *part > 0).fold(Vec3::ZERO, |sum, (bone, part)| {
            let Motion { turn, shift } = &motions[usize::from(*bone)];
            sum + (shaped.verts[v].mul_mat3(turn) + Vec3::from_array(*shift)) * (f64::from(*part) / 255.0)
        })
    }
}

/// How high the lowest of some points is.
pub(crate) fn lowest(points: &[Vec3]) -> f64 {
    points.iter().map(|p| p.z).fold(f64::MAX, f64::min)
}

pub(crate) fn unit(turn: Turn) -> Turn {
    let size = turn.iter().map(|q| q * q).sum::<f64>().sqrt();
    if size > 0.0 && size.is_finite() { turn.map(|q| q / size) } else { [0.0, 0.0, 0.0, 1.0] }
}

/// First `second`, in the axes that `first` turned.
#[inline(never)]
pub(crate) fn after(first: Turn, second: Turn) -> Turn {
    let ([ax, ay, az, aw], [bx, by, bz, bw]) = (first, second);
    let (a, b) = (Vec3::new(ax, ay, az), Vec3::new(bx, by, bz));
    let v = b * aw + a * bw + a.cross(b);
    [v.x, v.y, v.z, aw * bw - a.dot(b)]
}

#[inline(never)]
pub(crate) fn turn([x, y, z, w]: Turn, p: Vec3) -> Vec3 {
    let axis = Vec3::new(x, y, z);
    let half = axis.cross(p) * 2.0;
    p + half * w + axis.cross(half)
}

#[inline(never)]
pub(crate) fn around(axis: Vec3, angle: f64) -> Turn {
    let (sin, cos) = sin_cos(0.5 * angle);
    [axis.x * sin, axis.y * sin, axis.z * sin, cos]
}

/// The turn that takes another one back.
#[inline(never)]
pub(crate) fn back([x, y, z, w]: Turn) -> Turn {
    [-x, -y, -z, w]
}

/// The shortest turn from one direction to another.
#[inline(never)]
pub(crate) fn between(from: Vec3, to: Vec3) -> Turn {
    let axis = from.cross(to);
    unit([axis.x, axis.y, axis.z, 1.0 + from.dot(to)])
}

/// The short way, half as far.
#[inline(never)]
pub(crate) fn half([x, y, z, w]: Turn) -> Turn {
    let sign = if w < 0.0 { -1.0 } else { 1.0 };
    unit([x * sign, y * sign, z * sign, w * sign + 1.0])
}

/// The turn at a part of the short way from one to another.
#[inline(never)]
pub(crate) fn mix(from: Turn, to: Turn, part: f64) -> Turn {
    let way = after(back(from), to);
    let sign = way[3].signum();
    let axis = Vec3::new(way[0], way[1], way[2]) * sign;
    after(from, around(axis.normalized(), 2.0 * part * axis.len().atan2(way[3].abs())))
}

/// The part of a turn that goes around an axis, as an angle from -pi to pi.
fn twist([x, y, z, w]: Turn, axis: Vec3) -> f64 {
    let along = Vec3::new(x, y, z).dot(axis);
    // The same turn has two quaternions, and the one with w above zero is the short way round.
    2.0 * (along * w.signum()).atan2(w.abs())
}

/// The motion that turns around `from` and leaves it at `to`.
fn motion(by: Turn, from: Vec3, to: Vec3) -> Motion {
    let [x, y, z] = [Vec3::X, Vec3::Y, Vec3::Z].map(|axis| turn(by, axis).to_array());
    Motion { turn: std::array::from_fn(|row| [x[row], y[row], z[row]]), shift: (to - turn(by, from)).to_array() }
}
