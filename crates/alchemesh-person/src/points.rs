//! Brings a hand, a foot, the hips or the head of a pose to a point.
//!
//! The order is the one of a body: the hips go first, the back leans with the head, the legs keep the feet
//! where they are, and the arms come last. What nobody asked for stays as the pose has it. A point out of
//! reach gets the nearest pose, and how far that is.

use std::f64::consts::PI;

use alchemesh_geometry::math::Vec3;
use alchemesh_rig::reach;

use crate::bend::{after, around, back, between, half, mix, turn, Turn};
use crate::number::sin_cos;
use crate::{Body, Pose, Shaped, Side};

/// What a person can bring to a point.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// The middle of the palm
    LeftHand,
    RightHand,
    /// Under the ankle, on the floor when the foot is flat
    LeftFoot,
    RightFoot,
    /// Between the two legs
    Hips,
    /// Between the ears
    Head,
}

const SIDES: [Side; 2] = [Side::Left, Side::Right];
/// What bends when the head goes away from the hips.
const BACK: [&str; 4] = ["spine_1", "spine_2", "spine_3", "neck"];
const MOST_LEAN: f64 = 75.0 * PI / 180.0;
/// How far an elbow or a knee folds.
const MOST_FOLD: f64 = 149.0 * PI / 180.0;
/// An upper arm goes back up to 60 degrees from hanging, whatever its cone allows.
const MOST_BACK: f64 = 149.0 * PI / 180.0;
const FRONT: Vec3 = Vec3::new(0.0, -1.0, 0.0);
/// A pose has its own way to hold an elbow, and this far from it the arm hangs as any other.
const OWN_WAY: f64 = 0.35;
/// Closer than this is there, in metres. A point that was rounded to centimetres is at most 0.9 cm away.
const THERE: f64 = 0.01;

/// How a limb likes to bend. `x` is away from the body, for both sides.
struct Limb {
    /// When it points along `rest`, its middle is on the side of `side`. Both go along with the limb.
    rest: Vec3,
    side: Vec3,
    /// The upper bone stays in a cone around this direction.
    cone: Vec3,
    wide: f64,
}

/// The elbow is behind an arm that hangs, under one that reaches forward and outside of one that goes up. The
/// only direction without an answer is up behind the head, where no hand goes.
const ARM: Limb = Limb { rest: Vec3::new(0.3, -0.7, -0.7), side: Vec3::new(0.45, 0.5, -0.7), cone: Vec3::new(0.75, -0.6, -0.2), wide: 106.0 * PI / 180.0 };
const LEG: Limb = Limb { rest: Vec3::new(0.0, -0.5, -0.85), side: Vec3::new(0.0, -0.85, 0.5), cone: Vec3::new(0.25, -0.6, -0.75), wide: 80.0 * PI / 180.0 };

/// The two bones of a limb in a pose, from where it starts.
struct Bones {
    middle: Vec3,
    end: Vec3,
}

impl Bones {
    /// 1 when the goal is where the pose has the end, and 0 when it is far from there.
    fn near(&self, goal: Vec3) -> f64 {
        (1.0 - (goal - self.end).len() / OWN_WAY).max(0.0)
    }
}

impl Part {
    pub const ALL: [Self; 6] = [Self::LeftHand, Self::RightHand, Self::LeftFoot, Self::RightFoot, Self::Hips, Self::Head];

    /// How a script calls it.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Self::LeftHand => "left_hand",
            Self::RightHand => "right_hand",
            Self::LeftFoot => "left_foot",
            Self::RightFoot => "right_foot",
            Self::Hips => "hips",
            Self::Head => "head",
        }
    }
}

impl Limb {
    /// The bones that bring the end of `now` to `goal`, or as near as they can.
    fn bring(&self, side: Side, now: &Bones, goal: Vec3, near: f64, clear: &dyn Fn(Vec3) -> Vec3) -> Bones {
        let out = |p: Vec3| if side == Side::Left { p } else { Vec3::new(-p.x, p.y, p.z) }.normalized();
        let (rest, likes, cone) = (out(self.rest), out(self.side), out(self.cone));
        let lengths = [now.middle.len(), (now.end - now.middle).len()];
        let across = |p: Vec3, along: Vec3| (p - along * p.dot(along)).normalized();
        let likely = |along: Vec3| across(turn(between(rest, along), likes), along);

        // How the pose turns the middle away from there, and a part of that while the goal is near.
        let was = now.end.normalized();
        let (usual, own) = (likely(was), across(now.middle, was));
        let own = if now.middle.normalized().cross(was).len() < 0.02 { 0.0 } else { usual.cross(own).dot(was).atan2(usual.dot(own)) };

        let folded = |[a, b]: [f64; 2]| (a * a + b * b + 2.0 * a * b * sin_cos(MOST_FOLD).1).sqrt();
        let along = if goal.len() > 1e-6 { goal.normalized() } else { was };
        let goal = along * goal.len().max(folded(lengths));
        let bend = turn(around(along, near * own), likely(along));
        // A middle that would be in the body goes around the limb to the front, as far as it has to.
        let front = across(FRONT, along);
        let mut middle = now.middle;
        for step in 0..=16 {
            let bend = bend + (front - bend) * (f64::from(step) / 16.0);
            let Ok(way) = reach([0.0; 3], lengths, goal.to_array(), bend.to_array()) else { break };
            middle = Vec3::from_array(way.middle);
            if clear(middle) == middle {
                break;
            }
        }
        // The upper bone stops at its cone, and the other one still points to the goal.
        let upper = clear(within(FRONT, within(cone, middle.normalized(), self.wide), MOST_BACK) * lengths[0]).normalized();
        let middle = upper * lengths[0];
        Bones { middle, end: middle + within(upper, (goal - middle).normalized(), MOST_FOLD) * lengths[1] }
    }
}

/// A direction, or the nearest one that is at most `most` away from another.
fn within(from: Vec3, to: Vec3, most: f64) -> Vec3 {
    let across = from.cross(to);
    let angle = across.len().atan2(from.dot(to));
    if angle <= most { to } else { turn(around(across.normalized(), most), from) }
}

impl Body {
    /// Puts a pose on the floor, by its lowest point.
    pub fn put_down(&self, shaped: &Shaped, pose: &mut Pose) {
        pose.shift.z -= self.bend(shaped, &self.motions(shaped, pose)).iter().map(|p| p.z).fold(f64::MAX, f64::min);
    }

    /// Where a part of the person is in a pose.
    #[must_use]
    pub fn point(&self, shaped: &Shaped, pose: &Pose, part: Part) -> Vec3 {
        let gone = self.gone(shaped, pose);
        let (joint, from) = self.held(shaped, part);
        let (carried, at) = gone[joint];
        match part {
            // A foot can be up on its toes, and its point is still straight under the ankle.
            Part::LeftFoot | Part::RightFoot => at + from,
            _ => at + turn(carried, from),
        }
    }

    /// The joint that a part goes with, and where its point is from there.
    fn held(&self, shaped: &Shaped, part: Part) -> (usize, Vec3) {
        let at = |name: &str| shaped.joints[self.joint(name)];
        let joint = self.joint(if part == Part::Head { "head" } else { part.name() });
        let from = match part {
            Part::LeftHand | Part::RightHand => (at(&format!("{}_middle_1", part.name())) - shaped.joints[joint]) * 0.6,
            Part::LeftFoot | Part::RightFoot => Vec3::new(0.0, 0.0, shaped.verts.iter().map(|p| p.z).fold(f64::MAX, f64::min) - shaped.joints[joint].z),
            Part::Hips => Vec3::ZERO,
            Part::Head => Vec3::new(0.0, 0.0, at("left_eye").z - shaped.joints[joint].z),
        };
        (joint, from)
    }

    /// Brings parts of a person in a pose to points, in metres and in the axes of the person. Says which parts
    /// are not there, and how far they are from it.
    pub fn bring(&self, shaped: &Shaped, pose: &mut Pose, goals: &[(Part, Vec3)]) -> Vec<(Part, f64)> {
        let goal = |part: Part| goals.iter().find(|(there, _)| *there == part).map(|(_, goal)| *goal);
        let before = self.gone(shaped, pose);
        let feet = [Part::LeftFoot, Part::RightFoot].map(|foot| {
            let (joint, under) = self.held(shaped, foot);
            (goal(foot).map(|goal| goal - under), before[joint])
        });
        let (hips, head, start) = (goal(Part::Hips), goal(Part::Head), pose.shift);
        if let Some(hips) = hips {
            pose.shift += hips - before[self.joint("hips")].1;
        }
        self.stand_on(shaped, pose, &feet, hips.is_some());
        if let (Some(_), None) = (hips, head) {
            self.balance(shaped, pose, &before, &feet);
        }
        if let Some(head) = head {
            for _ in 0..8 {
                self.lean(shaped, pose, head, &before);
                // The back has one length, and the hips give the rest.
                if hips.is_none() {
                    pose.shift += head - self.point(shaped, pose, Part::Head);
                    self.stand_on(shaped, pose, &feet, false);
                }
            }
            self.hang(shaped, pose, &before);
        }
        for (side, (goal, (level, at))) in SIDES.into_iter().zip(feet) {
            if goal.is_some() || pose.shift != start {
                self.bring_leg(shaped, pose, side, goal.unwrap_or(at), level);
            }
        }
        for (side, hand) in SIDES.into_iter().zip([Part::LeftHand, Part::RightHand]) {
            if let Some(goal) = goal(hand) {
                self.bring_arm(shaped, pose, side, goal);
            }
        }
        let far = goals.iter().map(|(part, goal)| (*part, (self.point(shaped, pose, *part) - *goal).len()));
        far.filter(|(_, far)| *far > THERE).collect()
    }

    /// Arms still hang from a back that leans.
    fn hang(&self, shaped: &Shaped, pose: &mut Pose, before: &[(Turn, Vec3)]) {
        for side in SIDES {
            let [chest, arm] = [self.joint("spine_3"), self.limb(side, ["arm"])[0]];
            pose.arm(self, side, after(back(self.gone(shaped, pose)[chest].0), before[arm].0));
        }
    }

    /// Leans a person whose hips went away until the weight is over the feet again, half in the hips and half
    /// in the back. The face stays as it was.
    fn balance(&self, shaped: &Shaped, pose: &mut Pose, before: &[(Turn, Vec3)], feet: &[(Option<Vec3>, (Turn, Vec3)); 2]) {
        let size = shaped.joints[self.joint("head")].z / 1.5;
        let middle = (feet[0].0.unwrap_or(feet[0].1 .1).y + feet[1].0.unwrap_or(feet[1].1 .1).y) * 0.5;
        // At least a little before the ankles. A chair carries whoever was further behind already.
        let was = self.weight(before) - (feet[0].1 .1.y + feet[1].1 .1.y) * 0.5;
        let most = was.max(-0.03 * size);
        let start = pose.clone();
        let (mut low, mut high) = (0.0, MOST_LEAN);
        for step in 0..14 {
            // First as it is. Most people need nothing.
            let lean = if step == 0 { 0.0 } else { 0.5 * (low + high) };
            *pose = start.clone();
            let part = around(Vec3::X, 0.125 * lean);
            let hips = self.joint("hips");
            pose.turns[hips] = after(around(Vec3::X, 0.5 * lean), pose.turns[hips]);
            for joint in BACK {
                self.turn_joint(shaped, pose, self.joint(joint), part);
            }
            let head = self.joint("head");
            pose.turns[head] = after(back(self.gone(shaped, pose)[self.joint("neck")].0), before[head].0);
            self.hang(shaped, pose, before);
            for (side, (goal, (level, at))) in SIDES.into_iter().zip(feet) {
                self.bring_leg(shaped, pose, side, goal.unwrap_or(*at), *level);
            }
            if self.weight(&self.gone(shaped, pose)) - middle > most {
                low = lean;
            } else if step == 0 {
                break;
            } else {
                high = lean;
            }
        }
    }

    /// How far behind the middle of the body is, from where its joints are and what each piece of an adult weighs.
    fn weight(&self, gone: &[(Turn, Vec3)]) -> f64 {
        let at = |name: &str| gone[self.joint(name)].1.y;
        let of = |parts: [&str; 2], share: f64| -> f64 {
            SIDES.into_iter().flat_map(|side| self.limb(side, parts)).map(|joint| gone[joint].1.y).sum::<f64>() * 0.5 * share
        };
        0.08 * at("head") + 0.25 * (at("hips") + at("spine_3")) + of(["arm", "elbow"], 0.028) + of(["elbow", "hand"], 0.022) + of(["leg", "knee"], 0.1) + of(["knee", "foot"], 0.045) + of(["foot", "toe_base"], 0.015)
    }

    /// Turns a joint and all that it carries, in the axes of the person.
    fn turn_joint(&self, shaped: &Shaped, pose: &mut Pose, joint: usize, by: Turn) {
        let carried = self.gone(shaped, pose)[self.joints[joint].parent.unwrap_or(0)].0;
        pose.turns[joint] = after(back(carried), after(by, after(carried, pose.turns[joint])));
    }

    /// Takes the hips to where both legs have their feet. A foot that has to be too far away gets no help from
    /// hips that somebody put in their place, and never takes the other foot from the floor.
    fn stand_on(&self, shaped: &Shaped, pose: &mut Pose, feet: &[(Option<Vec3>, (Turn, Vec3)); 2], fixed: bool) {
        for turn in 0..48 {
            // The foot that carries comes last.
            let nth = (turn + usize::from(feet[1].0.is_some())) % 2;
            let (goal, (_, at)) = &feet[nth];
            if goal.is_none() || !fixed {
                let [leg, knee, foot] = self.limb(SIDES[nth], ["leg", "knee", "foot"]);
                let long = |from: usize, to: usize| (shaped.joints[to] - shaped.joints[from]).len();
                let (thigh, shin) = (long(leg, knee), long(knee, foot));
                let way = goal.unwrap_or(*at) - self.gone(shaped, pose)[leg].1;
                if way.len() > 0.9999 * (thigh + shin) {
                    pose.shift += way * (1.0 - 0.9999 * (thigh + shin) / way.len());
                }
            }
        }
    }

    /// Bends the back so that the head is in the direction of its goal. The face follows half of the way.
    fn lean(&self, shaped: &Shaped, pose: &mut Pose, goal: Vec3, before: &[(Turn, Vec3)]) {
        let joints = BACK.map(|name| self.joint(name));
        let head = self.joint("head");
        let hips = before[self.joint("hips")].0;
        for _ in 0..6 {
            let from = self.gone(shaped, pose)[joints[0]].1;
            let now = (self.point(shaped, pose, Part::Head) - from).normalized();
            let up = turn(hips, Vec3::new(0.0, 0.0, 1.0));
            let part = around_part(between(now, within(up, (goal - from).normalized(), MOST_LEAN)));
            for joint in joints {
                self.turn_joint(shaped, pose, joint, part);
            }
            let neck = self.gone(shaped, pose)[joints[3]].0;
            let leaned = after(neck, back(before[joints[3]].0));
            pose.turns[head] = after(back(neck), after(half(leaned), before[head].0));
        }
    }

    fn limb<const N: usize>(&self, side: Side, parts: [&str; N]) -> [usize; N] {
        parts.map(|part| self.joint(&format!("{}_{part}", side.name())))
    }

    /// Puts an ankle at a point, with the foot as level as it was.
    fn bring_leg(&self, shaped: &Shaped, pose: &mut Pose, side: Side, ankle: Vec3, level: Turn) {
        let [leg, knee, foot] = self.limb(side, ["leg", "knee", "foot"]);
        let gone = self.gone(shaped, pose);
        let hips = gone[self.joint("hips")].0;
        let own = |p: Vec3| turn(back(hips), p - gone[leg].1);
        let now = Bones { middle: own(gone[knee].1), end: own(gone[foot].1) };
        let near = now.near(own(ankle));
        let bones = LEG.bring(side, &now, own(ankle), near, &|knee| knee);
        let bone = |from: usize, to: usize| (shaped.joints[to] - shaped.joints[from]).normalized();
        let thigh = point_to(bone(leg, knee), pose.turns[leg], bones.middle, near);
        let shin = point_to(bone(knee, foot), pose.turns[knee], turn(back(thigh), bones.end - bones.middle), near);
        pose.turns[leg] = thigh;
        pose.turns[knee] = shin;
        pose.turns[foot] = after(back(after(hips, after(thigh, shin))), level);
    }

    /// Puts the palm of a hand at a point. The hand stays as it is on its forearm.
    fn bring_arm(&self, shaped: &Shaped, pose: &mut Pose, side: Side, goal: Vec3) {
        let [collar, arm, elbow, hand] = self.limb(side, ["shoulder", "arm", "elbow", "hand"]);
        let part = if side == Side::Left { Part::LeftHand } else { Part::RightHand };
        let palm = shaped.joints[hand] - shaped.joints[elbow] + turn(pose.turns[hand], self.held(shaped, part).1);
        let gone = self.gone(shaped, pose);
        let chest = gone[self.joints[collar].parent.unwrap_or(0)].0;
        let own = |p: Vec3| turn(back(chest), p - gone[arm].1);
        let now = Bones { middle: own(gone[elbow].1), end: own(self.point(shaped, pose, part)) };
        let near = now.near(own(goal));
        // An elbow that would be in the body goes before it, with room for the arm. A pose may rest it on the body.
        let (root, size) = (shaped.joints[arm], shaped.joints[self.joint("head")].z / 1.5);
        let trunk = shaped.joints[self.joint("spine_3")].y;
        let room = 0.1 + 0.08 * size - 0.07 * near;
        let clear = |middle: Vec3| {
            let at = root + middle;
            let deep = room * (1.0 - (at.x / (1.2 * room)).powi(2)).max(0.0).sqrt();
            if middle.z < 0.0 && (at.y - trunk).abs() < deep { Vec3::new(middle.x, trunk - deep - root.y, middle.z) } else { middle }
        };
        // The collar bone goes with the arm and takes the shoulder along, so the arm asks again from there.
        let (was, folded) = (after(pose.turns[collar], pose.turns[arm]), pose.turns[elbow]);
        for _ in 0..12 {
            let from = self.gone(shaped, pose)[arm].1;
            let bones = ARM.bring(side, &now, turn(back(chest), goal - from), near, &clear);
            let upper = point_to((shaped.joints[elbow] - shaped.joints[arm]).normalized(), was, bones.middle, near);
            pose.arm(self, side, upper);
            pose.turns[elbow] = point_to(palm.normalized(), folded, turn(back(upper), bones.end - bones.middle), near);
        }
    }
}

/// The turn that points a bone to a direction, with a part of the roll that the pose has.
fn point_to(bone: Vec3, was: Turn, to: Vec3, near: f64) -> Turn {
    let roll = after(back(between(bone, turn(was, bone))), was);
    after(between(bone, to.normalized()), mix([0.0, 0.0, 0.0, 1.0], roll, near))
}

/// A quarter of a turn, for each of the joints of the back.
fn around_part(whole: Turn) -> Turn {
    half(half(whole))
}
