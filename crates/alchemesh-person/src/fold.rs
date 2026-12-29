//! Bones for the middle of a fold.
//!
//! A vertex at the elbow follows the upper arm and the forearm. The mean of two turns that are far apart
//! falls short of both, so a deep bend gets thin. Half way between the two there is a third bone here, and
//! what a vertex has of both goes to that one.
//!
//! It takes more of the skin of an elbow and a knee. The two sides of a fold meet on the plane in the middle, and
//! skin near the joint that follows its own bone alone goes through that plane, and through the other side.

use alchemesh_geometry::math::Vec3;

use crate::{Joint, Twist, MOST_JOINTS};

/// A bone that has half of the turn of a joint.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Fold {
    pub bone: usize,
    pub joint: usize,
}

/// Where a body bends far, and which part of the shared weight goes to the middle. All of it at the hip
/// makes the seat pointed.
const DEEP: [(&str, u8); 6] = [("left_leg", 2), ("right_leg", 2), ("left_knee", 1), ("right_knee", 1), ("left_elbow", 1), ("right_elbow", 1)];

/// Half of a bend of 120 degrees, as its sine and its cosine. No skin goes through a fold up to there, and in a
/// deeper one the two sides press into each other.
const HALF: [f64; 2] = [0.87, 0.5];
/// Skin further along the limb than this many times its distance from the bone stays as it is.
const REACH: f64 = 3.0;

/// Adds the bones after the ones there are, and gives them their weights.
pub(crate) fn folds(joints: &[Joint], bones: usize, twists: &[Twist], verts: &[Vec3], weights: &mut [[(u8, u8); MOST_JOINTS]]) -> Vec<Fold> {
    let mut folds = Vec::new();
    for (name, part) in DEEP {
        let Some(joint) = joints.iter().position(|joint| joint.name == name) else { continue };
        let Some(parent) = joints[joint].parent else { continue };
        let bone = bones + folds.len();
        folds.push(Fold { bone, joint });

        let goes_with = |bone: u8, joint: usize| {
            let bone = usize::from(bone);
            bone == joint || twists.iter().any(|twist| twist.bone == bone && twist.follows == joint)
        };
        let next = joints.iter().find(|next| next.parent == Some(joint)).map_or(Vec3::ZERO, |next| next.at);
        let at = joints[joint].at;
        let along = ((at - joints[parent].at).normalized() + (next - at).normalized()).normalized();
        for (follows, p) in weights.iter_mut().zip(verts) {
            let mut shared = 0;
            for before in 0..MOST_JOINTS {
                for after in 0..MOST_JOINTS {
                    if goes_with(follows[before].0, parent) && goes_with(follows[after].0, joint) {
                        let both = follows[before].1.min(follows[after].1) / part;
                        follows[before].1 -= both;
                        follows[after].1 -= both;
                        shared += 2 * both;
                    }
                }
            }
            if part == 1 {
                // How much of its own bone skin can follow, from how far it is along the limb and from the bone.
                let away = (*p - at).dot(along);
                let wide = (*p - at - along * away).len();
                for (side, away) in [(parent, -away), (joint, away)] {
                    let own: u8 = follows.iter().filter(|(bone, _)| goes_with(*bone, side)).map(|(_, part)| part).sum();
                    let away = away.max(0.0);
                    let far = away / (REACH * wide);
                    if own == 0 || far >= 1.0 {
                        continue;
                    }
                    let most = 255.0 * away / (f64::from(own) * (wide * HALF[0] + away * (1.0 - HALF[1])) * (1.0 - far * far));
                    // Less than both, and without a corner where one takes over from the other.
                    let kept = most / (1.0 + most * most * most * most).sqrt().sqrt();
                    for (_, part) in follows.iter_mut().filter(|(bone, _)| goes_with(*bone, side)) {
                        let had = *part;
                        *part = (f64::from(had) * kept).round() as u8;
                        shared += had - *part;
                    }
                }
            }
            if shared > 0 {
                // The least of the four makes room, and the first one, which had the most, takes what it had.
                let least = follows.iter_mut().min_by_key(|(_, part)| *part).expect("four of them");
                let had = std::mem::replace(least, (bone as u8, shared)).1;
                follows[0].1 += had;
            }
        }
    }
    folds
}
