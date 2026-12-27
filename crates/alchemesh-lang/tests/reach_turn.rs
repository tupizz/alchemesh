//! `reach(..., tip="ankle", turn=(x, y, z))`: which way a foot or a hand points at the end of its limb.
//!
//! What is right comes from another script: the same foot, put there with `move` and `rot`.

use alchemesh_core::math::Vec3;
use alchemesh_core::Scene;
use alchemesh_lang::edit::Change;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script, Dialect};

/// A leg of 4 and 4 that hangs from 9, and a foot with its sole on the ground and its ankle 1 above it.
const LEG: &str = r#"units("m")
thigh = box(0.8, 0.8, 4, at=(0, 0, 7))
shin = box(0.6, 0.6, 4, at=(0, 0, 3))
foot = box(2.4, 1, 1, at=(0.7, 0, 0.5))
joint("hip", "thigh", at=(0, 0, 9))
joint("knee", "shin", at=(0, 0, 5))
joint("ankle", "foot", at=(0, 0, 1))
reach("knee", GOAL, from="hip", tip="ankle", bend=(1, 0, 0), turn=TURN)
"#;

fn leg(goal: &str, turn: &str) -> String {
    LEG.replace("GOAL", goal).replace("TURN", turn)
}

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|why| panic!("{why}\n{script}"));
    scene
}

fn corners(scene: &Scene, part: &str) -> Vec<Vec3> {
    scene.posed().get_part(part).unwrap_or_else(|why| panic!("no {part}: {why}")).verts.clone()
}

fn farthest(found: &[Vec3], expected: &[Vec3]) -> f64 {
    assert_eq!(found.len(), expected.len());
    found.iter().zip(expected).map(|(a, b)| (*a - *b).len()).fold(0.0, f64::max)
}

/// The foot alone, turned around its ankle and put with the ankle at a point.
fn foot_at(goal: &str, turn: &str) -> Vec<Vec3> {
    corners(&scene(&format!("units(\"m\")\nfoot = box(2.4, 1, 1, at=(0.7, 0, 0.5)) | move(0, 0, -1) | rot{turn} | move{goal}\n")), "foot")
}

fn assert_foot(script: &str, expected: &[Vec3]) {
    let far = farthest(&corners(&scene(script), "foot"), expected);
    assert!(far < 1e-9, "the foot is {far} away\n{script}");
}

fn warnings(script: &str) -> Vec<String> {
    Session::new(Scene::new(), DEFAULT_MEMORY).run(script).expect(script).warnings
}

#[test]
fn the_foot_points_as_rot_says_whatever_the_leg_does() {
    for goal in ["(0, 0, 2)", "(3, 0, 2)", "(-3, 1, 3)", "(0, 5, 9)"] {
        for turn in ["(0, 0, 0)", "(0, 30, 0)", "(0, 30, 90)", "(10, -20, 130)", "(0, 180, 0)"] {
            assert_foot(&leg(goal, turn), &foot_at(goal, turn));
        }
    }
}

/// The body goes on, the planted foot stays, and then it swings to its next place.
#[test]
fn a_foot_stays_flat_and_planted_during_a_whole_step() {
    let script = r#"units("m")
x = animate(0, 4, seconds=2)
goal = animate(keys=[(0, (1, 0, 1)), (1, (1, 0, 1)), (1.4, (3, 0, 2.2)), (2, (5, 0, 1))])
thigh = box(0.8, 0.8, 4, at=(0, 0, 7)) | move(x, 0, 0)
shin = box(0.6, 0.6, 4, at=(0, 0, 3)) | move(x, 0, 0)
foot = box(2.4, 1, 1, at=(0.7, 0, 0.5)) | move(x, 0, -0.4)
joint("hip", "thigh", at=(x, 0, 8.6))
joint("knee", "shin", at=(x, 0, 4.6))
joint("ankle", "foot", at=(x, 0, 0.6))
reach("knee", goal, from="hip", tip="ankle", bend=(1, 0, 0), turn=(0, 0, 0))
"#;
    let moving = scene(script);
    assert_eq!(warnings(script), [""; 0]);

    // 0.0137 s is no part of a thirtieth, so almost every one of these is between two moments.
    let mut highest: f64 = 0.0;
    for step in 0..=145 {
        let second = f64::from(step) * 0.0137;
        let foot = moving.at(second).get_part("foot").expect("the foot").aabb();
        assert!((foot.size() - Vec3::new(2.4, 1.0, 1.0)).len() < 1e-9, "at {second} s the foot leans: {:?}", foot.size());
        if second <= 1.0 {
            assert!((foot.min - Vec3::new(0.5, -0.5, 0.0)).len() < 1e-9, "at {second} s the planted foot is at {:?}", foot.min);
        }
        assert!(foot.min.z > -1e-9, "at {second} s the foot is in the ground");
        highest = highest.max(foot.min.z);
    }
    assert!(highest > 1.0, "the foot never leaves the ground");
}

/// A crank with a handle. The hand is on the handle and turns with it, as the cup that it holds.
#[test]
fn a_hand_holds_what_turns() {
    let script = |angle: &str| {
        format!(
            r#"units("m")
a = {angle}
handle = box(0.4, 1.2, 0.6) | move(2, 0, 0) | rot(0, a, 0) | move(5, 0, 8)
upper = box(0.8, 0.8, 4, at=(0, 0, 8))
fore = box(0.6, 0.6, 5, at=(0, 0, 3.5))
hand = box(0.8, 1.6, 1, at=(0, 0, 1))
cup = box(0.4, 1.2, 0.6, at=(0, 0, 1))
joint("shoulder", "upper", at=(0, 0, 10))
joint("elbow", "fore", at=(0, 0, 6))
joint("wrist", ["hand", "cup"], at=(0, 0, 1))
reach("elbow", (5 + 2 * cos(rad(a)), 0, 8 - 2 * sin(rad(a))), from="shoulder", tip="wrist", bend=(-1, 0, 0), turn=(0, a, 0))
"#
        )
    };
    let moving = scene(&script("animate(0, 360, seconds=4)"));

    for step in 0..=60 {
        let second = f64::from(step) / 15.0;
        let now = moving.at(second);
        let far = farthest(&corners(&now, "cup"), &corners(&now, "handle"));
        assert!(far < 1e-9, "at {second} s the cup is {far} from the handle");
    }
    // Between two moments a player goes straight, and the turn of 3 degrees is an arc.
    for step in 0..=120 {
        let second = f64::from(step) * 0.0331;
        let now = moving.at(second);
        let far = farthest(&corners(&now, "cup"), &corners(&now, "handle"));
        assert!(far < 1e-3, "at {second} s the cup is {far} from the handle");
    }
}

#[test]
fn a_foot_out_of_reach_is_at_the_end_of_the_leg_and_still_flat() {
    let script = leg("(0, 12, 9)", "(0, 0, 0)");

    // The hip is at 9, and the leg is 8 long.
    assert_foot(&script, &foot_at("(0, 8, 9)", "(0, 0, 0)"));
    let warnings = warnings(&script);
    assert!(warnings.len() == 1 && warnings[0].contains("'knee'") && warnings[0].contains("4.000"), "{warnings:?}");
}

/// The same person, drawn for another place, size and heading.
#[test]
fn a_body_that_is_turned_and_scaled_steps_the_same_way() {
    let script = |size: f64, heading: f64| {
        format!(
            r#"units("m")
s = {size}
h = {heading}
def there(x, y, z) = (7 + s * (x * cos(rad(h)) - y * sin(rad(h))), 2 + s * (x * sin(rad(h)) + y * cos(rad(h))), s * z)
thigh = box(0.8, 0.8, 4, at=(0, 0, 7)) | scale(s) | rot(0, 0, h) | move(7, 2, 0)
shin = box(0.6, 0.6, 4, at=(0, 0, 3)) | scale(s) | rot(0, 0, h) | move(7, 2, 0)
foot = box(2.4, 1, 1, at=(0.7, 0, 0.5)) | scale(s) | move(7, 2, 0)
joint("hip", "thigh", at=there(0, 0, 9))
joint("knee", "shin", at=there(0, 0, 5))
joint("ankle", "foot", at=there(0, 0, 1))
reach("knee", there(3, 0.5, 2), from="hip", tip="ankle", bend=(cos(rad(h)), sin(rad(h)), 0), turn=(5, 25, h))
"#
        )
    };
    let plain = scene(&script(1.0, 0.0));

    for (size, heading) in [(0.1, 0.0), (1.0, 90.0), (25.4, -137.0)] {
        let other = scene(&script(size, heading));
        for part in ["thigh", "shin", "foot"] {
            let expected: Vec<Vec3> = corners(&plain, part)
                .iter()
                .map(|at| (*at - Vec3::new(7.0, 2.0, 0.0)).rotate_euler_xyz_deg(0.0, 0.0, heading) * size + Vec3::new(7.0, 2.0, 0.0))
                .collect();
            let far = farthest(&corners(&other, part), &expected);
            assert!(far < 1e-9 * size.max(1.0), "{part} of size {size} at {heading} degrees is {far} away");
        }
    }
}

#[test]
fn without_a_turn_the_foot_goes_with_the_shin_as_it_did() {
    let old = r#"units("m")
thigh = box(0.8, 0.8, 4, at=(0, 0, 7))
shin = box(0.6, 0.6, 4, at=(0, 0, 3))
foot = box(2.4, 1, 1, at=(0.7, 0, 0.5))
joint("hip", "thigh", at=(0, 0, 9))
joint("knee", ["shin", "foot"], at=(0, 0, 5))
reach("knee", (3, 0, 2), from="hip", tip=(0, 0, 1), bend=(1, 0, 0))
"#;
    let named = leg("(3, 0, 2)", "").replace(", turn=", "");

    for part in ["thigh", "shin", "foot"] {
        assert_eq!(corners(&scene(&named), part), corners(&scene(old), part), "{part}");
    }
}

/// A joint does not hold another joint, so a hip goes with a body by the same formula as the body. The
/// target and the turn are in the scene, and the body does not take them with it.
#[test]
fn a_body_that_turns_leaves_the_foot_as_the_scene_has_it() {
    let script = r#"units("m")
a = animate(0, 90, seconds=2)
hip = (2 * cos(rad(a)), 2 * sin(rad(a)))
pelvis = box(5, 1, 1, at=(0, 0, 9.5)) | rot(0, 0, a)
thigh = box(0.8, 0.8, 4, at=(0, 0, 7)) | rot(0, 0, a) | move(hip[0], hip[1], 0)
shin = box(0.6, 0.6, 4, at=(0, 0, 3)) | rot(0, 0, a) | move(hip[0], hip[1], 0)
foot = box(2.4, 1, 1, at=(0.7, 0, 0.5)) | move(hip[0], hip[1], 0)
joint("hip", "thigh", at=(hip[0], hip[1], 9))
joint("knee", "shin", at=(hip[0], hip[1], 5))
joint("ankle", "foot", at=(hip[0], hip[1], 1))
reach("knee", (2, 1, 2), from="hip", tip="ankle", bend=(cos(rad(a)), sin(rad(a)), 0), turn=(0, 20, 45))
"#;
    let moving = scene(script);
    let expected = foot_at("(2, 1, 2)", "(0, 20, 45)");

    for step in 0..=60 {
        let second = f64::from(step) * 0.0331;
        let far = farthest(&corners(&moving.at(second), "foot"), &expected);
        assert!(far < 1e-9, "at {second} s the foot is {far} away");
    }
    let turned = moving.at(2.0).get_part("pelvis").expect("the body").aabb().size();
    assert!((turned.y - 5.0).abs() < 1e-9, "the body turned: {turned:?}");
}

/// The leg hangs straight down, so the foot turns from the shin by all of `turn`.
#[test]
fn past_the_limit_of_its_joint_the_foot_stops_there_and_says_so() {
    let limited = |turn: &str| leg("(0, 0, 1)", turn).replace("at=(0, 0, 1))\n", "at=(0, 0, 1), limit=40)\n");

    assert_foot(&limited("(0, 40, 0)"), &foot_at("(0, 0, 1)", "(0, 40, 0)"));
    assert_eq!(warnings(&limited("(0, 40, 0)")), [""; 0]);
    for (asked, kept) in [("(0, 72, 0)", "(0, 40, 0)"), ("(0, 0, -100)", "(0, 0, -40)"), ("(300, 0, 0)", "(-40, 0, 0)")] {
        assert_foot(&limited(asked), &foot_at("(0, 0, 1)", kept));
    }
    let said = warnings(&limited("(0, 72, 0)"));
    assert!(said.len() == 1 && said[0].contains("'ankle'") && said[0].contains("72.0") && said[0].contains("40"), "{said:?}");
}

/// The nearest place inside the limit is on one side until 180 degrees, and on the other side after it. No
/// rule that looks only at the pose can avoid that one jump, so it has to be the only one.
#[test]
fn past_the_limit_the_foot_changes_sides_only_at_180_degrees() {
    let toe = |degrees: f64| {
        let script = leg("(0, 0, 1)", &format!("(4, {degrees}, 0)")).replace("at=(0, 0, 1))\n", "at=(0, 0, 1), limit=40)\n");
        corners(&scene(&script), "foot")
    };
    let steps: Vec<f64> = (0..72).map(|step| f64::from(step) * 5.0).collect();
    let feet: Vec<_> = steps.iter().map(|degrees| toe(*degrees)).collect();

    let jumps: Vec<f64> = (1..72).filter(|at| farthest(&feet[*at], &feet[at - 1]) > 0.3).map(|at| steps[at]).collect();

    assert!(!jumps.is_empty() && jumps.iter().all(|degrees| (175.0..=190.0).contains(degrees)), "{jumps:?}");
}

/// The limit is between the foot and the shin, and not between the foot and the ground.
#[test]
fn a_shin_that_leans_takes_its_part_of_the_limit() {
    // Hip, knee and ankle on one line at 90 degrees: a flat foot is 90 degrees from its shin.
    let script = leg("(0, 8, 9)", "(0, 0, 0)").replace("at=(0, 0, 1))\n", "at=(0, 0, 1), limit=60)\n");

    assert_foot(&script, &foot_at("(0, 8, 9)", "(30, 0, 0)"));
    assert!(warnings(&script)[0].contains("90.0"));
}

#[test]
fn a_motion_past_the_limit_says_it_once_with_its_second() {
    let script = leg("(0, 0, 1)", "(0, animate(0, 90, seconds=3), 0)").replace("at=(0, 0, 1))\n", "at=(0, 0, 1), limit=45)\n");

    let said = warnings(&script);

    let about: Vec<_> = said.iter().filter(|warning| warning.contains("'ankle'")).collect();
    assert!(about.len() == 1 && about[0].contains("at 1.53 s"), "{said:?}");
}

#[test]
fn a_drag_that_bends_the_ankle_too_far_is_refused() {
    let script = leg("(0, 0, 1)", "(0, 0, 0)").replace("at=(0, 0, 1))\n", "at=(0, 0, 1), limit=60)\n");
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);

    let error = session.edit(&script, "knee", &Change::Target([0.0, 8.0, 9.0])).expect_err("90 degrees");
    assert!(error.contains("'ankle'") && error.contains("60"), "{error}");

    let edited = session.edit(&script, "knee", &Change::Target([1.0, 0.0, 1.5])).expect("a small step");
    assert_eq!(edited.script, script.replace("\"knee\", (0, 0, 1)", "\"knee\", (1, 0, 1.5)"));
    assert_eq!(edited.also, ["foot", "shin", "thigh"]);
}

#[test]
fn a_mistake_names_the_line() {
    let good = leg("(3, 0, 2)", "(0, 0, 0)");
    for (from, to, expected) in [
        ("tip=\"ankle\"", "tip=\"ankel\"", "'ankel'"),
        ("tip=\"ankle\"", "tip=(0, 0, 1)", "tip=\"ankle\""),
        ("tip=\"ankle\"", "tip=\"knee\"", "'knee'"),
        ("tip=\"ankle\"", "tip=\"hip\"", "'hip'"),
        ("turn=(0, 0, 0)", "turn=(0, 0)", "turn"),
        ("turn=(0, 0, 0)", "turn=\"flat\"", "turn"),
        ("turn=(0, 0, 0)", "turn=(0, 1e400, 0)", ""),
        ("reach(", "aim(\"ankle\", (9, 9, 9), along=(1, 0, 0))\nreach(", "'ankle' can follow one target"),
    ] {
        let error = eval_script(&mut Scene::new(), Dialect::Pipe, &good.replace(from, to)).expect_err(to);
        assert!(error.starts_with("line ") && error.contains(expected), "{to}: {error}");
    }
}

/// An agent sends one statement at a time to a scene that stays.
#[test]
fn a_later_order_for_the_ankle_takes_the_leg_with_it() {
    let after = |later: &str| {
        let mut scene = scene(&leg("(3, 0, 2)", "(0, 0, 0)"));
        eval_script(&mut scene, Dialect::Pipe, later).expect(later);
        scene
    };
    let at_rest = corners(&scene("units(\"m\")\nfoot = box(2.4, 1, 1, at=(0.7, 0, 0.5))\n"), "foot");

    // Nothing asks for the leg any more, so it hangs as it was drawn.
    let aimed = after("aim(\"ankle\", (9, 0, 1), along=(1, 0, 0))");
    assert!(farthest(&corners(&aimed, "foot"), &at_rest) < 1e-9);

    let raised = after("reach(\"knee\", (3, 0, 2), from=\"hip\", tip=\"ankle\", bend=(1, 0, 0), turn=(0, 30, 0))");
    assert!(farthest(&corners(&raised, "foot"), &foot_at("(3, 0, 2)", "(0, 30, 0)")) < 1e-9);
}
