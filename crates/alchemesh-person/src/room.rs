//! Room for the arms of a body that is wider than the one the poses were made for.
//!
//! A pose says where a limb points, so an arm that hangs beside the middle body would hang inside of a wide
//! one. A hand that touches the body goes along with the skin that it touches, as on a knee or a chin. Then the
//! arm opens at the shoulder until its skin is as far from the body as it is in the middle body.
//!
//! A hand that somebody drags finds its room here too: it goes over the skin and not through it.

use alchemesh_geometry::math::Vec3;
use alchemesh_rig::Motion;

use crate::bend::{after, around, back, Bone, SIDES};
use crate::points::THERE;
use crate::{Body, Part, Pose, Shaped};

/// One of so many vertices of an arm is enough to know where it is.
const EVERY_VERTEX: usize = 7;
/// One of so many faces of a body is enough to know where it is.
const EVERY_FACE: usize = 11;
/// A hand that is less than this over the skin rests on it, in metres.
const TOUCHES: f64 = 0.015;
/// Skin gives way this much under a hand, in metres.
const SINKS: f64 = 0.004;
/// A hand that somebody drags stops this far before the skin, in metres.
const BEFORE: f64 = 0.003;
/// The middle of the piece under a hand is not further than this, in metres.
const NEAR: f64 = 0.05;
/// Skin that is further away than this is not beside the arm, in metres.
const BESIDE: f64 = 0.16;
/// No skin of a hand is further than this from the middle of its palm, in metres.
const LONGEST: f64 = 0.16;
/// An arm this deep in the body is good enough, in metres.
const CLOSE: f64 = 1e-3;
/// An arm that hangs does not have to be further from the body than this.
const FREE: f64 = 0.006;
/// How many times an arm opens, and how far each time.
const TRIES: usize = 12;
/// How many times a hand that does not lie on a thigh goes back to what it touches.
const ROUNDS: usize = 3;
/// An elbow that is closer than this to the line from the shoulder to the hand does not bend, in metres.
const STRAIGHT: f64 = 0.06;
/// How far a hand comes back to the shoulder when its arm is too short to bend, in metres.
const NEARER: f64 = 0.02;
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

fn rounded(side: f64) -> f64 {
    (side * 100.0).round() / 100.0
}

impl Body {
    /// Whether a vertex goes along with a joint.
    fn carries(&self, bones: &[Bone], top: usize, v: usize) -> bool {
        let mut joint = Some(bones[usize::from(self.weights[v][0].0)].joint);
        while let Some(at) = joint.filter(|at| *at != top) {
            joint = self.joints[at].parent;
        }
        joint.is_some()
    }

    /// Some faces of the body without its arms, enough to know where it is.
    fn trunk(&self, bones: &[Bone]) -> Vec<usize> {
        let collars = SIDES.map(|side| self.limb(side, ["shoulder"])[0]);
        let mut rest: Vec<usize> = (0..self.quads.len()).filter(|quad| self.region_of[*quad] < 4).step_by(EVERY_FACE).collect();
        rest.retain(|quad| collars.iter().all(|collar| !self.carries(bones, *collar, self.quads[*quad][0] as usize)));
        rest
    }

    /// Some vertices of a joint and of what it carries.
    fn skin_from(&self, bones: &[Bone], top: usize) -> Vec<usize> {
        (0..self.verts.len()).step_by(EVERY_VERTEX).filter(|v| self.carries(bones, top, *v)).collect()
    }

    fn places(&self, shaped: &Shaped, motions: &[Motion], skin: &[usize]) -> Vec<Vec3> {
        skin.iter().map(|v| self.bent(shaped, motions, *v)).collect()
    }

    fn surface(&self, shaped: &Shaped, motions: &[Motion], quads: &[usize]) -> Vec<Piece> {
        quads.iter().map(|quad| {
            let [a, b, c, d] = self.quads[*quad].map(|v| self.bent(shaped, motions, v as usize));
            ((a + b + c + d) * 0.25, (c - a).cross(d - b).normalized())
        }).collect()
    }

    /// Brings the parts to their points as [`Body::bring`] does. The hand that is `dragged` stops at the skin of the
    /// body, and then it is not at its point.
    pub(crate) fn bring_free(&self, shaped: &Shaped, pose: &mut Pose, mut goals: Vec<(Part, Vec3)>, dragged: Option<usize>) -> Vec<(Part, f64)> {
        let start = pose.clone();
        let mut missed = self.bring(shaped, pose, &goals);
        let Some((at, side)) = dragged.and_then(|at| Some((at, SIDES.into_iter().find(|side| side.hand() == goals[at].0)?))) else { return missed };
        let bones = self.bones(shaped);
        let (rest, [hand]) = (self.trunk(&bones), self.limb(side, ["hand"]));
        let skin = self.skin_from(&bones, hand);
        // An arm does not carry any of it, so it stays while the hand looks for its place.
        let all = self.surface(shaped, &self.motions(shaped, pose), &rest);
        let (part, asked) = goals[at];
        let mut free = asked;
        for _ in 0..TRIES {
            let points = self.places(shaped, &self.motions(shaped, pose), &skin);
            let palm = self.point(shaped, pose, part);
            let mut now = all.clone();
            now.retain(|(at, _)| (*at - palm).len() < BESIDE + LONGEST);
            // All that is in the body says where to, the deepest most of all, so that the hand slides and does not jump.
            let (mut way, mut most) = (Vec3::ZERO, 0.0_f64);
            for (near, p) in beside(&now, &points).into_iter().zip(points) {
                let Some((_, near)) = near else { continue };
                let (place, out) = now[near];
                let deep = (BEFORE - (p - place).dot(out)).max(0.0);
                way += out * deep;
                most = most.max(deep);
            }
            // An arm that is too short has the hand somewhere else, and from there it does not bend in the same way.
            let short = palm - goals[at].1;
            if most == 0.0 && (free == asked || short.len() < THERE) {
                break;
            }
            free += short + way.normalized() * most;
            // The script has whole centimetres, so that is where the hand has to be free.
            goals[at].1 = Vec3::new(rounded(free.x), rounded(free.y), rounded(free.z));
            *pose = start.clone();
            missed = self.bring(shaped, pose, &goals);
            missed.retain(|(there, _)| *there != part);
            missed.push((part, (self.point(shaped, pose, part) - asked).len()));
        }
        missed
    }

    /// Opens the arms of a pose as far as a body needs that is wider than the middle one.
    pub(crate) fn make_room(&self, shaped: &Shaped, pose: &mut Pose) {
        let Some(middle) = &shaped.middle else { return };
        let bones = self.bones(shaped);
        let carried_by = |v: usize, top: usize| self.carries(&bones, top, v);
        let arms = SIDES.map(|side| self.limb(side, ["shoulder", "arm", "elbow", "hand"]));
        let rest = self.trunk(&bones);
        let surface = |shaped: &Shaped, motions: &[Motion]| self.surface(shaped, motions, &rest);
        // An arm does not carry any of it, so these stay when an arm moves.
        let before = self.motions(middle, pose);
        let (was, now) = (surface(middle, &before), surface(shaped, &self.motions(shaped, pose)));
        for (side, [collar, arm, elbow, hand]) in SIDES.into_iter().zip(arms) {
            let skin = self.skin_from(&bones, elbow);
            let first = self.places(middle, &before, &skin);
            // How far each point of the hand is over the piece that is nearest to it, and which one that is.
            let over_first = beside(&was, &first).into_iter().zip(&first).zip(&skin).filter(|(_, v)| carried_by(**v, hand));
            let over_first = over_first.filter_map(|((near, p), _)| near.map(|(far, at)| ((*p - was[at].0).dot(was[at].1), far, at)));
            let touched = over_first.filter(|(_, far, _)| *far < NEAR).min_by(|a, b| a.0.total_cmp(&b.0)).filter(|(over, ..)| *over < TOUCHES);
            let part = side.hand();
            // A hand on a thigh lies there, and the elbow goes around. One on a chin would turn away from it with the elbow.
            let lies = touched.filter(|(.., at)| self.region(rest[*at]) == "trousers").map(|(over, ..)| over.max(-SINKS));
            let (rounds, tries) = if lies.is_some() { (TRIES, 1) } else { (ROUNDS, TRIES) };
            let mut goal = touched.map(|(.., at)| self.point(middle, pose, part) + now[at].0 - was[at].0);
            let chest = self.gone(shaped, pose)[self.joints[collar].parent.unwrap_or(0)].0;
            // How far the elbow is from the line between the shoulder and the hand.
            let bent = |shaped: &Shaped, pose: &Pose| {
                let [root, elbow, hand] = [arm, elbow, hand].map(|joint| self.gone(shaped, pose)[joint].1);
                (hand - root).normalized().cross(elbow - root).len()
            };
            let bends = bent(middle, pose) > STRAIGHT;
            for at in 0..rounds * tries {
                if let Some(goal) = goal.filter(|_| at % tries == 0) {
                    self.bring_arm(shaped, pose, side, goal);
                }
                let motions = self.motions(shaped, pose);
                let (upper, root) = self.gone(shaped, pose)[arm];
                // A hand that rests stays where it is, and the elbow goes around the line to it.
                let line = goal.filter(|_| lies.is_some()).map(|goal| (goal - root).normalized());
                let (mut worst, mut lowest) = ((CLOSE, Vec3::ZERO), (f64::MAX, Vec3::ZERO));
                let points = self.places(shaped, &motions, &skin);
                // How far each point of the arm is out of the piece of the body that is nearest to it.
                for (at, near) in beside(&now, &points).into_iter().enumerate() {
                    let (Some((_, near)), p) = (near, points[at]) else { continue };
                    let ((place, out), (at_first, out_first)) = (now[near], was[near]);
                    let over = (p - place).dot(out);
                    if line.is_some() && carried_by(skin[at], hand) {
                        if over < lowest.0 {
                            lowest = (over, out);
                        }
                        continue;
                    }
                    let need = (first[at] - at_first).dot(out_first).clamp(0.0, FREE) - over;
                    if need > worst.0 {
                        let axis = (p - root).cross(out);
                        worst = (need, axis);
                    }
                }
                if let (Some(goal), Some(lies)) = (goal.as_mut().filter(|_| lowest.0 < BESIDE), lies) {
                    *goal += lowest.1 * (lies - lowest.0);
                }
                let (need, mut axis) = worst;
                if let (Some(line), Some(to)) = (line, goal.as_mut()) {
                    if bent(shaped, pose) > STRAIGHT {
                        axis = line * line.dot(axis);
                    } else if bends {
                        // A shorter arm rests its hand nearer to the shoulder, and then the elbow bends.
                        *to = *to - line * NEARER;
                        axis = Vec3::ZERO;
                    } else if need > CLOSE {
                        // The elbow of a straight arm has nowhere to go, so the hand comes away with it.
                        goal = None;
                    }
                }
                // Nothing is in the way, or no turn of the shoulder helps.
                if axis.len() >= 0.05 {
                    let by = around(axis.normalized(), (need / axis.len()).min(MOST_TURN));
                    pose.arm(self, side, after(back(chest), after(by, upper)));
                } else if goal.is_none() {
                    break;
                }
            }
        }
    }
}
