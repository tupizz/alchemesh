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

pub(crate) fn length(v: Vec3) -> f64 {
    let scale = largest(v);
    if scale == 0.0 { 0.0 } else { (v / scale).len() * scale }
}

fn largest(v: Vec3) -> f64 {
    v.x.abs().max(v.y.abs()).max(v.z.abs())
}

// Scale before normalizing. The length of the smallest diagonal rounds to
// one subnormal step, but its direction is still exactly as useful as (1, 1, 0).
pub(crate) fn direction(v: Vec3) -> Vec3 {
    let scale = largest(v);
    if scale == 0.0 { Vec3::ZERO } else { (v / scale).normalized() }
}

/// Bend two links toward `goal`, with the middle on the side of the direction `bend`.
/// Use the same units for both lengths and both points. With no preferred side,
/// the plane is chosen deterministically, even when the goal is at the root.
///
/// Returns an error for nonpositive lengths, nonfinite inputs or an unrepresentable pose.
/// In the returned coordinates each link must keep its own length to within
/// one part in a billion, regardless of the distance from the origin.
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
    let wanted = length(delta);
    if !wanted.is_finite() {
        return Err("distance to the goal is too large".into());
    }

    let hint = direction(bend);
    let ahead = if wanted > 0.0 {
        direction(delta)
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
    // Not `clamp`: it can print its limits, and that is a tenth of the module of a person.
    let far = wanted.max(near).min(span);
    let end = if wanted == far { goal } else { root + ahead * far };

    // Project the shorter link from its own anchor. Subtracting a nearly
    // full projection from the longer length can erase the entire height.
    let (short, long, anchor, axis) = if first <= second {
        (first, second, root, ahead)
    } else {
        (second, first, end, -ahead)
    };
    let foot = if wanted == long {
        // Both interval bounds can round to long even for a bent arm.
        short * (short / long) * 0.5
    } else if far == 0.0 {
        0.0
    } else if far == span {
        short
    } else if far == near {
        -short
    } else if far < short {
        // Factor short² - long² when the endpoints are close together.
        far * 0.5 + (short - long) / far * (span * 0.5)
    } else {
        // Factor far² - long² instead when far is close to the long length.
        (far - long) * 0.5 * (1.0 + long / far) + short * 0.5 * (short / far)
    };
    let height = (short - foot.abs()).max(0.0).sqrt() * short.sqrt() * (1.0 + foot.abs() / short).sqrt();
    let middle = anchor + axis * foot + side * height;
    crate::finite("middle", "reach", &middle.to_array())?;
    crate::finite("end", "reach", &end.to_array())?;

    // Translation can round a joint away from its intended position without
    // collapsing either link. Check both distances after the last addition.
    // Divide first: even a diagonal can round to one step at the subnormal limit.
    let faithful = |v: Vec3, expected: f64| (length(v / expected) - 1.0).abs() <= 1e-9;
    if !faithful(middle - root, first) || !faithful(end - middle, second) || (far > 0.0 && end == root) {
        return Err("cannot preserve both link lengths at these coordinates".into());
    }
    Ok(Reach {
        middle: middle.to_array(),
        end: end.to_array(),
        normal: ahead.cross(side).normalized().to_array(),
        missing: length(goal - end),
    })
}
