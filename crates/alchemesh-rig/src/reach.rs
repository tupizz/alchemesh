//! Two links that end at a point: a shoulder, an elbow and a hand, or a hip, a knee and a foot.

use crate::solve::any_across;
use alchemesh_geometry::math::Vec3;

/// Where the middle and the end of two links are.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Reach {
    pub middle: [f64; 3],
    pub end: [f64; 3],
    /// Unit normal of the bend plane, also defined when the links lie on one line.
    pub normal: [f64; 3],
    /// Distance to the goal. The links never grow, so a goal can be too far or too close.
    pub missing: f64,
}

/// Bend two links toward `goal`, with the middle on the side of the direction `bend`.
/// Use the same units for both lengths and both points. With no preferred side,
/// the plane is chosen deterministically, even when the goal is at the root.
///
/// Returns an error for nonpositive lengths, nonfinite inputs or an unrepresentable pose.
pub fn reach(root: [f64; 3], [first, second]: [f64; 2], goal: [f64; 3], bend: [f64; 3]) -> Result<Reach, String> {
    let span = first + second;
    if first <= 0.0 || second <= 0.0 || !span.is_finite() {
        return Err("use two positive lengths with a finite sum".into());
    }
    crate::finite("root", "reach", &root)?;
    crate::finite("goal", "reach", &goal)?;
    crate::finite("bend", "reach", &bend)?;
    let [root, goal, bend] = [root, goal, bend].map(Vec3::from_array);
    let delta = goal - root;
    let wanted = delta.x.hypot(delta.y).hypot(delta.z);
    if !wanted.is_finite() {
        return Err("distance to the goal is too large".into());
    }

    // Scale the hint before taking the cross product. A long parallel hint
    // must not turn roundoff into an elbow along the line of the arm.
    let scale = bend.x.abs().max(bend.y.abs()).max(bend.z.abs());
    let hint = if scale == 0.0 { Vec3::ZERO } else { (bend / scale).normalized() };
    let ahead = if wanted > 0.0 {
        delta / wanted
    } else if hint != Vec3::ZERO {
        any_across(hint)
    } else {
        Vec3::X
    };
    let side = match ahead.cross(hint).cross(ahead).normalized() {
        Vec3::ZERO => any_across(ahead),
        side => side,
    };

    let near = (first - second).abs();
    let far = wanted.clamp(near, span);
    // The law of cosines, factored to avoid squaring lengths. At the
    // endpoints use exact collinearity instead of a nearly flat triangle.
    let foot = if far == 0.0 {
        0.0
    } else if far == span {
        first
    } else if far == near {
        first.copysign(first - second)
    } else {
        far * 0.5 + (first - second) / far * (span * 0.5)
    };
    let height = (first - foot.abs()).max(0.0).sqrt() * first.sqrt() * (1.0 + foot.abs() / first).sqrt();
    let middle = root + ahead * foot + side * height;
    let end = if wanted == far { goal } else { root + ahead * far };
    if middle == root || middle == end || (far > 0.0 && end == root) {
        return Err("the link lengths are too small for these coordinates".into());
    }
    crate::finite("middle", "reach", &middle.to_array())?;
    crate::finite("end", "reach", &end.to_array())?;
    Ok(Reach {
        middle: middle.to_array(),
        end: end.to_array(),
        normal: ahead.cross(side).to_array(),
        missing: (wanted - far).abs(),
    })
}
