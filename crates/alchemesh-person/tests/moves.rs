//! A person who walks, stops and waves, by what one would see in a film of it.

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Move, Shape};

const PACK: &[u8] = include_bytes!("../../../assets/person/person.bin");

struct Film {
    body: Body,
    /// Joints and vertices at each moment
    joints: Vec<Vec<Vec3>>,
    verts: Vec<Vec<Vec3>>,
}

impl Film {
    fn place(&self, joint: &str) -> usize {
        self.body.joints().iter().position(|there| there.name == joint).expect("a joint")
    }

    fn path(&self, joint: &str) -> impl Iterator<Item = Vec3> + '_ {
        let place = self.place(joint);
        self.joints.iter().map(move |joints| joints[place])
    }
}

fn film(height: f64, moves: &[Move]) -> Film {
    let body = Body::read(PACK).expect("the pack of the repository");
    let shaped = body.shape(&Shape { height, ..Shape::default() }).expect("a body");
    let (mut joints, mut verts) = (Vec::new(), Vec::new());
    for pose in body.play(&shaped, moves) {
        let motions = body.motions(&shaped, &pose);
        joints.push(shaped.joints.iter().zip(&motions).map(|(at, motion)| at.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift)).collect());
        verts.push(body.bend(&shaped, &motions));
    }
    Film { body, joints, verts }
}

/// To the door, stop and wave, then back and to the side.
fn visit() -> [Move; 6] {
    [Move::Walk([2.0, -2.2]), Move::Stop(0.4), Move::Turn(-1.2), Move::Wave(2.0), Move::Walk([0.4, 0.3]), Move::Walk([1.0, 0.2])]
}

fn heights() -> [f64; 3] {
    [Shape::SHORTEST, 1.7, Shape::TALLEST]
}

#[test]
fn a_foot_on_the_floor_does_not_slide() {
    for height in heights() {
        let film = film(height, &visit());
        for (now, verts) in film.verts.windows(3).enumerate() {
            let low = verts[1].iter().map(|p| p.z).fold(f64::MAX, f64::min);
            assert!((-0.006..0.006).contains(&low), "{height} m, moment {now}: the lowest point is at {low:.4}");
            // What touches the floor at three moments in a row carries the person.
            let carries = (0..verts[0].len()).filter(|at| verts.iter().all(|verts| verts[*at].z < 0.003));
            let slid = carries.map(|at| verts[1][at] - verts[0][at]).map(|way| way.x.hypot(way.y)).fold(0.0, f64::max);
            assert!(slid < 0.003, "{height} m, moment {now}: a foot slid {slid:.4}");
        }
    }
}

#[test]
fn a_person_gets_where_they_go_and_looks_there() {
    let film = film(1.7, &[Move::Walk([2.0, -2.2])]);
    let end = |joint: &str| film.path(joint).last().expect("an end");
    let feet = (end("left_foot") + end("right_foot")) * 0.5;
    assert!((feet - Vec3::new(2.0, -2.2, feet.z)).len() < 0.08, "{feet:?}");
    let ahead = (end("left_eye") + end("right_eye")) * 0.5 - end("head");
    let way = Vec3::new(2.0, -2.2, 0.0).normalized();
    assert!(Vec3::new(ahead.x, ahead.y, 0.0).normalized().dot(way) > 0.99);
    // People walk at 1.2 to 1.4 m/s, and this has the turn, the start and the stop in it.
    let speed = way.dot(feet) / ((film.joints.len() - 1) as f64 / Body::MOMENTS);
    assert!((0.7..1.4).contains(&speed), "{speed}");
}

#[test]
fn a_person_turns_on_the_spot_to_the_side_that_was_asked() {
    for degrees in [90.0_f64, -150.0, 20.0] {
        let film = film(1.7, &[Move::Turn(degrees.to_radians())]);
        let end = |joint: &str| film.path(joint).last().expect("an end");
        let feet = (end("left_foot") + end("right_foot")) * 0.5;
        assert!(feet.x.hypot(feet.y) < 0.08, "{degrees}: {feet:?}");
        let ahead = (end("left_eye") + end("right_eye")) * 0.5 - end("head");
        // They look along -y first, and their left is +x.
        let (sin, cos) = degrees.to_radians().sin_cos();
        assert!(Vec3::new(ahead.x, ahead.y, 0.0).normalized().dot(Vec3::new(sin, -cos, 0.0)) > 0.999, "{degrees}: {ahead:?}");
    }
}

#[test]
fn moves_join_without_a_jump() {
    for height in heights() {
        let film = film(height, &visit());
        for joint in film.body.joints() {
            // A leg that walks pulls its knee and its foot with up to 60 m/s2. The rest of a body is calm.
            let most = if ["knee", "foot", "toe_base"].iter().any(|part| joint.name.ends_with(part)) { 75.0 } else { 60.0 } * height.max(1.7) / 1.7;
            let path: Vec<_> = film.path(&joint.name).collect();
            for (now, at) in path.windows(3).enumerate() {
                let pull = (at[2] - at[1] * 2.0 + at[0]).len() * Body::MOMENTS * Body::MOMENTS;
                assert!(pull < most, "{height} m, moment {now}: {} gets {pull:.0} m/s2", joint.name);
            }
        }
    }
}

#[test]
fn a_knee_bends_only_backwards_and_the_ankle_reaches_its_print() {
    for height in heights() {
        let film = film(height, &visit());
        for side in ["left", "right"] {
            let [leg, knee, foot] = ["leg", "knee", "foot"].map(|part| film.path(&format!("{side}_{part}")).collect::<Vec<_>>());
            for now in 0..leg.len() {
                let (thigh, shin) = ((knee[now] - leg[now]).normalized(), (foot[now] - knee[now]).normalized());
                let bent = thigh.dot(shin).clamp(-1.0, 1.0).acos().to_degrees();
                assert!((0.0..100.0).contains(&bent), "{height} m, moment {now}: {bent:.0}");
            }
        }
    }
}

#[test]
fn a_wave_has_the_hand_over_the_shoulder_and_ends_with_it_down() {
    let film = film(1.7, &[Move::Wave(2.4)]);
    let hand: Vec<_> = film.path("right_hand").collect();
    let head = film.path("head").next().expect("a head").z;
    let high = hand.iter().filter(|hand| hand.z > head).count() as f64 / Body::MOMENTS;
    assert!(high > 1.0, "{high} s");
    let across: Vec<f64> = hand.iter().filter(|hand| hand.z > head).map(|hand| hand.x).collect();
    let turns = across.windows(3).filter(|x| (x[1] - x[0]) * (x[2] - x[1]) < 0.0).count();
    assert!(turns >= 3, "it goes from side to side {turns} times");
    assert!((hand[0] - hand[hand.len() - 1]).len() < 0.001);
}

/// How far a knee is from straight, in degrees.
fn bent(joints: &[Vec3], leg: [usize; 3]) -> f64 {
    let [hip, knee, ankle] = leg.map(|joint| joints[joint]);
    (knee - hip).normalized().dot((ankle - knee).normalized()).clamp(-1.0, 1.0).acos().to_degrees()
}

/// Against a person who was filmed: 10 degrees when the heel lands, 16 after it and 10 in the middle.
#[test]
fn a_person_walks_upright_and_the_arms_swing_to_both_sides() {
    for height in heights() {
        let film = film(height, &[Move::Walk([0.0, -6.0])]);
        let legs = ["left", "right"].map(|side| ["leg", "knee", "foot"].map(|joint| film.place(&format!("{side}_{joint}"))));
        let ahead = |now: usize| film.joints[now][legs[1][2]].y - film.joints[now][legs[0][2]].y;
        let count = film.joints.len();
        // From the third step to the one before the last two.
        let steady = count / 4..count * 3 / 4;
        for now in steady.clone() {
            let front = usize::from(ahead(now) < 0.0);
            let is_landing = ahead(now).abs() > ahead(now - 1).abs() && ahead(now).abs() >= ahead(now + 1).abs();
            if is_landing {
                let knee = bent(&film.joints[now], legs[front]);
                assert!(knee < 14.0, "{height} m, moment {now}: a heel lands with the knee at {knee:.0}");
            }
            if ahead(now) * ahead(now - 1) < 0.0 {
                let knee = bent(&film.joints[now], legs[1 - front]);
                assert!(knee < 16.0, "{height} m, moment {now}: the leg that carries has its knee at {knee:.0}");
            }
        }
        for side in ["left", "right"] {
            let [shoulder, hand] = ["arm", "hand"].map(|joint| film.place(&format!("{side}_{joint}")));
            let angles = steady.clone().map(|now| film.joints[now][hand] - film.joints[now][shoulder]).map(|arm| (-arm.y).atan2(-arm.z).to_degrees());
            let (back, front) = angles.fold((f64::MAX, f64::MIN), |(back, front), angle| (back.min(angle), front.max(angle)));
            assert!(back < -18.0 && front > 18.0, "{height} m: the {side} arm goes from {back:.0} to {front:.0}");
        }

        // They end on straight legs, as soon as the last foot is there.
        let still = |now: usize| legs.iter().all(|leg| (film.joints[now][leg[2]] - film.joints[count - 1][leg[2]]).len() < 0.004);
        let stopped = (0..count).find(|now| (*now..count).all(still)).expect("the last moment stands");
        for leg in legs {
            let [now, end] = [stopped, count - 1].map(|now| bent(&film.joints[now], leg));
            assert!(now < end + 5.0, "{height} m: they stop with a knee at {now:.0}, and stand with it at {end:.0}");
        }
    }
}
