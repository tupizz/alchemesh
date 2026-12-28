//! Room for the arms of a body that is wider than the one the poses were made for.
//!
//! A pose says where a limb points, so an arm that hangs beside the middle body would hang inside of a wide
//! one. A hand that touches the body goes along with the skin that it touches, as on a knee or a chin. Then the
//! arm opens at the shoulder until its skin is as far from the body as it is in the middle body.

use alchemesh_geometry::math::Vec3;
use alchemesh_rig::Motion;

use crate::bend::{after, around, back, SIDES};
use crate::{Body, Part, Pose, Shaped, Side};

/// One of so many vertices of an arm is enough to know where it is.
const EVERY_VERTEX: usize = 7;
/// One of so many faces of a body is enough to know where it is.
const EVERY_FACE: usize = 17;
/// A hand that is closer than this touches the body, in metres.
const TOUCHES: f64 = 0.03;
/// Skin that is further away than this is not beside the arm, in metres.
const BESIDE: f64 = 0.16;
/// An arm this deep in the body is good enough, in metres.
const CLOSE: f64 = 1e-3;
/// An arm that hangs does not have to be further from the body than this.
const FREE: f64 = 0.006;
/// How many times an arm opens, and how far each time.
const TRIES: usize = 10;
/// How many times a hand goes back to what it touches.
const ROUNDS: usize = 3;
const MOST_TURN: f64 = 0.12;

/// How many points of an arm look together for what is near them.
const TOGETHER: usize = 16;

/// A piece of the surface: its middle, and the direction out of the body.
type Piece = (Vec3, Vec3);

/// For each point the piece that is nearest to it, when that is beside it, and how far it is.
fn beside(surface: &[Piece], points: &[Vec3]) -> Vec<Option<(f64, usize)>> {
    let mut found = Vec::with_capacity(points.len());
    for some in points.chunks(TOGETHER) {
        let middle = some.iter().fold(Vec3::ZERO, |sum, p| sum + *p) * (1.0 / some.len() as f64);
        let size = some.iter().map(|p| (*p - middle).len()).fold(0.0, f64::max);
        let far: Vec<f64> = surface.iter().map(|(at, _)| (*at - middle).len()).collect();
        // Nothing that is further from the middle of these points can be the nearest one for any of them.
        let least = far.iter().copied().fold(f64::MAX, f64::min);
        let most = if least < BESIDE + size { least + 2.0 * size } else { -1.0 };
        let near: Vec<usize> = (0..far.len()).filter(|at| far[*at] <= most).collect();
        found.extend(some.iter().map(|p| {
            let nearest = near.iter().map(|at| ((surface[*at].0 - *p).len(), *at)).min_by(|a, b| a.0.total_cmp(&b.0));
            nearest.filter(|(far, _)| *far < BESIDE)
        }));
    }
    found
}

impl Body {
    /// Opens the arms of a pose as far as a body needs that is wider than the middle one.
    pub(crate) fn make_room(&self, shaped: &Shaped, pose: &mut Pose) {
        let Some(middle) = &shaped.middle else { return };
        let bones = self.bones();
        let carried_by = |v: usize, top: usize| {
            let mut joint = Some(bones[usize::from(self.weights[v][0].0)].joint);
            while let Some(at) = joint.filter(|at| *at != top) {
                joint = self.joints[at].parent;
            }
            joint.is_some()
        };
        let arms = SIDES.map(|side| ["shoulder", "arm", "elbow", "hand"].map(|part| self.joint(&format!("{}_{part}", side.name()))));
        let rest: Vec<[u32; 4]> = self.quads.iter().zip(&self.region_of).filter(|(_, region)| usize::from(**region) < 4).map(|(quad, _)| *quad).step_by(EVERY_FACE).collect();
        let rest: Vec<[u32; 4]> = rest.into_iter().filter(|quad| arms.iter().all(|[collar, ..]| !carried_by(quad[0] as usize, *collar))).collect();
        let surface = |shaped: &Shaped, motions: &[Motion]| -> Vec<Piece> {
            rest.iter().map(|quad| {
                let [a, b, c, d] = quad.map(|v| self.bent(shaped, motions, v as usize));
                ((a + b + c + d) * 0.25, (c - a).cross(d - b).normalized())
            }).collect()
        };
        // An arm does not carry any of it, so these stay when an arm moves.
        let before = self.motions(middle, pose);
        let (was, now) = (surface(middle, &before), surface(shaped, &self.motions(shaped, pose)));
        for (side, [collar, arm, elbow, hand]) in SIDES.into_iter().zip(arms) {
            let skin: Vec<usize> = (0..self.verts.len()).step_by(EVERY_VERTEX).filter(|v| carried_by(*v, elbow)).collect();
            let place = |shaped: &Shaped, motions: &[Motion]| -> Vec<Vec3> { skin.iter().map(|v| self.bent(shaped, motions, *v)).collect() };
            let first = place(middle, &before);
            let on_hand = beside(&was, &first).into_iter().zip(&skin).filter(|(_, v)| carried_by(**v, hand));
            let touched = on_hand.filter_map(|(near, _)| near).min_by(|a, b| a.0.total_cmp(&b.0));
            let part = if side == Side::Left { Part::LeftHand } else { Part::RightHand };
            let goal = touched.filter(|(far, _)| *far < TOUCHES).map(|(_, at)| self.point(middle, pose, part) + now[at].0 - was[at].0);
            let chest = self.gone(shaped, pose)[self.joints[collar].parent.unwrap_or(0)].0;
            for _ in 0..ROUNDS {
                // An elbow that is out of the way lets the hand come back.
                if let Some(goal) = goal {
                    self.bring_arm(shaped, pose, side, goal);
                }
                for _ in 0..TRIES {
                    let motions = self.motions(shaped, pose);
                    let (upper, root) = self.gone(shaped, pose)[arm];
                    let mut worst = (CLOSE, Vec3::ZERO);
                    let points = place(shaped, &motions);
                    // How far each point of the arm is out of the piece of the body that is nearest to it.
                    for (at, near) in beside(&now, &points).into_iter().enumerate() {
                        let (Some((_, near)), p) = (near, points[at]) else { continue };
                        let ((place, out), (at_first, out_first)) = (now[near], was[near]);
                        let free = (first[at] - at_first).dot(out_first).clamp(0.0, FREE);
                        let need = free - (p - place).dot(out);
                        if need > worst.0 {
                            worst = (need, (p - root).cross(out));
                        }
                    }
                    let (need, axis) = worst;
                    // Nothing is in the way, or no turn of the shoulder helps.
                    if axis.len() < 0.05 {
                        break;
                    }
                    let by = around(axis.normalized(), (need / axis.len()).min(MOST_TURN));
                    pose.arm(self, side, after(back(chest), after(by, upper)));
                }
                if goal.is_none() {
                    break;
                }
            }
        }
    }
}
