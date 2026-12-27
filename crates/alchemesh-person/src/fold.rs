//! Bones for the middle of a fold.
//!
//! A vertex at the elbow follows the upper arm and the forearm. The mean of two turns that are far apart
//! falls short of both, so a deep bend gets thin. Half way between the two there is a third bone here, and
//! what a vertex has of both goes to that one.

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

/// Adds the bones after the ones there are, and gives them their weights.
pub(crate) fn folds(joints: &[Joint], bones: usize, twists: &[Twist], weights: &mut [[(u8, u8); MOST_JOINTS]]) -> Vec<Fold> {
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
        for follows in weights.iter_mut() {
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
            if shared > 0 {
                // One of the four is free now, or has so little that the new bone can take it.
                let least = follows.iter_mut().min_by_key(|(_, part)| *part).expect("four of them");
                *least = (bone as u8, least.1 + shared);
            }
        }
    }
    folds
}
