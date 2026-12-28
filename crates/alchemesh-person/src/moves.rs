//! A person who moves: walks to a point, turns, looks, reaches, stops, waves, talks, listens and takes a pose.
//!
//! A walk is a list of footprints and a formula between them. A foot keeps its print from the moment it
//! lands to the moment it leaves, and only the hips, the knees and the arms follow from there. So a foot
//! that carries the person never slides.
//!
//! A person stands between two moves, or stays in a pose. Whoever sits down keeps the place on the floor
//! where they stood, and goes back to it by the same way before a walk, a turn or another pose.

use std::cell::OnceCell;
use std::f64::consts::PI;

use alchemesh_geometry::math::Vec3;
use alchemesh_rig::reach;

use crate::bend::{SIDES, Turn, after, around, back, between, lowest, mix, turn};
use crate::number::sin_cos;
use crate::points::THERE;
use crate::{Body, Part, Pose, Shaped};

/// One thing that a person does.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Move {
    /// Turns to a point of the floor and walks there
    Walk([f64; 2]),
    /// Turns on the spot, in radians, to their left when it is more than zero
    Turn(f64),
    /// Looks at a point, with the eyes and the head, until the next walk or turn. The body turns too for
    /// what is behind them.
    Look([f64; 3]),
    /// Brings the nearest hand to a point, until the next walk, turn or pose. Nobody walks or leans for that.
    Reach([f64; 3]),
    /// Brings the nearest hand to the middle of a thing that is so far from there to its side, and closes it. The
    /// hand has the thing before the body until it is put down.
    Take([f64; 3], f64),
    /// Brings the middle of the thing to a point, opens the hand and lets the arm hang again
    Put([f64; 3], f64),
    /// Stays as they are for some seconds
    Stop(f64),
    /// Waves for some seconds with the right hand
    Wave(f64),
    /// Talks for some seconds, with the mouth, the head and the hands
    Talk(f64),
    /// Listens for some seconds, and nods now and then
    Listen(f64),
    /// Takes one of the poses of [`Pose::names`], and stays in it for some seconds
    Pose(&'static str, f64),
}

/// The hand that went to each point, and how far it stays from there, with 0 when it is there.
pub type Hands = Vec<(Part, f64)>;

/// What somebody does.
pub struct Act {
    /// A pose for each moment
    pub play: Vec<Pose>,
    pub hands: Hands,
    /// The hand of each take and put, and the moment when it closes or opens. `None` for a thing or a point out of reach.
    pub grips: Vec<(Part, Option<usize>)>,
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
/// How long someone 1.7 m tall takes to a pose, with the arms alone and with the whole body, in seconds
const TO_POSE: [f64; 2] = [0.7, 1.8];
/// The part of that in which one foot goes to its print, and the one after which the hips start
const TO_PRINT: f64 = 0.34;
const HIPS_WAIT: f64 = 0.12;
/// How far an elbow goes out on its way to a gesture, in degrees
const AROUND_BELLY: f64 = 12.0;
/// How long the head takes to a point, in seconds
const TO_LOOK: f64 = 0.6;
/// How long a hand takes to a point, in seconds
const TO_REACH: f64 = 0.8;
/// The seconds of a take: up, to the thing and back with it. And those of a put: to the point, back and down. A
/// hand goes over the edge of a table that way.
const TO_TAKE: [f64; 3] = [0.4, 0.6, 0.6];
const TO_PUT: [f64; 3] = [0.8, 0.5, 0.4];
/// The part of the way back in which only the fingers move
const GRIP: f64 = 0.25;
/// Where the thing is while they have it, from the hips, for someone 1.7 m tall
const CARRY: Vec3 = Vec3::new(0.2, -0.38, 0.22);
/// From the middle of a palm to its skin, and the most that a hand turns on its wrist for a thing
const PALM: f64 = 0.02;
const FINGER: f64 = 0.01;
/// How much a finger closes at a time, from flat to a fist, until it is on a thing
const CLOSING: f64 = 1.0 / 32.0;
const MOST_WRIST: f64 = 50.0 * PI / 180.0;
/// Closer than this to the side of a thing, in metres, a hand can close around it.
const TOUCHES: f64 = 0.01;
const HANDS: [Part; 2] = [Part::LeftHand, Part::RightHand];
const ON_CHIN: &str = "in \"think\" the right hand is on the chin, so it cannot go to a point or have a thing. Give one to their left";
/// A point is for the left hand when that one is nearer by this much, in metres. The right one has the others.
const NEARER: f64 = 0.001;
/// How far to a side someone looks without a turn of the body
const ASIDE: f64 = 100.0 * PI / 180.0;
/// The part of a look that the head does, and how far up or down it goes at most, as a chin does not go into
/// a shoulder. The eyes do the others, as far up or down again.
const OF_HEAD: f64 = 0.7;
const MOST_NOD: f64 = 36.0 * PI / 180.0;
/// The pose with a finger on the chin. The head turns this far in it, and the body turns for a point that is
/// further to a side than the second.
const THINK: &str = "think";
const THINKS: [f64; 2] = [8.0 * PI / 180.0, 35.0 * PI / 180.0];
/// How far a person leans for each metre that the hips go back, in radians
const LEAN: f64 = 1.5;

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

/// What brings a leg to its foot.
#[derive(Debug, Clone, Copy)]
struct Leg {
    ankle: Vec3,
    foot: Turn,
    toes: f64,
    /// How the thigh and the shin turn before they point to the foot, so that a leg does not wring
    from: [Turn; 2],
    /// The side of the knee
    ahead: Vec3,
}

impl From<Foot> for Leg {
    fn from(Foot { ankle, pitch, toes, yaw }: Foot) -> Self {
        let level = yawed(yaw);
        Self { ankle, foot: after(level, around(LEFT, pitch)), toes, from: [level; 2], ahead: turn(level, -BEHIND) }
    }
}

/// A pose that a person stays in.
struct Held {
    name: &'static str,
    pose: Pose,
    /// How every bone is turned and where it is, for someone who stood at the origin
    gone: Vec<(Turn, Vec3)>,
    /// How long they take to it
    seconds: f64,
    /// How far they lean on the way, in radians
    lean: f64,
}

/// Where a hand goes.
#[derive(Clone, Copy)]
struct Goal {
    side: usize,
    /// From the hips when it goes along with them
    point: Vec3,
    along: bool,
    /// How far the side of the thing is from there, for a hand that goes beside one
    half: Option<f64>,
    is_closed: bool,
}

/// A person at some moment, before the legs are on the feet.
struct Moment {
    /// The arms, the back and the head
    pose: Pose,
    hips: Vec3,
    tilt: Turn,
    legs: [Leg; 2],
    /// How far a leg can stretch, beside a leg in `stand`
    stretch: f64,
    /// The points where the eyes come from and go to, and how much of the way is over
    gaze: ([Option<Vec3>; 2], f64),
    /// The hands that come from a point and go to one, and how much of the way is over: first the one that
    /// reaches, and then the one with a thing
    reach: [([Option<Goal>; 2], f64); 2],
    /// How much a hand holds the head, from 0 to 1
    holds: f64,
    /// How a gesture turns the head from there: down, to their left, and over to that shoulder, in degrees
    nod: [f64; 3],
}

impl Moment {
    #[inline(never)]
    fn new(pose: Pose, hips: Vec3, tilt: Turn, legs: [Leg; 2]) -> Self {
        Self { pose, hips, tilt, legs, stretch: 1.0, gaze: ([None; 2], 0.0), reach: [([None; 2], 0.0); 2], holds: 0.0, nod: [0.0; 3] }
    }
}

/// What a body has to know to stand and walk.
struct Walker<'a> {
    body: &'a Body,
    shaped: &'a Shaped,
    stand: Pose,
    /// Where they go of someone who waves with the left hand, and with the right one
    waves: [OnceCell<Pose>; 2],
    /// Where the arms go of someone who talks, for those who do
    talk: OnceCell<Pose>,
    /// How the fingers are around a thing
    fist: OnceCell<Pose>,
    /// How every bone is turned in `stand`, and where it is
    up: Vec<(Turn, Vec3)>,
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
    eyes: [usize; 2],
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

/// How much of a gesture there is `now`: it comes and goes without a jerk.
fn much(now: f64, seconds: f64) -> f64 {
    let rise = 0.6_f64.min(seconds / 2.0);
    smooth(now / rise) * smooth((seconds - now) / rise)
}

/// From -1 to 1 and back, so many times in a second.
fn swing(often: f64, late: f64, now: f64) -> f64 {
    sin_cos(2.0 * PI * often * now - late).0
}

fn yawed(yaw: f64) -> Turn {
    around(UP, yaw)
}

/// How far someone who looks along -y turns to a point, seen from above.
fn towards(way: Vec3) -> f64 {
    way.x.atan2(-way.y)
}

/// The short way from one direction to another.
#[inline(never)]
fn turned(from: f64, to: f64) -> f64 {
    let by = to - from;
    by - 2.0 * PI * (by / (2.0 * PI)).round()
}

/// How far a palm is to the side of a thing and behind its middle, with room for the thumb
fn beside(half: f64) -> Vec3 {
    Vec3::new(half + PALM, 0.8 * half + FINGER, 0.0)
}

/// Adds the moments of so many seconds. `late` is how far the first one is after the start.
fn film(moments: &mut Vec<Moment>, late: &mut f64, seconds: f64, at: &dyn Fn(f64) -> Moment) {
    let mut now = *late;
    while now < seconds {
        moments.push(at(now));
        now += 1.0 / Body::MOMENTS;
    }
    *late = now - seconds;
}

/// Says where the eyes and a hand that reaches go in the moments from the first one on.
fn fill(moments: &mut [Moment], first: usize, gaze: [Option<Vec3>; 2], reach: [Option<Goal>; 2]) {
    let long = ((moments.len() - first) as f64).min(TO_REACH * Body::MOMENTS);
    for (nth, moment) in moments.iter_mut().skip(first).enumerate() {
        moment.reach[0] = (reach, nth as f64 / long);
        moment.gaze = (gaze, smooth(nth as f64 / (TO_LOOK * Body::MOMENTS)));
    }
}

impl Body {
    /// The poses of a person who does one move after the other, `MOMENTS` in a second. The hips go along
    /// with them, from the origin, and the feet stay on z = 0.
    #[must_use]
    pub fn play(&self, shaped: &Shaped, moves: &[Move]) -> Vec<Pose> {
        self.act(shaped, moves).map(|act| act.play).unwrap_or_default()
    }

    /// The same poses, and for each point the hand that went there with how far it stays from it.
    ///
    /// # Errors
    /// Says which hand a pose needs when it has to go to a point.
    #[inline(never)]
    pub fn act(&self, shaped: &Shaped, moves: &[Move]) -> Result<Act, String> {
        let walker = Walker::new(self, shaped);
        let mut place = Place { at: Vec3::ZERO, yaw: 0.0 };
        let mut moments = Vec::new();
        let mut late = 0.0;
        let mut held: Option<Held> = None;
        let (mut look, mut goal): (_, Option<Goal>) = (None, None);
        let (mut hands, mut grips) = (Hands::new(), Vec::new());
        let mut thing: Option<Goal> = None;
        for one in moves {
            let first = moments.len();
            let came = goal;
            if let Move::Reach(at) | Move::Take(at, _) | Move::Put(at, _) = *one {
                let point = Vec3::from_array(at);
                let half = if let Move::Take(_, half) | Move::Put(_, half) = *one { Some(half) } else { None };
                let is_put = matches!(one, Move::Put(..));
                let side = match thing {
                    Some(thing) if is_put => thing.side,
                    Some(_) if half.is_some() => return Err("a hand still has the last thing".to_string()),
                    // A hand with a thing leaves the point to the other one.
                    Some(thing) => 1 - thing.side,
                    // The thing was too far to take.
                    None if is_put => {
                        grips.push((Part::RightHand, None));
                        continue;
                    }
                    None => walker.nearest(&walker.gone(walker.staying(place, held.as_ref())), point),
                };
                let mut stays = walker.staying(place, held.as_ref());
                if side == 1 && stays.holds > 0.0 {
                    return Err(ON_CHIN.to_string());
                }
                let there = Goal { side, point, along: false, half, is_closed: is_put };
                stays.reach[0] = ([Some(there); 2], 1.0);
                let far = (self.point(shaped, &walker.posed(stays), HANDS[side]) - point).len() - half.map_or(0.0, |half| beside(half).len());
                let is_there = far < if half.is_some() { TOUCHES } else { THERE };
                hands.push((HANDS[side], if is_there { 0.0 } else { far }));
                goal = goal.filter(|goal| goal.side != side);
                if half.is_none() {
                    goal = Some(there);
                } else {
                    let carry = |is_closed: bool| Some(Goal { point: Vec3::new([CARRY.x, -CARRY.x][side], CARRY.y, CARRY.z) * walker.size, along: true, is_closed, ..there });
                    let (ways, seconds) = match is_put {
                        false => ([carry(false), Some(there), if is_there { carry(true) } else { None }], TO_TAKE),
                        true => ([Some(there), carry(!is_there), if is_there { None } else { carry(true) }], TO_PUT),
                    };
                    let mut turns_back = first;
                    for (nth, (next, seconds)) in ways.into_iter().zip(seconds).enumerate() {
                        let start = moments.len();
                        if nth == 2 - usize::from(is_put) {
                            turns_back = start;
                            grips.push((HANDS[side], is_there.then_some(start)));
                        }
                        film(&mut moments, &mut late, seconds, &|_| walker.staying(place, held.as_ref()));
                        let long = (moments.len() - start) as f64;
                        for (now, moment) in moments.iter_mut().skip(start).enumerate() {
                            moment.reach[1] = ([thing, next], now as f64 / long);
                        }
                        thing = next;
                    }
                    let aim = look.or(Some(point));
                    fill(&mut moments, first, [look, aim], [came, goal]);
                    fill(&mut moments, turns_back, [aim, look], [goal; 2]);
                    continue;
                }
            }
            let (mut one, before, looks) = (*one, look, matches!(one, Move::Look(_)));
            if let Move::Look(point) = one {
                let point = Vec3::from_array(point);
                look = Some(point);
                let stays = walker.staying(place, held.as_ref());
                let most = ASIDE + stays.holds * (THINKS[1] - ASIDE);
                if walker.aside(&walker.gone(stays), point)[0].abs() > most {
                    one = Move::Turn(turned(place.yaw, towards(point - place.at)));
                }
            }
            match one {
                Move::Walk(_) | Move::Turn(_) | Move::Pose(..) => goal = None,
                _ => {}
            }
            if matches!(one, Move::Pose(THINK, _)) && thing.is_some_and(|thing| thing.side == 1) {
                return Err(ON_CHIN.to_string());
            }
            let was = held.as_ref().map(|held| held.name);
            let next = match one {
                Move::Pose(name, _) => Some(name).filter(|name| *name != "stand"),
                Move::Walk(_) | Move::Turn(_) => None,
                _ => was,
            };
            if next != was {
                // Out of one pose by the way they came, and then into the other.
                let goal = next.map(|name| walker.held(name));
                for (start, held) in [(1.0, &held), (0.0, &goal)] {
                    if let Some(held) = held {
                        film(&mut moments, &mut late, held.seconds, &|now| walker.taking(place, held, (start - now / held.seconds).abs()));
                    }
                }
                held = goal;
            }
            let start = place;
            let busy = [0, 1].map(|side| [goal, thing].iter().flatten().any(|goal| goal.side == side));
            let steps = walker.steps(&mut place, one);
            let seconds = match one {
                Move::Walk(_) | Move::Turn(_) => steps.last().map_or(0.0, |step| step.lands + 0.2 * walker.step_time()),
                Move::Look(_) => TO_LOOK,
                Move::Reach(_) => TO_REACH,
                Move::Stop(seconds) | Move::Pose(_, seconds) | Move::Wave(seconds) | Move::Talk(seconds) | Move::Listen(seconds) => seconds,
                Move::Take(..) | Move::Put(..) => 0.0,
            };
            film(&mut moments, &mut late, seconds, &|now| {
                if let Move::Walk(_) | Move::Turn(_) = one {
                    return walker.walking(start, &steps, now);
                }
                let moment = walker.staying(place, held.as_ref());
                let much = much(now, seconds);
                match one {
                    Move::Wave(_) => walker.waving(moment, now, much, busy),
                    // One short word does not lift the hands all the way.
                    Move::Talk(_) => walker.talking(moment, now, much * seconds.min(1.0), busy),
                    Move::Listen(_) => walker.listening(moment, now, much),
                    _ => moment,
                }
            });
            if !looks && !steps.is_empty() {
                look = None;
            }
            fill(&mut moments, first, [before, look], [came, goal]);
            for moment in moments.iter_mut().skip(first) {
                moment.reach[1] = ([thing; 2], 1.0);
            }
        }
        let mut last = walker.staying(place, held.as_ref());
        last.gaze = ([look; 2], 1.0);
        last.reach = [([goal; 2], 1.0), ([thing; 2], 1.0)];
        moments.push(last);

        // The hips come down where a leg would be too short. They start before that and end after it.
        let low: Vec<f64> = moments.iter().map(|moment| walker.too_high(moment)).collect();
        let near = |all: &[f64], at: usize| {
            let from = at.saturating_sub(EARLY);
            let (mut sum, mut most, mut count) = (0.0, 0.0_f64, 0.0);
            for high in all.iter().skip(from).take(at + EARLY + 1 - from) {
                (sum, most, count) = (sum + high, most.max(*high), count + 1.0);
            }
            (sum / count, most)
        };
        let wide: Vec<f64> = (0..low.len()).map(|at| near(&low, at).1).collect();
        for (at, moment) in moments.iter_mut().enumerate() {
            moment.hips.z -= near(&wide, at).0;
        }
        Ok(Act { play: moments.into_iter().map(|moment| walker.posed(moment)).collect(), hands, grips })
    }

    /// How many poses [`Body::play`] has in a second
    pub const MOMENTS: f64 = 30.0;
}

impl<'a> Walker<'a> {
    fn new(body: &'a Body, shaped: &'a Shaped) -> Self {
        let of = |parts: [&str; 4]| SIDES.map(|side| body.limb(side, parts));
        let joints = Joints {
            hips: body.joint("hips"),
            spine: ["spine_1", "spine_2", "spine_3"].map(|name| body.joint(name)),
            head: ["neck", "head"].map(|name| body.joint(name)),
            eyes: ["left_eye", "right_eye"].map(|name| body.joint(name)),
            arms: of(["shoulder", "arm", "elbow", "hand"]),
            legs: of(["leg", "knee", "foot", "toe_base"]),
        };
        let stand = named(body, shaped, "stand");
        let motions = body.motions(shaped, &stand);
        let floor = lowest(&body.bend(shaped, &motions));
        let at = |joint: usize| shaped.joints[joint].mul_mat3(&motions[joint].turn) + Vec3::from_array(motions[joint].shift);
        let hips = at(joints.hips);
        let low = lowest(&shaped.verts);
        let sole = |foot: usize| {
            let own = shaped.verts.iter().zip(&body.weights).filter(|(p, bones)| usize::from(bones[0].0) == foot && p.z < low + 0.03);
            own.map(|(p, _)| *p - shaped.joints[foot]).collect()
        };
        let mut walker = Self {
            body,
            shaped,
            waves: [OnceCell::new(), OnceCell::new()],
            talk: OnceCell::new(),
            fist: OnceCell::new(),
            up: Vec::new(),
            size: shaped.verts.iter().map(|p| p.z).fold(0.0, f64::max) / 1.7,
            hips: hips - UP * floor,
            ankles: joints.legs.map(|leg| at(leg[2]) - hips),
            toes: joints.legs.map(|leg| shaped.joints[leg[3]] - shaped.joints[leg[2]]),
            soles: joints.legs.map(|leg| sole(leg[2])),
            stand,
            joints,
        };
        walker.up = body.gone(shaped, &walker.posed(walker.standing(Place { at: Vec3::ZERO, yaw: 0.0 })));
        walker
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
                (way, turned(place.yaw, towards(way)))
            }
            Move::Turn(by) => (Vec3::ZERO, by),
            _ => return steps,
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
        let legs = [0, 1].map(|foot| {
            let Print { ankle, yaw } = self.print(foot, place, 1.0);
            Foot { ankle, pitch: 0.0, toes: 0.0, yaw }.into()
        });
        let level = yawed(place.yaw);
        Moment::new(self.stand.clone(), place.at + turn(level, self.hips), level, legs)
    }

    fn staying(&self, place: Place, held: Option<&Held>) -> Moment {
        held.map_or_else(|| self.standing(place), |held| self.taking(place, held, 1.0))
    }

    /// A pose around the place where someone stands: the feet that are flat in it are where they were.
    fn held(&self, name: &'static str) -> Held {
        let mut pose = named(self.body, self.shaped, name);
        self.body.put_down(self.shaped, &mut pose);
        let mut gone = self.body.gone(self.shaped, &pose);
        let feet = self.joints.legs.map(|leg| leg[2]);
        let ways = feet.map(|foot| self.up[foot].1 - gone[foot].1);
        let way = match feet.map(|foot| gone[foot].0[3].abs() > 0.999) {
            [true, false] => ways[0],
            [false, true] => ways[1],
            _ => (ways[0] + ways[1]) * 0.5,
        };
        for (_, at) in &mut gone {
            *at += Vec3::new(way.x, way.y, 0.0);
        }
        let whole = [self.joints.hips, feet[0], feet[1]].iter().any(|joint| (gone[*joint].1 - self.up[*joint].1).len() > 0.01);
        // How far behind the feet the hips go.
        let behind = |of: &[(Turn, Vec3)]| of[self.joints.hips].1.y - 0.5 * (of[feet[0]].1.y + of[feet[1]].1.y);
        let lean = LEAN * (behind(&gone) - behind(&self.up)).max(0.0) / self.size;
        Held { name, pose, gone, seconds: TO_POSE[usize::from(whole)] * self.size.sqrt(), lean }
    }

    /// On the way from `stand`, where `part` is 0, to a pose, where it is 1. One foot after the other goes to
    /// its print. The hips go back before they go down, as on a chair, and the chest leans over the feet.
    fn taking(&self, place: Place, held: &Held, part: f64) -> Moment {
        let (from, to) = (&self.up, &held.gone);
        let much = smooth((part - HIPS_WAIT) / (1.0 - HIPS_WAIT));
        let (level, high) = sin_cos(0.5 * PI * much);
        let way = to[self.joints.hips].1 - from[self.joints.hips].1;
        let hips = from[self.joints.hips].1 + Vec3::new(way.x * level, way.y * level, way.z * (1.0 - high));

        let mut pose = held.pose.clone();
        for (own, stand) in pose.turns.iter_mut().zip(&self.stand.turns) {
            *own = mix(*stand, *own, much);
        }
        let lean = held.lean * sin_cos(PI * much).0;
        let bow = |share: f64| around(LEFT, share * lean);
        // The arms hang and the face looks ahead while the chest leans.
        let ([low, middle, high], [neck, head], [left, right]) = (self.joints.spine, self.joints.head, self.joints.arms.map(|arm| arm[1]));
        for (joint, share) in [(low, 1.0 / 6.0), (middle, 1.0 / 6.0), (high, 1.0 / 6.0), (neck, -0.25), (head, -0.25), (left, -1.0), (right, -1.0)] {
            pose.turns[joint] = after(bow(share), pose.turns[joint]);
        }
        let tilt = after(bow(0.5), mix(from[self.joints.hips].0, to[self.joints.hips].0, much));

        let level = yawed(place.yaw);
        let there = |p: Vec3| place.at + turn(level, p);
        let legs = [0, 1].map(|side| {
            let [leg, knee, foot, _] = self.joints.legs[side];
            let step = (part / TO_PRINT - side as f64).clamp(0.0, 1.0);
            let way = to[foot].1 - from[foot].1;
            let lift = UP * (0.25 * way.len().sqrt() * sin_cos(PI * step).0.powi(2));
            let own = |joint: usize, part: f64| after(level, mix(from[joint].0, to[joint].0, part));
            // The knee stays before the leg, and ends on the side where the pose has it.
            let [thigh, shank] = [knee, foot].map(|joint| to[joint].1 - to[leg].1);
            let along = shank.normalized();
            let side_of = (thigh - along * thigh.dot(along)).normalized();
            Leg {
                ankle: there(from[foot].1 + way * smooth(step) + lift),
                foot: own(foot, smooth(step)),
                toes: 0.0,
                from: [own(leg, much), own(knee, much)],
                ahead: turn(level, side_of * much - BEHIND * (1.0 - much)),
            }
        });
        let holds = if held.name == THINK { much } else { 0.0 };
        Moment { holds, ..Moment::new(pose, there(hips), after(level, tilt), legs) }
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
        let legs = [0, 1].map(|foot| self.foot(foot, first[foot], steps, now).into());

        // Whenever a foot lands, the hips are between the two.
        let nth = ((now / time) as usize).min(steps.len());
        let knot = |count: isize| {
            let mut on = first;
            for step in steps.iter().take(count.max(0) as usize) {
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
        Moment { stretch: 0.998, ..Moment::new(pose, hips, after(yawed(yaw), tilt), legs) }
    }

    /// A hand that is at a point leaves it to the other one.
    fn waving(&self, mut moment: Moment, now: f64, much: f64, busy: [bool; 2]) -> Moment {
        let side = usize::from(!busy[1]);
        let wave = self.waves[side].get_or_init(|| roomy(self.body, self.shaped, Pose::wave(self.body, side)));
        let pose = &mut moment.pose;
        let [shoulder, arm, elbow, hand] = self.joints.arms[side];
        for joint in 0..pose.turns.len() {
            if joint != self.joints.hips && !self.joints.legs.iter().flatten().any(|leg| *leg == joint) {
                pose.turns[joint] = mix(pose.turns[joint], wave.turns[joint], much);
            }
        }
        // The forearm goes from side to side, and the hand is a little late.
        let upper = after(pose.turns[shoulder], pose.turns[arm]);
        let sway = |late: f64, degrees: f64| (much * degrees * swing(1.4, late, now)).to_radians();
        let ahead = turn(back(upper), BEHIND);
        let fore = after(around(ahead, sway(0.0, 18.0)), pose.turns[elbow]);
        pose.turns[elbow] = fore;
        let ahead = turn(back(after(upper, fore)), BEHIND);
        pose.turns[hand] = after(around(ahead, sway(0.9, 9.0)), pose.turns[hand]);
        moment
    }

    /// Words come in groups with a breath between them, and the hands go along, one more than the other.
    fn talking(&self, mut moment: Moment, now: f64, much: f64, busy: [bool; 2]) -> Moment {
        let group = smooth(0.9 + 1.4 * swing(0.42, 0.4, now));
        let talk = self.talk.get_or_init(|| roomy(self.body, self.shaped, Pose::talk(self.body)));
        let pose = &mut moment.pose;
        pose.mouth = much * group * (0.2 + 0.42 * swing(2.1, 0.0, now).abs() * (0.75 + 0.25 * swing(1.3, 1.0, now)));
        let shares = [0.45 + 0.4 * swing(0.21, 2.0, now), 0.8 + 0.2 * swing(0.17, 0.0, now)];
        for ((side, share), arm) in shares.into_iter().enumerate().zip(self.joints.arms).filter(|((side, _), _)| !busy[*side]) {
            for joint in arm {
                pose.turns[joint] = mix(pose.turns[joint], talk.turns[joint], much * share);
            }
            let [shoulder, arm, elbow, _] = arm;
            self.around_belly(pose, side, much * share);
            let beat = much * share * 11.0 * swing(0.84, 0.7 * side as f64, now);
            let across = turn(back(after(pose.turns[shoulder], pose.turns[arm])), LEFT);
            pose.turns[elbow] = after(around(across, beat.to_radians()), pose.turns[elbow]);
        }
        moment.nod = [2.0 * swing(0.84, 0.5, now) + 1.5 * swing(0.37, 0.0, now), 4.0 * swing(0.23, 0.0, now), 0.0].map(|part| much * part);
        moment
    }

    /// The head leans to one side, and nods now and then.
    fn listening(&self, mut moment: Moment, now: f64, much: f64) -> Moment {
        let nods = smooth(2.5 * swing(0.31, 0.8, now) - 0.6);
        moment.nod = [3.0 + 6.0 * nods * (0.5 + 0.5 * swing(1.5, 0.0, now)), 0.0, 5.0].map(|part| much * part);
        moment
    }

    /// How far a point is to the left of what is ahead, and how far down, for someone whose bones are there.
    fn aside(&self, gone: &[(Turn, Vec3)], point: Vec3) -> [f64; 2] {
        let mut from = gone[self.joints.head[1]].1;
        from.z = gone[self.joints.eyes[0]].1.z;
        let way = point - from;
        [turned(towards(self.ahead(gone)), towards(way)), (-way.z).atan2((way.x * way.x + way.y * way.y).sqrt())]
    }

    fn ahead(&self, gone: &[(Turn, Vec3)]) -> Vec3 {
        turn(gone[self.joints.hips].0, -BEHIND)
    }

    fn gone(&self, moment: Moment) -> Vec<(Turn, Vec3)> {
        self.body.gone(self.shaped, &self.posed(moment))
    }

    /// The side whose shoulder is nearest to a point.
    fn nearest(&self, gone: &[(Turn, Vec3)], point: Vec3) -> usize {
        let [left, right] = self.joints.arms.map(|arm| (gone[arm[1]].1 - point).len());
        usize::from(left + NEARER > right)
    }

    /// On the way up and down an elbow goes around the belly.
    #[inline(never)]
    fn around_belly(&self, pose: &mut Pose, side: usize, part: f64) {
        let arm = self.joints.arms[side][1];
        let half_way = 4.0 * part * (1.0 - part);
        let out = [-AROUND_BELLY, AROUND_BELLY][side] * half_way;
        pose.turns[arm] = after(around(BEHIND, out.to_radians()), pose.turns[arm]);
    }

    /// Takes the arms from one point to the next, and closes a hand around a thing. Without a point they are where
    /// the pose has them.
    #[inline(never)]
    fn reaching(&self, pose: &mut Pose, [from, to]: [Option<Goal>; 2], part: f64) {
        let closed = |goal: Option<Goal>| f64::from(u8::from(goal.is_some_and(|goal| goal.is_closed)));
        let grips = closed(to) - closed(from);
        // The fingers go first, and the arm waits for them.
        let wait = if grips == 0.0 { 0.0 } else { GRIP };
        let (way, closed) = (smooth((part - wait) / (1.0 - wait)), closed(from) + grips * smooth(part / GRIP));
        let own = pose.clone();
        // The same hand goes from point to point, and does not come down between them.
        let stays = from.map(|goal| goal.side) == to.map(|goal| goal.side);
        // A thing that is all the way there asks for the arm once.
        let from = from.filter(|goal| goal.half.is_none() || !stays || way < 1.0);
        for (goal, part) in [(from, if stays { 1.0 } else { 1.0 - way }), (to, way)] {
            let Some(goal) = goal else { continue };
            let there = self.there(own.clone(), goal, closed);
            let arm = self.joints.arms[goal.side];
            for joint in arm.into_iter().chain((1..=20).map(|finger| arm[3] + finger)) {
                pose.turns[joint] = mix(pose.turns[joint], there.turns[joint], part);
            }
            self.around_belly(pose, goal.side, if stays { 0.0 } else { part });
        }
    }

    /// The palm at a point, or at the side of a thing: the fingers point away from the shoulder and the thumb goes
    /// behind the thing. Each finger closes until it is on the thing.
    fn there(&self, mut pose: Pose, Goal { side, point, along, half, .. }: Goal, closed: f64) -> Pose {
        let Some(half) = half else {
            self.body.bring_arm(self.shaped, &mut pose, SIDES[side], point);
            return pose;
        };
        let [_, arm, elbow, hand] = self.joints.arms[side];
        let gone = self.body.gone(self.shaped, &pose);
        let hips = gone[self.joints.hips];
        let middle = if along { hips.1 + turn(yawed(towards(self.ahead(&gone))), point) } else { point };
        let way = middle - gone[arm].1;
        let ahead = Vec3::new(way.x, way.y, 0.0).normalized();
        let beside = beside(half);
        let goal = middle - UP.cross(ahead) * ([-1.0, 1.0][side] * beside.x) - ahead * beside.y;
        let [index, knuckle, pinky] = self.body.limb(SIDES[side], ["hand_index_1", "hand_middle_1", "hand_pinky_1"]).map(|joint| self.shaped.joints[joint]);
        let level = between((knuckle - self.shaped.joints[hand]).normalized(), ahead);
        let down = turn(level, pinky - index);
        let level = after(between((down - ahead * down.dot(ahead)).normalized(), -UP), level);
        let own = self.stand.turns[hand];
        for _ in 0..4 {
            let carried = self.body.gone(self.shaped, &pose)[elbow].0;
            pose.turns[hand] = within(MOST_WRIST, own, after(back(carried), level));
            self.body.bring_arm(self.shaped, &mut pose, SIDES[side], goal);
        }
        let fist = self.fist.get_or_init(|| Pose::fist(self.body));
        let gone = self.body.gone(self.shaped, &pose);
        // The four joints of the thumb come after the hand, and then those of each finger.
        pose.turns[hand + 2] = fist.turns[hand + 2];
        for first in (hand + 5..hand + 21).step_by(4) {
            let mut share = 0.0;
            'closing: while share < 1.0 {
                let more = share + CLOSING;
                let (mut carried, mut at) = (gone[hand].0, gone[first].1);
                for joint in first..first + 3 {
                    carried = after(carried, around_part(fist.turns[joint], more));
                    at += turn(carried, self.shaped.joints[joint + 1] - self.shaped.joints[joint]);
                    if Vec3::new(at.x - middle.x, at.y - middle.y, 0.0).len() < half + FINGER {
                        break 'closing;
                    }
                }
                share = more;
            }
            for joint in first..first + 3 {
                pose.turns[joint] = around_part(fist.turns[joint], share * closed);
            }
        }
        pose
    }

    /// Turns the head and the eyes from one point to the next. Without a point they are where the pose has them.
    fn looking(&self, pose: &mut Pose, [from, to]: [Option<Vec3>; 2], part: f64, holds: f64) {
        let gone = self.body.gone(self.shaped, pose);
        let ([neck, head], [left, right]) = (self.joints.head, self.joints.eyes);
        let ahead = towards(self.ahead(&gone));
        for (point, part) in [(from, if to.is_some() { 1.0 } else { 1.0 - part }), (to, part)] {
            let Some(point) = point else { continue };
            let [aside, down] = self.aside(&gone, point);
            // What is right behind them is on no side, and the head does not jump from one to the other.
            let most = ASIDE.min(2.0 * (PI - aside.abs()));
            let to = |share: f64, most_down: f64| after(yawed(ahead + share * aside.max(-most).min(most)), around(LEFT, (share * down).max(-most_down).min(most_down)));
            let (own, face) = (gone[head].0, to(OF_HEAD, MOST_NOD));
            let face = mix(face, within(THINKS[0], own, face), holds);
            let half = crate::bend::half(after(back(gone[self.joints.spine[2]].0), face));
            let eye = after(back(face), within(MOST_NOD, face, to(1.0, 2.0 * MOST_NOD)));
            for (joint, own) in [(neck, half), (head, half), (left, eye), (right, eye)] {
                pose.turns[joint] = mix(pose.turns[joint], own, part);
            }
        }
    }

    /// How far the hips are over what the legs can reach, when they stretch as far as in `stand`.
    fn too_high(&self, Moment { hips, tilt, legs, stretch, .. }: &Moment) -> f64 {
        let rest = |joint: usize| self.shaped.joints[joint];
        let over = |((&[leg, ..], ankle), foot): ((&[usize; 4], &Vec3), &Leg)| {
            let carried = rest(leg) - rest(self.joints.hips);
            let long = (*ankle - carried).len() * stretch;
            let from = *hips + turn(*tilt, carried) - foot.ankle;
            from.z - (long * long - from.x * from.x - from.y * from.y).max(0.0).sqrt()
        };
        self.joints.legs.iter().zip(&self.ankles).zip(legs).map(over).fold(0.0, f64::max)
    }

    /// Puts the hips in their place and the legs on their feet.
    fn posed(&self, Moment { mut pose, hips, tilt, legs, gaze: (points, part), reach: hands, holds, nod, .. }: Moment) -> Pose {
        let rest = |joint: usize| self.shaped.joints[joint];
        pose.shift = hips - rest(self.joints.hips);
        pose.turns[self.joints.hips] = tilt;
        for ([leg, knee, foot, toes], goal) in self.joints.legs.into_iter().zip(legs) {
            let from = hips + turn(tilt, rest(leg) - rest(self.joints.hips));
            let bones = [rest(knee) - rest(leg), rest(foot) - rest(knee)];
            let Ok(way) = reach(from.to_array(), bones.map(|bone| bone.len()), goal.ankle.to_array(), goal.ahead.to_array()) else { continue };
            let (middle, end) = (Vec3::from_array(way.middle), Vec3::from_array(way.end));
            let turned = |base: Turn, bone: Vec3, to: Vec3| after(base, between(bone.normalized(), turn(back(base), to.normalized())));
            let (thigh, shin) = (turned(goal.from[0], bones[0], middle - from), turned(goal.from[1], bones[1], end - middle));
            pose.turns[leg] = after(back(tilt), thigh);
            pose.turns[knee] = after(back(thigh), shin);
            pose.turns[foot] = after(back(shin), goal.foot);
            pose.turns[toes] = around(LEFT, -goal.toes);
        }
        for (goals, part) in hands {
            self.reaching(&mut pose, goals, part);
        }
        self.looking(&mut pose, points, part, holds);
        let [down, left, over] = nod.map(f64::to_radians);
        let way = crate::bend::half(after(yawed(left), after(around(BEHIND, over), around(LEFT, down))));
        for joint in self.joints.head.into_iter().filter(|_| nod != [0.0; 3]) {
            pose.turns[joint] = after(way, pose.turns[joint]);
        }
        pose
    }
}

/// A pose of a body, with room for its arms.
fn named(body: &Body, shaped: &Shaped, name: &str) -> Pose {
    roomy(body, shaped, Pose::named(body, name).unwrap_or_else(|_| Pose::rest(body)))
}

fn roomy(body: &Body, shaped: &Shaped, mut pose: Pose) -> Pose {
    body.make_room(shaped, &mut pose);
    pose
}

/// From one turn to another, but no further than `most`.
#[inline(never)]
fn within(most: f64, from: Turn, to: Turn) -> Turn {
    let [x, y, z, w] = after(back(from), to);
    mix(from, to, (most / (2.0 * Vec3::new(x, y, z).len().atan2(w.abs()))).min(1.0))
}

/// A part of a turn, the short way.
fn around_part(whole: Turn, part: f64) -> Turn {
    mix(REST, whole, part)
}
