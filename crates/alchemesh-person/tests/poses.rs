//! The named poses, by what a person sees in each one.

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Pose, Shape};

const PACK: &[u8] = include_bytes!("../../../assets/person/person.bin");

/// A person in a pose, on the floor.
struct Seen {
    body: Body,
    joints: Vec<Vec3>,
    verts: Vec<Vec3>,
    height: f64,
}

impl Seen {
    fn at(&self, joint: &str) -> Vec3 {
        self.joints[self.body.joints().iter().position(|there| there.name == joint).expect("a joint")]
    }

    /// The angle between the two bones that meet in a joint, 0 when they are in one line.
    fn bent(&self, from: &str, joint: &str, to: &str) -> f64 {
        let (first, second) = (self.at(joint) - self.at(from), self.at(to) - self.at(joint));
        first.normalized().dot(second.normalized()).clamp(-1.0, 1.0).acos().to_degrees()
    }

    /// How far a point is from the skin of the head.
    fn to_the_head(&self, p: Vec3) -> f64 {
        let head = self.body.joints().iter().position(|there| there.name == "head").expect("a head");
        let skin = self.verts.iter().zip(self.body.weights()).filter(|(_, bones)| usize::from(bones[0].0) == head);
        skin.map(|(q, _)| (*q - p).len()).fold(f64::MAX, f64::min)
    }
}

/// The same pose for a short, a usual and a tall person.
fn see(name: &str) -> [Seen; 3] {
    [Shape::SHORTEST, 1.7, Shape::TALLEST].map(|height| {
        let body = Body::read(PACK).expect("the pack of the repository");
        let shaped = body.shape(&Shape { height, ..Shape::default() }).expect("a body");
        let pose = Pose::named(&body, name).expect("a pose");
        let motions = body.motions(&shaped, &pose);
        let verts = body.bend(&shaped, &motions);
        let floor = Vec3::new(0.0, 0.0, verts.iter().map(|p| p.z).fold(f64::MAX, f64::min));
        let joints = shaped.joints.iter().zip(&motions).map(|(at, motion)| at.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift) - floor).collect();
        Seen { body, joints, verts: verts.into_iter().map(|p| p - floor).collect(), height }
    })
}

/// How far a point is from the line between two others.
fn off(p: Vec3, a: Vec3, b: Vec3) -> f64 {
    let along = ((p - a).dot(b - a) / (b - a).dot(b - a)).clamp(0.0, 1.0);
    (p - a - (b - a) * along).len()
}

#[test]
fn no_pose_bends_a_limb_further_than_an_adult_can() {
    for name in Pose::names() {
        for seen in see(name) {
            for side in ["left", "right"] {
                let of = |part: &str| format!("{side}_{part}");
                let elbow = seen.bent(&of("arm"), &of("elbow"), &of("hand"));
                let knee = seen.bent(&of("leg"), &of("knee"), &of("foot"));
                assert!(elbow < 150.0 && knee < 150.0, "{name}: {side} elbow {elbow:.0}, knee {knee:.0} degrees");
                // A knee only folds with the shin going back.
                let (thigh, shin) = (seen.at(&of("knee")) - seen.at(&of("leg")), seen.at(&of("foot")) - seen.at(&of("knee")));
                assert!(thigh.normalized().cross(shin.normalized()).x > -0.1, "{name}: the {side} knee folds to the front");
            }
        }
    }
}

#[test]
fn who_sits_has_level_thighs_both_feet_down_and_the_hands_on_them() {
    for seen in see("sit") {
        for side in ["left", "right"] {
            let [hip, knee, foot, hand] = ["leg", "knee", "foot", "hand_middle_1"].map(|part| seen.at(&format!("{side}_{part}")));
            assert!((hip.z - knee.z).abs() < 0.05 * seen.height, "{}", hip.z - knee.z);
            assert!((knee.y - foot.y).abs() < 0.05 * seen.height, "the shin is upright");
            assert!(foot.z < 0.08 * seen.height);
            let away = off(hand, hip, knee);
            assert!(away < 0.07 * seen.height, "at {} m the {side} hand is {away:.3} m from the thigh", seen.height);
        }
    }
}

/// The reference of the language says this number, so that a script can put a bench under a person.
#[test]
fn who_sits_has_the_seat_at_0_23_of_the_height() {
    for seen in see("sit") {
        let hips = seen.at("hips");
        let seat = seen.verts.iter().filter(|p| (**p - hips).x.abs() < 0.12 * seen.height && (p.y - hips.y).abs() < 0.08 * seen.height).map(|p| p.z).fold(f64::MAX, f64::min);
        assert!((seat / seen.height - 0.23).abs() < 0.01, "the seat is at {:.3} of the height", seat / seen.height);
    }
}

#[test]
fn who_crouches_or_kneels_is_low_and_on_the_floor() {
    for seen in see("crouch") {
        assert!(seen.at("hips").z < 0.35 * seen.height);
        assert!(seen.at("left_foot").z < 0.08 * seen.height && seen.at("right_foot").z < 0.08 * seen.height);
    }
    for seen in see("kneel") {
        assert!(seen.at("right_knee").z < 0.06 * seen.height, "at {} m the knee is {:.3} m from the floor", seen.height, seen.at("right_knee").z);
        assert!(seen.at("left_foot").z < 0.08 * seen.height, "and the other foot too: {}", seen.at("left_foot").z);
    }
}

#[test]
fn a_hand_goes_where_the_name_says() {
    for seen in see("wave") {
        assert!(seen.at("right_hand").z > seen.at("head").z && seen.at("left_hand").z < seen.at("hips").z);
    }
    for seen in see("cheer") {
        assert!(["left_hand", "right_hand"].iter().all(|hand| seen.at(hand).z > seen.at("head").z + 0.1 * seen.height));
    }
    for seen in see("point") {
        let (shoulder, tip) = (seen.at("right_arm"), seen.at("right_hand_index_4"));
        assert!(shoulder.y - tip.y > 0.35 * seen.height && (shoulder.z - tip.z).abs() < 0.05 * seen.height);
    }
    for seen in see("think") {
        let away = seen.to_the_head(seen.at("right_hand_index_4"));
        assert!(away < 0.03, "at {} m the finger is {away:.3} m from the chin", seen.height);
    }
}

#[test]
fn who_walks_or_runs_swings_the_arm_against_the_leg() {
    for name in ["walk", "run"] {
        for seen in see(name) {
            let ahead = |part: &str| seen.at(&format!("right_{part}")).y - seen.at(&format!("left_{part}")).y;
            assert!(ahead("knee") > 0.0 && ahead("hand") < 0.0, "{name}");
        }
    }
}

#[test]
fn an_unknown_pose_names_every_one_there_is() {
    let body = Body::read(PACK).expect("the pack");
    let why = Pose::named(&body, "sitt").expect_err("a typing mistake");

    assert!(why.contains("'sitt'"));
    for name in Pose::names() {
        assert!(why.contains(name), "'{name}' is not in: {why}");
    }
}

#[test]
fn a_foot_that_carries_someone_is_on_the_floor() {
    let carry = |name: &str| match name {
        // The back foot runs off the floor or lies on its instep.
        "kneel" => [true, false],
        "run" => [false, true],
        _ => [true; 2],
    };
    for name in Pose::names() {
        for seen in see(name) {
            for (side, carries) in ["left", "right"].into_iter().zip(carry(name)) {
                let bones = ["foot", "toe_base"].map(|part| seen.body.joints().iter().position(|there| there.name == format!("{side}_{part}")).expect("a joint"));
                let own = seen.verts.iter().zip(seen.body.weights()).filter(|(_, follows)| bones.contains(&usize::from(follows[0].0)));
                let low = own.map(|(p, _)| p.z).fold(f64::MAX, f64::min);
                assert!(!carries || low < 0.015, "{name}, {} m: the {side} foot is {low:.3} over the floor", seen.height);
            }
        }
    }
}
