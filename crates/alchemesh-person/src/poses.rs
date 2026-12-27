//! The poses that have a name.
//!
//! A pose says where each limb points, in the axes of the person: x to their left, y behind them and z up.
//! So it reads as one would say it, and it is the same for every height.

use alchemesh_geometry::math::Vec3;

use crate::bend::{after, around, back, between, Turn};
use crate::{Body, Pose, Side};

/// Where one arm and its hand go.
#[derive(Clone, Copy)]
struct Arm {
    upper: [f64; 3],
    fore: [f64; 3],
    /// Degrees that the palm turns to the floor
    palm: f64,
}

/// Where one leg goes. The foot is flat, or `toes` degrees further down.
#[derive(Clone, Copy)]
struct Leg {
    thigh: [f64; 3],
    shin: [f64; 3],
    toes: f64,
}

/// Lengths and turns in degrees. `x` is away from the middle of the body for both sides.
#[derive(Clone, Copy)]
struct Named {
    name: &'static str,
    /// Forwards, for the whole body and for the back alone
    lean: [f64; 2],
    /// Down, and to the left
    head: [f64; 2],
    arms: [Arm; 2],
    legs: [Leg; 2],
    /// How far the index finger closes, and the three beside it, from 0 to 1
    fists: [[f64; 2]; 2],
}

const DOWN: Arm = Arm { upper: [0.16, 0.03, -1.0], fore: [0.10, -0.16, -1.0], palm: 0.0 };
const STRAIGHT: Leg = Leg { thigh: [0.05, -0.02, -1.0], shin: [0.03, 0.03, -1.0], toes: 0.0 };
const STAND: Named = Named { name: "stand", lean: [0.0, 0.0], head: [0.0, 0.0], arms: [DOWN; 2], legs: [STRAIGHT; 2], fists: [RELAXED; 2] };
const RELAXED: [f64; 2] = [0.15, 0.25];

/// How far each of the three joints of a finger turns in a fist.
const CLOSED: f64 = 85.0 * std::f64::consts::PI / 180.0;

const POSES: [Named; 10] = [
    STAND,
    Named {
        name: "sit",
        arms: [Arm { upper: [0.10, -0.30, -1.0], fore: [-0.02, -0.90, -0.58], palm: 65.0 }; 2],
        legs: [Leg { thigh: [0.16, -1.0, -0.14], shin: [0.02, 0.0, -1.0], toes: 0.0 }; 2],
        ..STAND
    },
    Named {
        name: "crouch",
        lean: [22.0, 18.0],
        head: [-25.0, 0.0],
        arms: [Arm { upper: [0.22, -0.8, -0.75], fore: [-0.35, -1.0, 0.05], palm: 0.0 }; 2],
        legs: [Leg { thigh: [0.35, -1.0, 0.12], shin: [0.0, 0.62, -1.0], toes: 0.0 }; 2],
        ..STAND
    },
    Named {
        name: "kneel",
        legs: [Leg { thigh: [0.12, -1.0, 0.02], shin: [0.0, 0.03, -1.0], toes: 0.0 }, Leg { thigh: [0.08, 0.02, -1.0], shin: [0.0, 1.0, 0.0], toes: 150.0 }],
        arms: [Arm { upper: [0.14, -0.45, -1.0], fore: [-0.12, -1.0, -0.42], palm: 70.0 }, DOWN],
        ..STAND
    },
    Named { name: "wave", head: [0.0, 8.0], arms: [DOWN, Arm { upper: [1.0, -0.25, 0.05], fore: [0.28, -0.25, 1.0], palm: 0.0 }], fists: [RELAXED, [0.0; 2]], ..STAND },
    Named { name: "point", arms: [DOWN, Arm { upper: [0.18, -1.0, -0.05], fore: [0.05, -1.0, 0.06], palm: 60.0 }], fists: [RELAXED, [0.0, 0.95]], ..STAND },
    Named {
        name: "think",
        head: [10.0, -6.0],
        arms: [Arm { upper: [0.05, -0.3, -1.0], fore: [-1.0, -0.5, 0.12], palm: 0.0 }, Arm { upper: [-0.12, -0.42, -1.0], fore: [-0.42, -0.30, 1.0], palm: 0.0 }],
        fists: [RELAXED, [0.2, 0.8]],
        ..STAND
    },
    Named { name: "cheer", lean: [-3.0, -6.0], head: [-14.0, 0.0], arms: [Arm { upper: [0.62, -0.12, 1.0], fore: [0.22, -0.1, 1.0], palm: 0.0 }; 2], fists: [[1.0; 2]; 2], ..STAND },
    Named {
        name: "walk",
        lean: [3.0, 0.0],
        arms: [Arm { upper: [0.14, 0.42, -1.0], fore: [0.06, 0.05, -1.0], palm: 0.0 }, Arm { upper: [0.1, -0.35, -1.0], fore: [-0.05, -0.75, -1.0], palm: 0.0 }],
        legs: [Leg { thigh: [0.03, -0.40, -1.0], shin: [0.0, -0.14, -1.0], toes: -12.0 }, Leg { thigh: [0.03, 0.12, -1.0], shin: [0.0, 0.92, -1.0], toes: 26.0 }],
        ..STAND
    },
    Named {
        name: "run",
        lean: [12.0, 4.0],
        head: [-10.0, 0.0],
        arms: [Arm { upper: [0.18, 0.85, -0.8], fore: [0.0, -0.9, -0.75], palm: 0.0 }, Arm { upper: [0.12, -0.6, -1.0], fore: [-0.25, -0.8, 0.8], palm: 0.0 }],
        legs: [Leg { thigh: [0.02, -1.0, -0.55], shin: [0.0, 0.28, -1.0], toes: 8.0 }, Leg { thigh: [0.02, 0.35, -1.0], shin: [0.0, 1.0, -0.42], toes: 45.0 }],
        fists: [[0.8; 2]; 2],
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
        let Some(named) = POSES.iter().find(|pose| pose.name == name) else {
            let known: Vec<_> = Self::names().collect();
            return Err(format!("a person has no pose '{name}'. There are {}", known.join(", ")));
        };
        let mut pose = Self::rest(body);
        let left = Vec3::new(1.0, 0.0, 0.0);
        let bow = |degrees: f64| around(left, degrees.to_radians());
        pose.turns[body.joint("hips")] = bow(named.lean[0]);
        for spine in ["spine_1", "spine_2", "spine_3"] {
            pose.turns[body.joint(spine)] = bow(named.lean[1] / 3.0);
        }
        let look = after(around(Vec3::new(0.0, 0.0, 1.0), named.head[1].to_radians()), bow(named.head[0]));
        for part in ["neck", "head"] {
            pose.turns[body.joint(part)] = crate::bend::half(look);
        }
        // The chest and the hips turned already, and a limb points where it is said for the person.
        let chest = bow(named.lean[0] + named.lean[1]);
        for (at, side) in [Side::Left, Side::Right].into_iter().enumerate() {
            let out = |[x, y, z]: [f64; 3]| Vec3::new(if side == Side::Left { x } else { -x }, y, z).normalized();
            let name = |part: &str| format!("{}_{part}", side.name());
            let bone = |from: &str, to: &str| (body.joints[body.joint(&name(to))].at - body.joints[body.joint(&name(from))].at).normalized();

            let (arm, leg) = (named.arms[at], named.legs[at]);
            let upper = between(bone("arm", "elbow"), out(arm.upper));
            pose.arm(body, side, after(back(chest), upper));
            let fore = bend_towards(upper, bone("elbow", "hand"), out(arm.fore));
            pose.turns[body.joint(&name("elbow"))] = fore;

            let thigh = between(bone("leg", "knee"), out(leg.thigh));
            pose.turns[body.joint(&name("leg"))] = after(back(bow(named.lean[0])), thigh);
            let shin = bend_towards(thigh, bone("knee", "foot"), out(leg.shin));
            pose.turns[body.joint(&name("knee"))] = shin;
            pose.turns[body.joint(&name("foot"))] = after(back(after(thigh, shin)), bow(leg.toes));

            // The palm turns around the forearm, and a finger closes around the line across the knuckles.
            let inwards = if side == Side::Left { 1.0 } else { -1.0 };
            let forearm = bone("elbow", "hand");
            pose.turns[body.joint(&name("hand"))] = around(forearm, inwards * arm.palm.to_radians());
            let across = bone("hand_index_1", "hand_pinky_1");
            let [index, others] = named.fists[at];
            for (finger, closed) in [("index", index), ("middle", others), ("ring", others), ("pinky", others)] {
                for bone in 1..=3 {
                    pose.turns[body.joint(&name(&format!("hand_{finger}_{bone}")))] = around(across, inwards * closed * CLOSED);
                }
            }
            // The thumb lies over the other fingers when they close.
            let (thumb, palm) = (bone("hand_thumb_2", "hand_thumb_4"), bone("hand_thumb_2", "hand_ring_2"));
            pose.turns[body.joint(&name("hand_thumb_2"))] = around(thumb.cross(palm).normalized(), others * thumb.cross(palm).len().atan2(thumb.dot(palm)));
        }
        Ok(pose)
    }
}

/// The turn of a joint that makes its bone point to a goal, when what carries it turned already.
fn bend_towards(carried: Turn, bone: Vec3, goal: Vec3) -> Turn {
    between(bone, crate::bend::turn(back(carried), goal))
}
