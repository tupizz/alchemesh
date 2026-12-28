//! A person who moves: walks to a point, turns, stops and waves.
//!
//! A walk is a list of footprints and a formula between them. A foot keeps its print from the moment it
//! lands to the moment it leaves, and only the hips, the knees and the arms follow from there. So a foot
//! that carries the person never slides. Every move starts and ends in the pose `stand`.

use std::f64::consts::PI;

use alchemesh_geometry::math::Vec3;
use alchemesh_rig::reach;

use crate::bend::{SIDES, Turn, after, around, back, between, mix, turn};
use crate::number::sin_cos;
use crate::{Body, Pose, Shaped};

/// One thing that a person does.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Move {
    /// Turns to a point of the floor and walks there
    Walk([f64; 2]),
    /// Turns on the spot, in radians, to their left when it is more than zero
    Turn(f64),
    /// Stands for some seconds
    Stop(f64),
    /// Waves for some seconds with the right hand
    Wave(f64),
}

const LEFT: Vec3 = Vec3::new(1.0, 0.0, 0.0);
const BEHIND: Vec3 = Vec3::new(0.0, 1.0, 0.0);
const UP: Vec3 = Vec3::new(0.0, 0.0, 1.0);
const REST: Turn = [0.0, 0.0, 0.0, 1.0];

/// Steps of someone 1.7 m tall, in metres and seconds. The time goes with the root of the height, as a pendulum.
const STEP: f64 = 0.65;
const STEP_TIME: f64 = 0.54;
/// The part of a step in which the foot is in the air
const IN_AIR: f64 = 0.76;
/// How many moments before a long step the hips start to come down
const EARLY: usize = 3;
/// More than this and the person turns before the first step, in steps of at most `MOST_TURN`.
const FREE_TURN: f64 = 30.0 * PI / 180.0;
const MOST_TURN: f64 = 75.0 * PI / 180.0;

/// Where a foot is on the floor, by its ankle, and where it points.
#[derive(Debug, Clone, Copy)]
struct Print {
    ankle: Vec3,
    yaw: f64,
}

/// A foot that goes to a new print.
#[derive(Debug, Clone, Copy)]
struct Step {
    foot: usize,
    lands: f64,
    print: Print,
    /// How long it is, 1 for a whole one
    size: f64,
}

/// Where a foot is at some moment.
#[derive(Debug, Clone, Copy)]
struct Foot {
    ankle: Vec3,
    /// How far the heel is up, or the toes when it is below zero
    pitch: f64,
    /// How far the toes stay behind the foot, to lie on the floor
    toes: f64,
    yaw: f64,
}

/// A person at some moment, before the legs are on the feet.
struct Moment {
    /// The arms, the back and the head
    pose: Pose,
    hips: Vec3,
    tilt: Turn,
    feet: [Foot; 2],
    /// How far a leg can stretch, beside a leg in `stand`
    stretch: f64,
}

/// What a body has to know to stand and walk.
struct Walker<'a> {
    shaped: &'a Shaped,
    stand: Pose,
    wave: Pose,
    /// How large the person is beside someone of 1.7 m
    size: f64,
    hips: Vec3,
    /// From the hips to each ankle, in `stand`
    ankles: [Vec3; 2],
    /// From each ankle to the joint of the toes
    toes: [Vec3; 2],
    /// The points of each heel that can touch the floor, from the ankle
    soles: [Vec<Vec3>; 2],
    joints: Joints,
}

struct Joints {
    hips: usize,
    spine: [usize; 3],
    head: [usize; 2],
    arms: [[usize; 4]; 2],
    legs: [[usize; 4]; 2],
}

/// Where a person is between two moves.
#[derive(Debug, Clone, Copy)]
struct Place {
    at: Vec3,
    yaw: f64,
}

/// From 0 to 1 without a jerk at the ends.
fn smooth(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * t * (t * (6.0 * t - 15.0) + 10.0)
}

/// From `a` to `b` with a speed at each end, in units of the whole way.
fn curve([a, from]: [Vec3; 2], [b, to]: [Vec3; 2], t: f64) -> Vec3 {
    let (t2, t3) = (t * t, t * t * t);
    a * (2.0 * t3 - 3.0 * t2 + 1.0) + from * (t3 - 2.0 * t2 + t) + b * (3.0 * t2 - 2.0 * t3) + to * (t3 - t2)
}

fn yawed(yaw: f64) -> Turn {
    around(UP, yaw)
}

/// The short way from one direction to another.
fn turned(from: f64, to: f64) -> f64 {
    let by = to - from;
    by - 2.0 * PI * (by / (2.0 * PI)).round()
}

impl Body {
    /// The poses of a person who does one move after the other, `MOMENTS` in a second. The hips go along
    /// with them, from the origin, and the feet stay on z = 0.
    #[must_use]
    pub fn play(&self, shaped: &Shaped, moves: &[Move]) -> Vec<Pose> {
        let walker = Walker::new(self, shaped);
        let mut place = Place { at: Vec3::ZERO, yaw: 0.0 };
        let mut moments = Vec::new();
        let mut late = 0.0;
        for one in moves {
            let start = place;
            let steps = walker.steps(&mut place, *one);
            let seconds = match one {
                Move::Walk(_) | Move::Turn(_) => steps.last().map_or(0.0, |step| step.lands + 0.2 * walker.step_time()),
                Move::Stop(seconds) | Move::Wave(seconds) => *seconds,
            };
            let mut now = late;
            while now < seconds {
                moments.push(match one {
                    Move::Walk(_) | Move::Turn(_) => walker.walking(start, &steps, now),
                    Move::Stop(_) => walker.standing(place),
                    Move::Wave(_) => walker.waving(place, now, seconds),
                });
                now += 1.0 / Self::MOMENTS;
            }
            late = now - seconds;
        }
        moments.push(walker.standing(place));

        // The hips come down where a leg would be too short. They start before that and end after it.
        let low: Vec<f64> = moments.iter().map(|moment| walker.too_high(moment)).collect();
        let near = |of: &[f64], at: usize| of[at.saturating_sub(EARLY)..(at + EARLY + 1).min(of.len())].to_vec();
        let wide: Vec<f64> = (0..low.len()).map(|at| near(&low, at).into_iter().fold(0.0, f64::max)).collect();
        for (at, moment) in moments.iter_mut().enumerate() {
            let around = near(&wide, at);
            moment.hips.z -= around.iter().sum::<f64>() / around.len() as f64;
        }
        moments.into_iter().map(|moment| walker.posed(moment)).collect()
    }

    /// How many poses [`Body::play`] has in a second
    pub const MOMENTS: f64 = 30.0;
}

impl<'a> Walker<'a> {
    fn new(body: &'a Body, shaped: &'a Shaped) -> Self {
        let named = |name: &str| {
            let mut pose = Pose::named(body, name).unwrap_or_else(|_| Pose::rest(body));
            body.make_room(shaped, &mut pose);
            pose
        };
        let of = |parts: [&str; 4]| SIDES.map(|side| parts.map(|part| body.joint(&format!("{}_{part}", side.name()))));
        let joints = Joints {
            hips: body.joint("hips"),
            spine: ["spine_1", "spine_2", "spine_3"].map(|name| body.joint(name)),
            head: ["neck", "head"].map(|name| body.joint(name)),
            arms: of(["shoulder", "arm", "elbow", "hand"]),
            legs: of(["leg", "knee", "foot", "toe_base"]),
        };
        let stand = named("stand");
        let motions = body.motions(shaped, &stand);
        let floor = body.bend(shaped, &motions).iter().map(|p| p.z).fold(f64::MAX, f64::min);
        let at = |joint: usize| shaped.joints[joint].mul_mat3(&motions[joint].turn) + Vec3::from_array(motions[joint].shift);
        let hips = at(joints.hips);
        let low = shaped.verts.iter().map(|p| p.z).fold(f64::MAX, f64::min);
        let sole = |foot: usize| {
            let own = shaped.verts.iter().zip(&body.weights).filter(|(p, bones)| usize::from(bones[0].0) == foot && p.z < low + 0.03);
            own.map(|(p, _)| *p - shaped.joints[foot]).collect()
        };
        Self {
            shaped,
            wave: named("wave"),
            size: shaped.verts.iter().map(|p| p.z).fold(0.0, f64::max) / 1.7,
            hips: hips - UP * floor,
            ankles: joints.legs.map(|leg| at(leg[2]) - hips),
            toes: joints.legs.map(|leg| shaped.joints[leg[3]] - shaped.joints[leg[2]]),
            soles: joints.legs.map(|leg| sole(leg[2])),
            stand,
            joints,
        }
    }

    fn step_time(&self) -> f64 {
        STEP_TIME * self.size.sqrt()
    }

    /// The print of a foot of someone who stands in `place`. `wide` is 1 for that, and less in a walk.
    fn print(&self, foot: usize, place: Place, wide: f64) -> Print {
        let ankle = self.hips + self.ankles[foot];
        let own = Vec3::new(ankle.x * wide, ankle.y, ankle.z);
        Print { ankle: place.at + turn(yawed(place.yaw), own), yaw: place.yaw }
    }

    /// The steps of a move. The person is where they lead after them.
    fn steps(&self, place: &mut Place, one: Move) -> Vec<Step> {
        let mut steps = Vec::new();
        let (way, turning) = match one {
            Move::Walk([x, y]) => {
                let way = Vec3::new(x, y, 0.0) - place.at;
                (way, turned(place.yaw, way.x.atan2(-way.y)))
            }
            Move::Turn(by) => (Vec3::ZERO, by),
            Move::Stop(_) | Move::Wave(_) => return steps,
        };
        let far = way.len();
        let walks = far >= 0.02;
        if !walks && matches!(one, Move::Walk(_)) || turning == 0.0 && !walks {
            return steps;
        }
        let time = self.step_time();
        let mut now = 0.0;
        // The foot of the side that they turn to goes first.
        let mut foot = usize::from(turning <= 0.0);
        let mut step = |foot: usize, place: Place, wide: f64, size: f64| {
            now += time;
            steps.push(Step { foot, lands: now, print: self.print(foot, place, wide), size });
        };
        if turning.abs() > FREE_TURN || !walks {
            let turns = (turning.abs() / MOST_TURN).ceil();
            for nth in 1..=turns as usize {
                place.yaw += turning / turns;
                step(foot, *place, 1.0, 0.35);
                // The first step of the walk is the last one of the turn.
                if nth < turns as usize || !walks {
                    step(1 - foot, *place, 1.0, 0.35);
                }
            }
            foot = 1 - foot;
        } else {
            place.yaw += turning;
        }
        if !walks {
            return steps;
        }
        let count = (far / (STEP * self.size)).ceil();
        let size = far / count / (STEP * self.size);
        let start = place.at;
        for nth in 1..=count as usize {
            place.at = start + way * (nth as f64 / count);
            let is_last = nth == count as usize;
            step(foot, *place, if is_last { 1.0 } else { 0.55 }, if nth == 1 { 0.5 * size } else { size });
            foot = 1 - foot;
        }
        step(foot, *place, 1.0, 0.5 * size);
        steps
    }

    fn standing(&self, place: Place) -> Moment {
        let feet = [0, 1].map(|foot| self.flat(self.print(foot, place, 1.0)));
        Moment { pose: self.stand.clone(), hips: place.at + turn(yawed(place.yaw), self.hips), tilt: yawed(place.yaw), feet, stretch: 1.0 }
    }

    fn flat(&self, Print { ankle, yaw }: Print) -> Foot {
        Foot { ankle, pitch: 0.0, toes: 0.0, yaw }
    }

    /// A foot on its print with the heel or the toes up. It turns around the part that stays on the floor.
    fn rolled(&self, foot: usize, print: Print, pitch: f64) -> Foot {
        let roll = around(LEFT, pitch);
        let lowest = |by: Turn| self.soles[foot].iter().map(|p| turn(by, *p).z).fold(f64::MAX, f64::min);
        let ankle = if pitch > 0.0 {
            self.toes[foot] - turn(roll, self.toes[foot])
        } else {
            // A heel is round, and rolls over a point a little before its end.
            let back = self.soles[foot].iter().map(|p| p.y).fold(0.0, f64::max);
            let over = Vec3::new(0.0, 0.8 * back, lowest(REST));
            let way = over - turn(roll, over);
            Vec3::new(way.x, way.y, lowest(REST) - lowest(roll))
        };
        let ankle = print.ankle + turn(yawed(print.yaw), ankle);
        Foot { ankle, pitch, toes: pitch.max(0.0), yaw: print.yaw }
    }

    /// Where a foot is `now`, from its prints before and after.
    fn foot(&self, foot: usize, first: Print, steps: &[Step], now: f64) -> Foot {
        let time = self.step_time();
        let own = || steps.iter().filter(|step| step.foot == foot);
        let next = own().find(|step| step.lands > now);
        let last = own().take_while(|step| step.lands <= now).last();
        let start = Step { foot, lands: f64::MIN, print: first, size: 0.0 };
        let last = last.copied().unwrap_or(start);

        // On the floor: it lands on the heel, and leaves from the toes.
        let landing = |step: Step| -20.0_f64.to_radians() * step.size;
        let on_floor = |from: Step, next: Option<Step>, now: f64| {
            let lands = landing(from) * (1.0 - smooth((now - from.lands) / (0.3 * time)));
            let leaves = next.map_or(0.0, |next| {
                let end = next.lands - IN_AIR * time;
                let start = (end - 0.62 * time).max(0.0).max(from.lands);
                // Someone who stops leaves the last long step as they leave the others.
                let most = 58.0_f64.to_radians() * next.size.max(from.size) * ((end - start) / (0.62 * time)).min(1.0);
                let part = ((now - start) / (end - start)).clamp(0.0, 1.0);
                most * part * part * (1.5 - 0.5 * part)
            });
            self.rolled(foot, from.print, lands + leaves)
        };
        let Some(next) = next.copied() else { return on_floor(last, None, now) };
        let end = next.lands - IN_AIR * time;
        if now <= end {
            return on_floor(last, Some(next), now);
        }

        // In the air, with the speed that it has on the floor at both ends.
        let (tiny, air) = (1e-4, IN_AIR * time);
        let (left, before) = (on_floor(last, Some(next), end), on_floor(last, Some(next), end - tiny));
        let (there, later) = (on_floor(next, None, next.lands), on_floor(next, None, next.lands + tiny));
        let part = (now - end) / air;
        let speed = |a: Foot, b: Foot| [(b.ankle - a.ankle) * (air / tiny), Vec3::X * ((b.pitch - a.pitch) * (air / tiny))];
        let ([go, tip], [come, drop]) = (speed(before, left), speed(there, later));
        // A short step after a long one still leaves with the heel up, and its toes have to pass over the floor.
        let lift = UP * (0.07 * self.size * next.size.max(last.size).max(0.5) * sin_cos(PI * (0.9 * part.sqrt() + 0.1 * part)).0.powi(2));
        // It is over its print a little before it lands, so it comes down and does not slide in.
        // A short step lands flat, and has to be there sooner than one that lands on the heel.
        let over = curve([left.ankle, go], [there.ankle, come], (part / (0.8 + 0.15 * next.size)).min(1.0));
        let up = curve([left.ankle, go], [there.ankle, come], part).z;
        Foot {
            ankle: Vec3::new(over.x, over.y, up) + lift,
            pitch: curve([Vec3::X * left.pitch, tip], [Vec3::X * there.pitch, drop], part).x,
            toes: left.toes * (1.0 - smooth(1.4 * part)),
            yaw: left.yaw + turned(left.yaw, there.yaw) * smooth(part),
        }
    }

    fn walking(&self, start: Place, steps: &[Step], now: f64) -> Moment {
        let time = self.step_time();
        let first = [0, 1].map(|foot| self.print(foot, start, 1.0));
        let feet = [0, 1].map(|foot| self.foot(foot, first[foot], steps, now));

        // Whenever a foot lands, the hips are between the two.
        let nth = ((now / time) as usize).min(steps.len());
        let knot = |count: isize| {
            let mut on = first;
            for step in &steps[..count.clamp(0, steps.len() as isize) as usize] {
                on[step.foot] = step.print;
            }
            let yaw = on[0].yaw + 0.5 * turned(on[0].yaw, on[1].yaw);
            let ankles = (self.ankles[0] + self.ankles[1]) * 0.5;
            ((on[0].ankle + on[1].ankle) * 0.5 - turn(yawed(yaw), ankles), yaw)
        };
        let nth = nth as isize;
        let (before, (from, yaw), (to, _), later) = (knot(nth - 1), knot(nth), knot(nth + 1), knot(nth + 2));
        let part = (now / time - nth as f64).min(1.0);
        let is_end = |at: isize| at <= 0 || at >= steps.len() as isize;
        let speed = |at: isize, a: Vec3, b: Vec3| if is_end(at) { Vec3::ZERO } else { (b - a) * 0.5 };
        let mut hips = curve([from, speed(nth, before.0, to)], [to, speed(nth + 1, from, later.0)], part);
        let angle = |to: f64| Vec3::X * turned(yaw, to);
        let ahead = angle(knot(nth + 1).1);
        let yaw = yaw + curve([Vec3::ZERO, speed(nth, angle(before.1), ahead)], [ahead, speed(nth + 1, Vec3::ZERO, angle(later.1))], part).x;

        // How much of a whole walk this is: nothing at both ends.
        let size = |at: isize| if is_end(at) { 0.0 } else { steps[at as usize].size.max(steps[at as usize - 1].size) };
        let much = size(nth) + (size(nth + 1) - size(nth)) * smooth(part);
        // 1 when the left foot lands and -1 when the right one does, and in the middle the other way round.
        let sign = match steps.get(nth as usize) {
            Some(step) if step.foot == 0 => -1.0,
            Some(_) => 1.0,
            None => 0.0,
        };
        let (across, along) = sin_cos(PI * part);
        let round = 2.0 * along * along - 1.0;
        let (across, along) = (sign * across, sign * along);

        // They are a little before the middle, over the leg that comes. So it lands nearly straight, and the
        // body goes up over it and down to the next one.
        hips += turn(yawed(yaw), LEFT) * (0.022 * self.size * much * across) - turn(yawed(yaw), BEHIND) * (self.size * much * (0.024 + 0.02 * round));
        hips.z = self.hips.z - self.size * much * (0.013 + 0.013 * round);
        let bow = |degrees: f64| around(LEFT, degrees.to_radians());
        let hip_yaw = -5.0_f64.to_radians() * much * along;
        let list = -3.0_f64.to_radians() * much * across;
        let tilt = after(around(UP, hip_yaw), around(BEHIND, list));

        let mut pose = self.stand.clone();
        // The chest goes against the hips, and the head stays where it looks.
        let chest = after(around(UP, -0.8 * hip_yaw), bow(3.0 * much));
        let spine = after(back(tilt), chest);
        let third = around_part(spine, 1.0 / 3.0);
        for joint in self.joints.spine {
            pose.turns[joint] = third;
        }
        for joint in self.joints.head {
            pose.turns[joint] = crate::bend::half(back(chest));
        }
        for (side, own) in [1.0, -1.0].into_iter().enumerate() {
            // An arm goes with the leg of the other side.
            let ahead = -own * along;
            let [shoulder, arm, elbow, hand] = self.joints.arms[side];
            let swing = bow(-much * (22.0 * ahead - 6.0));
            let hangs = after(pose.turns[shoulder], pose.turns[arm]);
            pose.turns[shoulder] = REST;
            pose.turns[arm] = after(back(chest), after(swing, hangs));
            let fold = around(turn(back(hangs), LEFT), -(much * (12.0 + 8.0 * ahead)).to_radians());
            pose.turns[elbow] = after(fold, pose.turns[elbow]);
            let forearm = (self.shaped.joints[hand] - self.shaped.joints[elbow]).normalized();
            pose.turns[hand] = after(around(forearm, own * (35.0 * much).to_radians()), pose.turns[hand]);
        }
        Moment { pose, hips, tilt: after(yawed(yaw), tilt), feet, stretch: 0.998 }
    }

    fn waving(&self, place: Place, now: f64, seconds: f64) -> Moment {
        let rise = 0.6_f64.min(seconds / 2.0);
        let much = smooth(now / rise) * smooth((seconds - now) / rise);
        let mut moment = self.standing(place);
        let pose = &mut moment.pose;
        let [shoulder, arm, elbow, hand] = self.joints.arms[1];
        for joint in 0..pose.turns.len() {
            if joint != self.joints.hips && !self.joints.legs.iter().flatten().any(|leg| *leg == joint) {
                pose.turns[joint] = mix(self.stand.turns[joint], self.wave.turns[joint], much);
            }
        }
        // The forearm goes from side to side, and the hand is a little late.
        let upper = after(pose.turns[shoulder], pose.turns[arm]);
        let sway = |late: f64, degrees: f64| (much * degrees * sin_cos(2.0 * PI * 1.4 * now - late).0).to_radians();
        let ahead = turn(back(upper), BEHIND);
        let fore = after(around(ahead, sway(0.0, 18.0)), pose.turns[elbow]);
        pose.turns[elbow] = fore;
        let ahead = turn(back(after(upper, fore)), BEHIND);
        pose.turns[hand] = after(around(ahead, sway(0.9, 9.0)), pose.turns[hand]);
        moment
    }

    /// How far the hips are over what the legs can reach, when they stretch as far as in `stand`.
    fn too_high(&self, Moment { hips, tilt, feet, stretch, .. }: &Moment) -> f64 {
        let rest = |joint: usize| self.shaped.joints[joint];
        let over = |((&[leg, ..], ankle), foot): ((&[usize; 4], &Vec3), &Foot)| {
            let carried = rest(leg) - rest(self.joints.hips);
            let long = (*ankle - carried).len() * stretch;
            let from = *hips + turn(*tilt, carried) - foot.ankle;
            from.z - (long * long - from.x * from.x - from.y * from.y).max(0.0).sqrt()
        };
        self.joints.legs.iter().zip(&self.ankles).zip(feet).map(over).fold(0.0, f64::max)
    }

    /// Puts the hips in their place and the legs on their feet.
    fn posed(&self, Moment { mut pose, hips, tilt, feet, .. }: Moment) -> Pose {
        let rest = |joint: usize| self.shaped.joints[joint];
        pose.shift = hips - rest(self.joints.hips);
        pose.turns[self.joints.hips] = tilt;
        for ([leg, knee, foot, toes], goal) in self.joints.legs.into_iter().zip(feet) {
            let from = hips + turn(tilt, rest(leg) - rest(self.joints.hips));
            let bones = [rest(knee) - rest(leg), rest(foot) - rest(knee)];
            let ahead = turn(yawed(goal.yaw), -BEHIND);
            let Ok(way) = reach(from.to_array(), bones.map(|bone| bone.len()), goal.ankle.to_array(), ahead.to_array()) else { continue };
            let (middle, end) = (Vec3::from_array(way.middle), Vec3::from_array(way.end));
            // From the direction that the foot has, so that a leg does not wring.
            let turned = |bone: Vec3, to: Vec3| {
                let base = yawed(goal.yaw);
                after(base, between(bone.normalized(), turn(back(base), to.normalized())))
            };
            let (thigh, shin) = (turned(bones[0], middle - from), turned(bones[1], end - middle));
            pose.turns[leg] = after(back(tilt), thigh);
            pose.turns[knee] = after(back(thigh), shin);
            pose.turns[foot] = after(back(shin), after(yawed(goal.yaw), around(LEFT, goal.pitch)));
            pose.turns[toes] = around(LEFT, -goal.toes);
        }
        pose
    }
}

/// A part of a turn, the short way.
fn around_part(whole: Turn, part: f64) -> Turn {
    mix(REST, whole, part)
}
