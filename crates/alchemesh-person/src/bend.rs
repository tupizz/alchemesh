//! Takes the joints of a body through a pose, and the skin with them.

use alchemesh_geometry::math::Vec3;
use alchemesh_rig::Motion;

use crate::{Body, Shaped, Twist};

/// A turn as a quaternion `[x, y, z, w]`, as glTF has it.
type Turn = [f64; 4];

/// How every joint turns, from the body as drawn.
#[derive(Debug, Clone, PartialEq)]
pub struct Pose {
    /// For every joint of [`Body::joints`], a turn from the joint that carries it, in the axes of the person
    pub turns: Vec<Turn>,
    /// How far the hips go
    pub shift: Vec3,
}

impl Pose {
    /// The body as drawn.
    #[must_use]
    pub fn rest(body: &Body) -> Self {
        Self { turns: vec![[0.0, 0.0, 0.0, 1.0]; body.joints.len()], shift: Vec3::ZERO }
    }
}

impl Body {
    /// Where a pose takes every bone: first the joints, and then the bones that share out a twist.
    #[must_use]
    pub fn motions(&self, shaped: &Shaped, pose: &Pose) -> Vec<Motion> {
        let mut turned: Vec<Turn> = Vec::with_capacity(self.bones);
        let mut places: Vec<Vec3> = Vec::with_capacity(self.bones);
        for (at, joint) in self.joints.iter().enumerate() {
            let own = unit(pose.turns[at]);
            let (turn, place) = match joint.parent {
                Some(parent) => (after(turned[parent], own), places[parent] + turn(turned[parent], shaped.joints[at] - shaped.joints[parent])),
                None => (own, shaped.joints[at] + pose.shift),
            };
            turned.push(turn);
            places.push(place);
        }
        let mut motions: Vec<Motion> = (0..self.joints.len()).map(|at| motion(turned[at], shaped.joints[at], places[at])).collect();
        motions.resize(self.bones, Motion::REST);
        for Twist { bone, follows, twisted, share } in &self.twists {
            let Some(next) = self.joints.iter().position(|joint| joint.parent == Some(*follows)) else { continue };
            let along = (shaped.joints[next] - shaped.joints[*follows]).normalized();
            // The joint of the twist already has all of it, and the one before it has nothing.
            let share = if follows == twisted { share - 1.0 } else { *share };
            let twist = around(along, share * twist(unit(pose.turns[*twisted]), along));
            motions[*bone] = motion(after(turned[*follows], twist), shaped.joints[*follows], places[*follows]);
        }
        motions
    }

    /// Where the vertices go with their bones.
    #[must_use]
    pub fn bend(&self, shaped: &Shaped, motions: &[Motion]) -> Vec<Vec3> {
        let bent = |(p, follows): (&Vec3, &[(u8, u8); crate::MOST_JOINTS])| {
            follows.iter().filter(|(_, part)| *part > 0).fold(Vec3::ZERO, |sum, (bone, part)| {
                let Motion { turn, shift } = &motions[usize::from(*bone)];
                sum + (p.mul_mat3(turn) + Vec3::from_array(*shift)) * (f64::from(*part) / 255.0)
            })
        };
        shaped.verts.iter().zip(&self.weights).map(bent).collect()
    }
}

fn unit(turn: Turn) -> Turn {
    let size = turn.iter().map(|q| q * q).sum::<f64>().sqrt();
    if size > 0.0 && size.is_finite() { turn.map(|q| q / size) } else { [0.0, 0.0, 0.0, 1.0] }
}

/// First `second`, in the axes that `first` turned.
fn after(first: Turn, second: Turn) -> Turn {
    let ([ax, ay, az, aw], [bx, by, bz, bw]) = (first, second);
    let (a, b) = (Vec3::new(ax, ay, az), Vec3::new(bx, by, bz));
    let v = b * aw + a * bw + a.cross(b);
    [v.x, v.y, v.z, aw * bw - a.dot(b)]
}

fn turn([x, y, z, w]: Turn, p: Vec3) -> Vec3 {
    let axis = Vec3::new(x, y, z);
    let half = axis.cross(p) * 2.0;
    p + half * w + axis.cross(half)
}

fn around(axis: Vec3, angle: f64) -> Turn {
    let (sin, cos) = (0.5 * angle).sin_cos();
    [axis.x * sin, axis.y * sin, axis.z * sin, cos]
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
