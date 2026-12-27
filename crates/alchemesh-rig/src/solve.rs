//! The turn that points a joint at its target.

use crate::{Code, Diagnostic, Joint, Motion};
use alchemesh_geometry::math::Vec3;

/// The shortest turn that makes `along` look at the target, as far as the limit of the joint lets it.
pub(crate) fn aim(joint: &Joint, along: [f64; 3], target: [f64; 3]) -> (Motion, Option<Diagnostic>) {
    let problem = |code, needed: Option<f64>| Diagnostic { needed, limit: needed.map(|_| joint.limit), ..Diagnostic::new(code, &joint.name) };
    let pivot = Vec3::from_array(joint.at);
    let [from, to] = [Vec3::from_array(along).normalized(), (Vec3::from_array(target) - pivot).normalized()];
    if to == Vec3::ZERO {
        return (Motion::REST, Some(problem(Code::TargetTooClose, None)));
    }
    let across = from.cross(to);
    // Better than an arc cosine, which loses half of the digits near 0 and 180 degrees.
    let needed = across.len().atan2(from.dot(to)).to_degrees();
    let axis = match across.normalized() {
        // Straight on or straight back: any axis across gives a shortest turn, so it is always the same one.
        Vec3::ZERO => any_across(from),
        axis => axis,
    };
    let motion = around(pivot, axis, needed.min(joint.limit).to_radians());
    // Normalizing the vectors and converting atan2 to degrees can put an exact
    // boundary a few floating-point steps above the limit. The turn stays capped.
    let roundoff = 4.0 * f64::EPSILON * joint.limit.max(1.0);
    (motion, (needed - joint.limit > roundoff).then(|| problem(Code::JointLimit, Some(needed))))
}

type Turn = [[f64; 3]; 3];

/// `asked`, or as much of it as the limit of the joint lets the hand turn from the forearm, by the shortest way.
/// At 180 degrees that way changes sides, so there a capped hand jumps from one side to the other.
pub(crate) fn within(joint: &Joint, forearm: &Turn, asked: &Turn) -> (Turn, Option<Diagnostic>) {
    // From the forearm to the hand.
    let own = times(asked, &flipped(forearm));
    let back = flipped(&own);
    let cos = (own[0][0] + own[1][1] + own[2][2] - 1.0) * 0.5;
    // The axis, as long as the sine of the angle.
    let sine = Vec3::new(own[2][1] - back[2][1], own[0][2] - back[0][2], own[1][0] - back[1][0]) * 0.5;
    let needed = sine.len().atan2(cos).to_degrees();
    // The noise of two products and of the numbers in a script.
    if needed <= joint.limit + 1e-9 {
        return (*asked, None);
    }
    let mut axis = sine;
    if cos < 0.0 {
        // Close to 180 degrees the sine has no digits left. Every row of this one is along the axis.
        let mut longest = Vec3::ZERO;
        for at in 0..3 {
            let mut row = Vec3::from_array(own[at]) + Vec3::from_array(back[at]);
            row = row - [Vec3::X, Vec3::Y, Vec3::Z][at] * (2.0 * cos);
            if row.len() > longest.len() {
                longest = row;
            }
        }
        axis = if longest.dot(sine) < 0.0 { longest * -1.0 } else { longest };
    }
    let kept = around(Vec3::ZERO, axis.normalized(), joint.limit.to_radians()).turn;
    let problem = Diagnostic { needed: Some(needed), limit: Some(joint.limit), ..Diagnostic::new(Code::JointLimit, &joint.name) };
    (times(&kept, forearm), Some(problem))
}

/// First `inner`, and then `outer`.
fn times(outer: &Turn, inner: &Turn) -> Turn {
    let columns = flipped(inner).map(|column| Vec3::from_array(column).mul_mat3(outer).to_array());
    flipped(&columns)
}

/// Rows as columns, which is also the turn back.
fn flipped(turn: &Turn) -> Turn {
    [0, 1, 2].map(|row| [0, 1, 2].map(|column| turn[column][row]))
}

pub(crate) fn any_across(direction: Vec3) -> Vec3 {
    let least = match direction {
        Vec3 { x, y, z } if x.abs() <= y.abs() && x.abs() <= z.abs() => Vec3::X,
        Vec3 { y, z, .. } if y.abs() <= z.abs() => Vec3::Y,
        _ => Vec3::Z,
    };
    direction.cross(least).normalized()
}

pub(crate) fn around(point: Vec3, axis: Vec3, angle: f64) -> Motion {
    let (sin, cos) = angle.sin_cos();
    let Vec3 { x, y, z } = axis;
    let rest = 1.0 - cos;
    let turn = [
        [cos + x * x * rest, x * y * rest - z * sin, x * z * rest + y * sin],
        [y * x * rest + z * sin, cos + y * y * rest, y * z * rest - x * sin],
        [z * x * rest - y * sin, z * y * rest + x * sin, cos + z * z * rest],
    ];
    Motion { turn, shift: (point - point.mul_mat3(&turn)).to_array() }
}
