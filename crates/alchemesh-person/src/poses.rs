//! The poses that have a name.
//!
//! A pose says where each limb points, in the axes of the person: x to their left, y behind them and z up.
//! So it reads as one would say it, and it is the same for every height.

use alchemesh_geometry::math::Vec3;

use crate::bend::{after, around, back, between, Turn};
use crate::shape::known;
use crate::{Body, Pose, Side};

/// Where one arm and its hand go. Directions are in hundredths and turns in degrees, all whole: numbers of eight
/// bytes would make the module of a page 1,700 bytes larger.
#[derive(Clone, Copy)]
struct Arm {
    upper: [i16; 3],
    fore: [i16; 3],
    /// Degrees that the palm turns to the floor
    palm: i16,
}

/// Where one leg goes. The foot is flat, or `toes` degrees further down.
#[derive(Clone, Copy)]
struct Leg {
    thigh: [i16; 3],
    shin: [i16; 3],
    toes: i16,
}

/// Lengths and turns in degrees. `x` is away from the middle of the body for both sides.
#[derive(Clone, Copy)]
struct Named {
    name: &'static str,
    /// Forwards, for the whole body and for the back alone
    lean: [i16; 2],
    /// Down, and to the left
    head: [i16; 2],
    arms: [Arm; 2],
    legs: [Leg; 2],
    /// How far the back of each hand bends up
    wrists: i16,
    /// How far the index finger closes, and the three beside it, from 0 to 100
    fists: [[i16; 2]; 2],
}

const DOWN: Arm = Arm { upper: [16, 3, -100], fore: [10, -16, -100], palm: 0 };
const STRAIGHT: Leg = Leg { thigh: [5, -2, -100], shin: [3, 3, -100], toes: 0 };
/// Both hands around a thing
const FIST: &str = "fist";
const STAND: Named = Named { name: "stand", lean: [0, 0], head: [0, 0], arms: [DOWN; 2], legs: [STRAIGHT; 2], wrists: 0, fists: [RELAXED; 2] };
const RELAXED: [i16; 2] = [15, 25];

/// How far each of the three joints of a finger turns in a fist.
const CLOSED: f64 = 85.0 * std::f64::consts::PI / 180.0;

/// The hands before the belly with the palms half up. Nobody stays in it: whoever talks comes to it and goes back.
const TALK: Named = Named { name: "talk", arms: [Arm { upper: [24, -22, -100], fore: [-18, -100, 14], palm: -35 }; 2], ..STAND };

const WAVE: Named = Named { name: "wave", head: [0, 8], arms: [DOWN, Arm { upper: [100, -25, 5], fore: [28, -25, 100], palm: 0 }], fists: [RELAXED, [0; 2]], ..STAND };

const POSES: [Named; 10] = [
    STAND,
    Named {
        name: "sit",
        arms: [Arm { upper: [10, -25, -100], fore: [-2, -90, -63], palm: 75 }; 2],
        legs: [Leg { thigh: [16, -100, -14], shin: [2, 0, -100], toes: 0 }; 2],
        wrists: 13,
        fists: [[6, 8]; 2],
        ..STAND
    },
    Named {
        name: "crouch",
        lean: [22, 18],
        head: [-25, 0],
        arms: [Arm { upper: [22, -80, -75], fore: [-35, -100, 5], palm: 0 }; 2],
        legs: [Leg { thigh: [35, -100, 12], shin: [0, 62, -100], toes: 0 }; 2],
        ..STAND
    },
    Named {
        name: "kneel",
        legs: [Leg { thigh: [12, -100, 2], shin: [0, 3, -100], toes: 0 }, Leg { thigh: [8, 2, -100], shin: [0, 100, 0], toes: 150 }],
        arms: [Arm { upper: [14, -45, -100], fore: [-12, -100, -42], palm: 70 }, DOWN],
        ..STAND
    },
    WAVE,
    Named { name: "point", arms: [DOWN, Arm { upper: [18, -100, -5], fore: [5, -100, 6], palm: 60 }], fists: [RELAXED, [0, 95]], ..STAND },
    Named {
        name: "think",
        head: [10, -6],
        arms: [Arm { upper: [5, -30, -100], fore: [-100, -50, 12], palm: 0 }, Arm { upper: [-12, -42, -100], fore: [-42, -30, 100], palm: 0 }],
        fists: [RELAXED, [20, 80]],
        ..STAND
    },
    Named { name: "cheer", lean: [-3, -6], head: [-14, 0], arms: [Arm { upper: [62, -12, 100], fore: [22, -10, 100], palm: 0 }; 2], fists: [[100; 2]; 2], ..STAND },
    Named {
        name: "walk",
        lean: [3, 0],
        arms: [Arm { upper: [14, 42, -100], fore: [6, 5, -100], palm: 0 }, Arm { upper: [10, -35, -100], fore: [-5, -75, -100], palm: 0 }],
        legs: [Leg { thigh: [3, -40, -100], shin: [0, -14, -100], toes: -12 }, Leg { thigh: [3, 12, -100], shin: [0, 92, -100], toes: 26 }],
        ..STAND
    },
    Named {
        name: "run",
        lean: [12, 4],
        head: [-10, 0],
        arms: [Arm { upper: [18, 85, -80], fore: [0, -90, -75], palm: 0 }, Arm { upper: [12, -60, -100], fore: [-25, -80, 80], palm: 0 }],
        legs: [Leg { thigh: [2, -100, -55], shin: [0, 28, -100], toes: 8 }, Leg { thigh: [2, 35, -100], shin: [0, 100, -42], toes: 45 }],
        fists: [[80; 2]; 2],
        ..STAND
    },
];

impl Pose {
    /// The names of the poses, the plain one first.
    pub fn names() -> impl Iterator<Item = &'static str> {
        POSES.iter().map(|pose| pose.name)
    }

    /// The pose with this name.
    ///
    /// # Errors
    /// Says every name that there is when this one is not.
    pub fn named(body: &Body, name: &str) -> Result<Self, String> {
        Ok(Self::made(body, &POSES[known("pose", name, Self::names())?]))
    }

    /// Where the arms of someone go who talks.
    pub(crate) fn talk(body: &Body) -> Self {
        Self::made(body, &TALK)
    }

    /// Both hands around a thing.
    pub(crate) fn fist(body: &Body) -> Self {
        Self::made(body, &Named { name: FIST, fists: [[90; 2]; 2], ..STAND })
    }

    /// Someone who waves with this hand.
    pub(crate) fn wave(body: &Body, side: usize) -> Self {
        let mut wave = WAVE;
        if side == 0 {
            wave.head[1] = -wave.head[1];
            wave.arms.swap(0, 1);
            wave.fists.swap(0, 1);
        }
        Self::made(body, &wave)
    }

    fn made(body: &Body, named: &Named) -> Self {
        let mut pose = Self::rest(body);
        let left = Vec3::new(1.0, 0.0, 0.0);
        let bow = |degrees: f64| around(left, degrees.to_radians());
        let ([lean, back_lean], head) = (named.lean.map(f64::from), named.head.map(f64::from));
        pose.turns[body.joint("hips")] = bow(lean);
        for spine in ["spine_1", "spine_2", "spine_3"] {
            pose.turns[body.joint(spine)] = bow(back_lean / 3.0);
        }
        let look = after(around(Vec3::new(0.0, 0.0, 1.0), head[1].to_radians()), bow(head[0]));
        for part in ["neck", "head"] {
            pose.turns[body.joint(part)] = crate::bend::half(look);
        }
        // The chest and the hips turned already, and a limb points where it is said for the person.
        let chest = bow(lean + back_lean);
        for (at, side) in [Side::Left, Side::Right].into_iter().enumerate() {
            let out = |to: [i16; 3]| {
                let [x, y, z] = to.map(|part| f64::from(part) / 100.0);
                Vec3::new(if side == Side::Left { x } else { -x }, y, z).normalized()
            };
            let name = |part: &str| [side.name(), "_", part].concat();
            let bone = |from: &str, to: &str| (body.joints[body.joint(&name(to))].at - body.joints[body.joint(&name(from))].at).normalized();

            let (arm, leg) = (named.arms[at], named.legs[at]);
            let upper = between(bone("arm", "elbow"), out(arm.upper));
            pose.arm(body, side, after(back(chest), upper));
            let fore = bend_towards(upper, bone("elbow", "hand"), out(arm.fore));
            pose.turns[body.joint(&name("elbow"))] = fore;

            let thigh = between(bone("leg", "knee"), out(leg.thigh));
            pose.turns[body.joint(&name("leg"))] = after(back(bow(lean)), thigh);
            let shin = bend_towards(thigh, bone("knee", "foot"), out(leg.shin));
            pose.turns[body.joint(&name("knee"))] = shin;
            pose.turns[body.joint(&name("foot"))] = after(back(after(thigh, shin)), bow(f64::from(leg.toes)));

            // The palm turns around the forearm, and a finger closes around the line across the knuckles.
            let inwards = if side == Side::Left { 1.0 } else { -1.0 };
            let forearm = bone("elbow", "hand");
            let mut hand = around(forearm, inwards * f64::from(arm.palm).to_radians());
            if named.wrists != 0 {
                let carried = after(upper, fore);
                hand = after(back(carried), after(bow(-f64::from(named.wrists)), after(carried, hand)));
            }
            pose.turns[body.joint(&name("hand"))] = hand;
            let across = bone("hand_index_1", "hand_pinky_1");
            let [index, others] = named.fists[at].map(|part| f64::from(part) / 100.0);
            for (finger, closed) in [("index", index), ("middle", others), ("ring", others), ("pinky", others)] {
                for bone in ["_1", "_2", "_3"] {
                    pose.turns[body.joint(&name(&["hand_", finger, bone].concat()))] = around(across, inwards * closed * CLOSED);
                }
            }
            // The thumb lies over the other fingers when they close.
            let (thumb, palm) = (bone("hand_thumb_2", "hand_thumb_4"), bone("hand_thumb_2", "hand_ring_2"));
            pose.turns[body.joint(&name("hand_thumb_2"))] = if named.name == FIST {
                // Around a thing it is on the other side.
                between(thumb, (across.cross(forearm) * inwards - forearm * 0.4).normalized())
            } else {
                around(thumb.cross(palm).normalized(), others * thumb.cross(palm).len().atan2(thumb.dot(palm)))
            };
        }
        pose
    }
}

/// The turn of a joint that makes its bone point to a goal, when what carries it turned already.
fn bend_towards(carried: Turn, bone: Vec3, goal: Vec3) -> Turn {
    between(bone, crate::bend::turn(back(carried), goal))
}
