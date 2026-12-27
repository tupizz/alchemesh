//! A person whose hand, foot, hips or head go to a point, by where the body is after it.

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Part, Pose, Shape, Shaped};

const PACK: &[u8] = include_bytes!("../../../assets/person/person.bin");
const HANDS: [(Part, &str, f64); 2] = [(Part::LeftHand, "left", 1.0), (Part::RightHand, "right", -1.0)];

struct Person {
    body: Body,
    shaped: Shaped,
    /// Each named pose on the floor
    poses: Vec<Pose>,
}

/// A pose with its points, on the floor of the named pose.
struct Seen {
    joints: Vec<(String, Vec3)>,
    /// What could not have its point, and how far it is from it
    missed: Vec<(Part, f64)>,
    points: Vec<(Part, Vec3)>,
    pose: Pose,
}

impl Person {
    fn new(height: f64) -> Self {
        let body = Body::read(PACK).expect("the pack of the repository");
        let shaped = body.shape(&Shape { height, ..Shape::default() }).expect("a body");
        let poses = Pose::names().map(|name| {
            let mut pose = Pose::named(&body, name).expect("a pose");
            body.put_down(&shaped, &mut pose);
            pose
        });
        Self { poses: poses.collect(), body, shaped }
    }

    fn see(&self, name: &str, goals: &[(Part, Vec3)]) -> Seen {
        let mut pose = self.poses[Pose::names().position(|there| there == name).expect("a pose")].clone();
        let missed = self.body.bring(&self.shaped, &mut pose, goals);
        let motions = self.body.motions(&self.shaped, &pose);
        let places = self.shaped.joints.iter().zip(&motions).map(|(at, motion)| at.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift));
        let joints = self.body.joints().iter().map(|joint| joint.name.clone()).zip(places).collect();
        Seen { joints, missed, points: Part::ALL.map(|part| (part, self.body.point(&self.shaped, &pose, part))).to_vec(), pose }
    }

    fn skin(&self, seen: &Seen) -> Vec<Vec3> {
        self.body.bend(&self.shaped, &self.body.motions(&self.shaped, &seen.pose))
    }
}

impl Seen {
    fn at(&self, joint: &str) -> Vec3 {
        self.joints.iter().find(|(name, _)| name == joint).expect("a joint").1
    }

    fn point(&self, part: Part) -> Vec3 {
        self.points.iter().find(|(there, _)| *there == part).expect("a part").1
    }

    fn bent(&self, side: &str, [from, joint, to]: [&str; 3]) -> f64 {
        let [from, joint, to] = [from, joint, to].map(|part| self.at(&format!("{side}_{part}")));
        (joint - from).normalized().dot((to - joint).normalized()).clamp(-1.0, 1.0).acos().to_degrees()
    }
}

fn heights() -> [f64; 3] {
    [Shape::SHORTEST, 1.7, Shape::TALLEST]
}

/// Places for a hand of someone of 1 m: before the chest, at the mouth, over the head, at the side, on the other shoulder and low.
fn places(side: f64) -> [Vec3; 6] {
    [(0.1, -0.28, 0.75), (0.02, -0.1, 0.9), (0.12, -0.1, 1.15), (0.42, -0.05, 0.8), (-0.1, -0.1, 0.8), (0.15, -0.15, 0.53)].map(|(x, y, z)| Vec3::new(side * x, y, z))
}

#[test]
fn a_hand_goes_to_its_point_and_the_rest_stays() {
    for height in heights() {
        let person = Person::new(height);
        let before = person.see("stand", &[]);
        for (hand, side, sign) in HANDS {
            for place in places(sign) {
                let goal = place * height;
                let seen = person.see("stand", &[(hand, goal)]);
                assert!(seen.missed.is_empty() && (seen.point(hand) - goal).len() < 0.002, "{height} m, {side}, {goal:?}: {:?}", seen.missed);
                let elbow = seen.bent(side, ["arm", "elbow", "hand"]);
                assert!(elbow < 150.0, "{height} m, {side}, {goal:?}: the elbow bends {elbow:.0} degrees");
                for (name, at) in before.joints.iter().filter(|(name, _)| !name.starts_with(side)) {
                    assert!((seen.at(name) - *at).len() < 1e-9, "{side} hand: {name} went away");
                }
            }
        }
    }
}

#[test]
fn a_point_that_is_too_far_gets_a_straight_arm_and_the_distance() {
    let person = Person::new(1.7);
    let goal = Vec3::new(0.3, -2.0, 1.4);
    let seen = person.see("stand", &[(Part::LeftHand, goal)]);
    assert!(seen.bent("left", ["arm", "elbow", "hand"]) < 12.0);
    let [(Part::LeftHand, far)] = seen.missed[..] else { panic!("{:?}", seen.missed) };
    assert!((far - (seen.point(Part::LeftHand) - goal).len()).abs() < 1e-9 && far > 1.0, "{far}");
}

#[test]
fn an_elbow_stays_out_of_the_body_and_does_not_go_up_behind_it() {
    let person = Person::new(1.7);
    for (hand, side, sign) in HANDS {
        for (x, y, z) in (0..7 * 7 * 7).map(|n| (n % 7, n / 7 % 7, n / 49)) {
            let goal = Vec3::new(sign * (-0.4 + 0.2 * f64::from(x)), 0.5 - 0.2 * f64::from(y), 0.6 + 0.2 * f64::from(z));
            let seen = person.see("stand", &[(hand, goal)]);
            let (shoulder, elbow) = (seen.at(&format!("{side}_arm")), seen.at(&format!("{side}_elbow")));
            let up = (elbow - shoulder).normalized();
            assert!(up.y < 0.866, "{side}, {goal:?}: the elbow is behind the shoulder, {up:?}");
            let bent = seen.bent(side, ["arm", "elbow", "hand"]);
            assert!(bent < 150.0, "{side}, {goal:?}: {bent:.0}");
            // A point in the body or behind it has no good answer, and nobody drags a hand there from the front.
            let inside = goal.y < 0.0 && elbow.z < shoulder.z - 0.1 && (elbow.x / 0.13).hypot((elbow.y - 0.02) / 0.09) < 1.0;
            assert!(!inside, "{side}, {goal:?}: the elbow is in the body, {elbow:?}");
        }
    }
}

#[test]
fn an_arm_across_the_chest_goes_before_it() {
    for height in heights() {
        let person = Person::new(height);
        let skin = person.skin(&person.see("stand", &[]));
        // Where the skin of the chest is, before a place.
        let chest = |at: Vec3| skin.iter().filter(|p| (p.x - at.x).hypot(p.z - at.z) < 0.02 * height).map(|p| p.y).fold(f64::MAX, f64::min);
        for (hand, side, sign) in HANDS {
            // On the other shoulder, on the other arm, on the heart and under the chin.
            for (x, y, z) in [(-0.1, -0.06, 0.82), (-0.13, -0.09, 0.72), (-0.03, -0.12, 0.74), (0.0, -0.1, 0.82)] {
                let seen = person.see("stand", &[(hand, Vec3::new(sign * x, y, z) * height)]);
                assert!(seen.missed.is_empty(), "{height} m, {side}, {x}: {:?}", seen.missed);
                let (shoulder, elbow) = (seen.at(&format!("{side}_arm")), seen.at(&format!("{side}_elbow")));
                // An elbow is 4 cm thick on each side for someone of 1.7 m. Nearer to the armpit
                // the arm presses the chest by up to 2 cm.
                for (part, room) in [(0.7, -0.013), (1.0, 0.02)] {
                    let at = shoulder + (elbow - shoulder) * part;
                    assert!(at.y < chest(at) - room * height, "{height} m, {side}, {x}: {part} of the upper arm is {:.3} in the chest", at.y - chest(at) + room * height);
                }
            }
        }
    }
}

#[test]
fn a_hand_that_is_dragged_takes_the_elbow_without_a_jump() {
    let person = Person::new(1.7);
    for name in ["stand", "think", "point", "sit"] {
        for (hand, side, sign) in HANDS {
            let start = person.see(name, &[]);
            let mut last = start.at(&format!("{side}_elbow"));
            // From where the pose has it, before the chest, over the head and down at the side.
            let mut path = vec![start.point(hand)];
            for stop in [(0.1, -0.4, 1.3), (-0.15, -0.3, 1.4), (0.2, -0.3, 1.8), (0.6, -0.1, 1.4), (0.3, -0.1, 0.8)] {
                let (from, to) = (path[path.len() - 1], Vec3::new(sign * stop.0, stop.1, stop.2));
                let steps = ((to - from).len() / 0.01).ceil();
                path.extend((1..=steps as usize).map(|step| from + (to - from) * (step as f64 / steps)));
            }
            for goal in path {
                let elbow = person.see(name, &[(hand, goal)]).at(&format!("{side}_elbow"));
                assert!((elbow - last).len() < 0.05, "{name}, {side}, {goal:?}: the elbow jumps {:.3}", (elbow - last).len());
                last = elbow;
            }
        }
    }
}

#[test]
fn hips_that_go_down_bend_the_knees_and_leave_the_feet() {
    for height in heights() {
        let person = Person::new(height);
        let before = person.see("stand", &[]);
        for down in [0.05, 0.15, 0.25] {
            let goal = before.point(Part::Hips) + Vec3::new(0.0, 0.05, -down) * height;
            let seen = person.see("stand", &[(Part::Hips, goal)]);
            assert!(seen.missed.is_empty(), "{height} m, {down}: {:?}", seen.missed);
            for (foot, side) in [(Part::LeftFoot, "left"), (Part::RightFoot, "right")] {
                assert!((seen.point(foot) - before.point(foot)).len() < 0.002, "{height} m, {down}: the {side} foot went away");
                let (leg, knee, ankle) = (seen.at(&format!("{side}_leg")), seen.at(&format!("{side}_knee")), seen.at(&format!("{side}_foot")));
                assert!((knee - leg).cross(ankle - knee).x > 0.0, "{height} m, {down}: the {side} knee folds to the front");
                assert!(seen.bent(side, ["leg", "knee", "foot"]) < 150.0);
            }
        }
        // Nobody is lifted off their feet: the legs are straight and the hips stay under the point.
        let seen = person.see("stand", &[(Part::Hips, before.point(Part::Hips) + Vec3::new(0.0, 0.0, 0.3))]);
        assert!((seen.point(Part::LeftFoot) - before.point(Part::LeftFoot)).len() < 0.002);
        assert!(matches!(seen.missed[..], [(Part::Hips, far)] if far > 0.25), "{:?}", seen.missed);
    }
}

/// The middle of what the skin has inside, as if all of it weighed the same.
fn weight(person: &Person, verts: &[Vec3]) -> Vec3 {
    let (mut sum, mut volume) = (Vec3::ZERO, 0.0);
    for quad in person.body.quads() {
        let [a, b, c, d] = quad.map(|at| verts[at as usize]);
        for [a, b, c] in [[a, b, c], [a, c, d]] {
            let part = a.dot(b.cross(c));
            volume += part;
            sum += (a + b + c) * (0.25 * part);
        }
    }
    sum / volume
}

#[test]
fn hips_that_go_down_leave_the_weight_over_the_feet() {
    for height in heights() {
        let person = Person::new(height);
        let before = person.see("stand", &[]);
        let ahead = |seen: &Seen| ((seen.at("left_eye") + seen.at("right_eye")) * 0.5 - seen.at("head")).normalized();
        // Straight down, and back as if to a chair.
        for (down, back) in [(0.08, 0.0), (0.16, 0.0), (0.24, 0.0), (0.08, 0.06), (0.16, 0.09), (0.24, 0.12)] {
            let goal = before.point(Part::Hips) + Vec3::new(0.0, back, -down) * height;
            let seen = person.see("stand", &[(Part::Hips, goal)]);
            assert!(seen.missed.is_empty(), "{height} m, {down}, {back}: {:?}", seen.missed);
            let skin = person.skin(&seen);
            let sole: Vec<_> = skin.iter().filter(|p| p.z < 0.01 * height).map(|p| p.y).collect();
            let (toes, heel) = (sole.iter().copied().fold(f64::MAX, f64::min), sole.iter().copied().fold(f64::MIN, f64::max));
            // The weight is on the foot, and neither on the last of the heel nor on the tips of the toes.
            let part = (heel - weight(&person, &skin).y) / (heel - toes);
            assert!((0.15..0.8).contains(&part), "{height} m, {down}, {back}: the weight is at {part:.2} from the heel to the toes");
            assert!((ahead(&seen) - ahead(&before)).len() < 0.02, "{height} m, {down}, {back}: the face turns away");
            // The back leans, and does not fold.
            let lean = (seen.at("neck") - seen.at("spine_1")).normalized();
            assert!(lean.z > 0.5, "{height} m, {down}, {back}: the back lies down, {lean:?}");
        }
    }
}

#[test]
fn a_head_with_its_own_point_keeps_it_when_the_hips_go_down() {
    let person = Person::new(1.7);
    let before = person.see("stand", &[]);
    let (hips, head) = (before.point(Part::Hips) + Vec3::new(0.0, 0.1, -0.3), before.point(Part::Head) + Vec3::new(0.0, 0.05, -0.31));
    let seen = person.see("stand", &[(Part::Hips, hips), (Part::Head, head)]);
    assert!(seen.missed.is_empty(), "{:?}", seen.missed);
}

#[test]
fn a_foot_goes_to_its_point_and_the_other_one_carries() {
    for height in heights() {
        let person = Person::new(height);
        let before = person.see("stand", &[]);
        for (x, y, z) in [(0.08, -0.2, 0.2), (0.3, 0.0, 0.08), (0.06, 0.12, 0.12), (0.07, -0.18, 0.0)] {
            let goal = Vec3::new(x, y, z) * height;
            let seen = person.see("stand", &[(Part::LeftFoot, goal)]);
            assert!(seen.missed.is_empty() && (seen.point(Part::LeftFoot) - goal).len() < 0.002, "{height} m, {goal:?}: {:?}", seen.missed);
            assert!((seen.at("right_foot") - before.at("right_foot")).len() < 0.002, "{height} m, {goal:?}");
            // It is as flat as before.
            let sole = |seen: &Seen| (seen.at("left_toe_base") - seen.at("left_foot")).normalized();
            assert!((sole(&seen) - sole(&before)).len() < 1e-6);
        }
    }
}

#[test]
fn a_head_leans_the_back_and_then_brings_the_hips() {
    let person = Person::new(1.7);
    let before = person.see("stand", &[]);
    let head = before.point(Part::Head);
    for by in [(0.0, -0.2, -0.05), (0.15, 0.0, -0.02), (0.0, -0.35, -0.3), (0.0, 0.0, -0.25)] {
        let goal = head + Vec3::new(by.0, by.1, by.2);
        let seen = person.see("stand", &[(Part::Head, goal)]);
        assert!(seen.missed.is_empty() && (seen.point(Part::Head) - goal).len() < 0.005, "{by:?}: {:?}", seen.missed);
        for foot in [Part::LeftFoot, Part::RightFoot] {
            assert!((seen.point(foot) - before.point(foot)).len() < 0.002, "{by:?}: a foot went away");
        }
        // The face goes down half as far as the back does, and the arms still hang.
        let angle = |of: &dyn Fn(&Seen) -> Vec3| of(&before).normalized().dot(of(&seen).normalized()).min(1.0).acos().to_degrees();
        let face = angle(&|seen| (seen.at("left_eye") + seen.at("right_eye")) * 0.5 - seen.at("head"));
        let back = angle(&|seen| seen.at("neck") - seen.at("spine_3"));
        assert!(face < 0.75 * back + 0.1, "{by:?}: the face turns {face:.0} degrees and the back {back:.0}");
        for side in ["left", "right"] {
            let arm = angle(&|seen| seen.at(&format!("{side}_elbow")) - seen.at(&format!("{side}_arm")));
            assert!(arm < 1.0, "{by:?}: the {side} arm swings {arm:.0} degrees");
        }
    }
}

#[test]
fn points_go_together_and_the_order_does_not_matter() {
    let person = Person::new(1.7);
    let before = person.see("stand", &[]);
    let goals = [
        (Part::LeftHand, Vec3::new(0.3, -0.45, 1.0)),
        (Part::Head, before.point(Part::Head) + Vec3::new(0.0, -0.25, -0.25)),
        (Part::RightFoot, Vec3::new(-0.15, 0.3, 0.0)),
        (Part::Hips, before.point(Part::Hips) + Vec3::new(0.0, 0.0, -0.15)),
        (Part::RightHand, Vec3::new(-0.3, -0.4, 0.8)),
    ];
    let seen = person.see("stand", &goals);
    for (part, goal) in goals {
        let far = (seen.point(part) - goal).len();
        assert!(far < 0.005 || seen.missed.iter().any(|(there, miss)| *there == part && (miss - far).abs() < 1e-9), "{part:?} is {far:.3} away and nothing says so");
    }
    assert!(seen.missed.iter().all(|(part, far)| *part == Part::Head && *far < 0.06), "{:?}", seen.missed);
    let mut other = goals;
    other.reverse();
    for ((name, at), (_, again)) in seen.joints.iter().zip(&person.see("stand", &other).joints) {
        assert!((*at - *again).len() < 1e-9, "{name}");
    }
}

#[test]
fn a_point_where_the_pose_has_it_changes_nothing() {
    let person = Person::new(1.7);
    for name in Pose::names() {
        let before = person.see(name, &[]);
        for part in Part::ALL {
            let seen = person.see(name, &[(part, before.point(part))]);
            let went = before.joints.iter().zip(&seen.joints).map(|((joint, at), (_, now))| ((*at - *now).len(), joint));
            let went: Vec<_> = went.filter(|(far, _)| *far > 0.004).collect();
            assert!(went.is_empty(), "{name}, {part:?}: {went:?}");
        }
    }
}
