//! `Session::at`: where a changed script has its parts at one second, from the scene that a page shows.
//!
//! The right answer is always the same: the whole motion of the changed script, looked at in that second.
//! So each case runs the changed script in a new scene and compares every corner.

use alchemesh_core::instancing::Trs;
use alchemesh_core::math::Vec3;
use alchemesh_core::rig::Motion;
use alchemesh_core::scene::Recorder;
use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script, Dialect};
use std::collections::BTreeMap;
use std::sync::Arc;

type Corners = BTreeMap<String, Vec<Vec3>>;

fn whole(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|why| panic!("{why}\n{script}"));
    scene
}

fn showing(script: &str) -> Session {
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    session.run(script).unwrap_or_else(|why| panic!("{why}\n{script}"));
    session
}

/// The corners of every part and copy, where the joints take them.
fn corners(scene: &Scene) -> Corners {
    scene.posed().placed_nodes().map(|node| (node.name.to_string(), node.world_mesh().verts.clone())).collect()
}

/// What a page draws: the parts that it has, and where the answer puts some of them.
fn drawn(shown: &Scene, goes: &[(String, Trs)]) -> Corners {
    let mut all = corners(shown);
    for (name, trs) in goes {
        let part = all.get_mut(name).unwrap_or_else(|| panic!("nobody shows '{name}'"));
        part.iter_mut().for_each(|corner| *corner = trs.apply_point(*corner));
    }
    all
}

fn farthest(a: &Corners, b: &Corners) -> f64 {
    assert_eq!(a.keys().collect::<Vec<_>>(), b.keys().collect::<Vec<_>>());
    a.iter().flat_map(|(name, corners)| corners.iter().zip(&b[name])).map(|(a, b)| (*a - *b).len()).fold(0.0, f64::max)
}

/// `script` has `TIME`. A page shows it with `before`, and a hand makes it `after`.
fn assert_same(script: &str, before: &str, after: &str, seconds: &[f64]) {
    let mut session = showing(&script.replace("TIME", before));
    let changed = script.replace("TIME", after);
    let expected = whole(&changed);
    let mut moved: f64 = 0.0;
    for second in seconds {
        let now = session.at(&changed, *second).unwrap_or_else(|why| panic!("{why}\n{changed}"));
        let seen = drawn(session.scene(), &now.goes);
        let right = corners(&expected.at(*second));
        let far = farthest(&seen, &right);
        assert!(far < 1e-6, "at {second} s of {after} a corner is {far} away");
        moved = moved.max(farthest(&corners(session.scene()), &right));
    }
    assert!(moved > 0.1, "nothing moves in this test");
}

/// On a moment of the motion, between two of them, and right before and after what `hold` changes at once.
const SECONDS: [f64; 10] = [0.0, 0.017, 0.5, 0.99, 1.0, 1.2345, 1.699, 1.7, 2.9871, 4.0];

#[test]
fn a_key_that_goes_to_another_time_shows_the_scene_of_that_time() {
    let script = "turn = TIME\nbase = cyl(2, 1)\narm = box(4, 1, 1, at=(2, 0, 0)) | rot(0, 0, turn) | move(0, 0, 1)";
    assert_same(script, "animate(keys=[(0, 0), (1, 70), (4, 0)])", "animate(keys=[(0, 0), (2.5, 70), (4, 0)])", &SECONDS);
    assert_same(script, "animate(keys=[(0, 0), (1, 70), (4, 0)])", "animate(keys=[(0, 0), (1.7, 70), (4, 0)], ease=\"hold\")", &SECONDS);
}

#[test]
fn another_start_counts_from_the_scene_that_is_shown() {
    let script = "turn = TIME\narm = box(4, 1, 0.5, at=(2, 0, 0)) | rot(0, 0, turn) | move(0, 0, 1)\nleaf = box(1, 2, 3) | move(turn / 10, 5, 0)";
    // The first key goes behind the second one, so the scene starts at 70 degrees.
    assert_same(script, "animate(keys=[(0, 0), (1, 70), (4, 0)])", "animate(keys=[(1, 70), (2, 0), (4, 0)])", &SECONDS);
}

#[test]
fn formulas_loops_copies_and_joints_go_along() {
    let script = r#"
t = TIME
def lifted(shape, by) = shape | move(0, 0, 2 * by)
crank = box(2, 0.4, 0.4, at=(1, 0, 0)) | rot(0, 0, 90 * t)
piston = lifted(box(1, 1, 1), sin(t))
fan = union([box(1.8, 0.3, 0.05, at=(1, 0, 0)) | rot(0, 0, 120 * i) for i in range(3)]) | rot(0, 0, 200 * t) | move(9, 0, 0)
inst(box(0.2, 0.2, 1), at=[(i, 3 + t, 0) for i in range(5)], name="grass")
upper = box(0.4, 0.4, 3, at=(20, 0, 8.5))
fore = box(0.3, 0.3, 4, at=(20, 0, 5))
joint("shoulder", "upper", at=(20, 0, 10))
joint("elbow", "fore", at=(20, 0, 7))
reach("elbow", (23 + t / 4, 0, 6 + t / 3), from="shoulder", tip=(20, 0, 3), bend=(-1, 0, 0))
"#;
    assert_same(script, "animate(keys=[(0, 0), (4, 4)])", "animate(keys=[(0, 0), (1, 3), (4, 4)], ease=\"in_out\")", &SECONDS);
    assert_same(script, "animate(keys=[(0, 0), (4, 4)])", "animate(keys=[(0, 1), (4, 3)])", &SECONDS);
}

#[test]
fn copies_that_stand_still_and_the_ones_that_a_joint_takes_along_stay_right() {
    let script = r#"
t = TIME
_p = box(0.2, 0.2, 1)
still = inst(_p, at=[(i, 9, 0) for i in range(5)])
inst(_p, at=[(i, 3 + t, 0) for i in range(5)], name="grass")
inst(_p, at=[(20, 0, 2), (20, 0, 4)], name="peg")
joint("neck", ["peg"], at=(20, 0, 1))
aim("neck", (25, t, 5), along=(0, 0, 1))
"#;
    assert_same(script, "animate(keys=[(0, 0), (4, 4)])", "animate(keys=[(0, 0), (1, 3), (4, 4)])", &SECONDS);
    assert_same(script, "2", "animate(keys=[(0, 1), (4, 3)])", &SECONDS);
}

#[test]
fn what_stood_still_starts_to_move_and_what_moved_stands_still() {
    let script = "a = box(1, 2, 3) | move(TIME, 0, 0)\nb = box(1, 1, 1) | move(0, animate(0, 4, seconds=4), 9)";
    assert_same(script, "5", "animate(keys=[(0, 5), (4, 9)])", &SECONDS);
    assert_same(script, "animate(keys=[(0, 5), (4, 9)])", "7", &SECONDS);
}

#[test]
fn the_camera_of_that_second_comes_too() {
    let script = "eye = TIME\na = box(1, 1, 1)\ncamera(eye=eye, target=(0, 0, 0))";
    let mut session = showing(&script.replace("TIME", "animate(keys=[(0, (0, -9, 1)), (4, (0, -5, 1))])"));

    let now = session.at(&script.replace("TIME", "animate(keys=[(0, (0, -9, 1)), (2, (0, -5, 1)), (4, (0, -5, 1))])"), 1.0).expect("it runs");

    assert!((now.cameras[0].eye - Vec3::new(0.0, -7.0, 1.0)).len() < 1e-9, "{:?}", now.cameras[0].eye);
}

#[test]
fn a_look_at_one_second_changes_nothing_that_the_session_has() {
    let script = |second: f64| format!("turn = animate(keys=[(0, 0), ({second}, 70), (4, 0)])\narm = box(4, 1, 1, at=(2, 0, 0)) | rot(0, 0, turn)");
    let mut session = showing(&script(1.0));
    let before = session.scene().export_scene_glb_bytes(true).expect("a file");

    for step in 1..60 {
        session.at(&script(1.0 + f64::from(step) / 30.0), 1.5).expect("it runs");
    }

    assert_eq!(session.scene().export_scene_glb_bytes(true).expect("a file"), before);
    session.run(&script(3.0)).expect("it runs");
    assert_eq!(session.scene().export_scene_glb_bytes(true).expect("a file"), whole(&script(3.0)).export_scene_glb_bytes(true).expect("a file"));
}

#[test]
fn a_shape_that_the_shown_scene_does_not_have_is_said() {
    let script = |shape: &str| format!("t = animate(0, 1, seconds=4)\na = {shape} | move(t, 0, 0)");
    let mut session = showing(&script("box(1, 2, 3)"));
    let why = session.at(&script("cyl(1, 2)"), 1.0).err().expect("a page cannot draw it with what it has").to_string();
    assert!(why.contains("'a'"), "{why}");
}

#[test]
fn a_fast_turn_is_seen_as_the_motion_has_it_between_two_moments() {
    // Twelve degrees in each moment: a corner that goes straight is far from one that goes around.
    let script = "arm = box(20, 1, 1, at=(10, 0, 0)) | rot(0, 0, TIME)";
    assert_same(script, "animate(0, 720, seconds=4)", "animate(0, 360, seconds=1)", &[0.0, 0.01, 0.05, 0.51, 0.99, 1.0]);
}

/// What goes straight between two moments is the middle of the part where the joint has it, and not where the script made it.
#[test]
fn a_part_on_a_joint_goes_around_the_same_point_between_two_moments() {
    let script = "t = TIME\nupper = box(1, 1, 5, at=(0, 0, 17.5))\nfore = box(1, 1, 5, at=(0, 0, 12.5))\njoint(\"shoulder\", \"upper\", at=(0, 0, 20))\njoint(\"elbow\", \"fore\", at=(0, 0, 15))\nreach(\"elbow\", (6 - t, 0, 13 + t), from=\"shoulder\", tip=(0, 0, 10), bend=(1, 0, 0))";
    assert_same(script, "animate(0, 4, seconds=1)", "animate(0, 4, seconds=0.5)", &[0.01, 0.05, 0.251, 0.31, 0.4499]);
}

/// The motion has the colour and the light of its start, so a page that shows another start needs the whole scene.
#[test]
fn another_look_at_the_start_is_said() {
    for look in ["a = box(1, 2, 3) | color(t, 0, 0) | move(t, 0, 0)", "a = box(1, 2, 3) | move(t, 0, 0)\nlight(kind=\"point\", at=(0, 0, 9), intensity=100 * t, name=\"sun\")"] {
        let script = |keys: &str| format!("t = animate(keys=[{keys}])\n{look}");
        let mut session = showing(&script("(0, 0.2), (1, 0.8), (4, 0.4)"));

        assert_eq!(session.at(&script("(0, 0.2), (2, 0.8), (4, 0.4)"), 1.0).expect("the start is the same").goes.len(), 1, "{look}");
        let why = session.at(&script("(1, 0.8), (4, 0.4)"), 1.0).err().unwrap_or_else(|| panic!("nobody says it: {look}")).to_string();
        assert!(why.contains("looks different"), "{why}");
    }
}

/// A file with two or three moments of a motion would look like a whole one.
#[test]
fn no_file_takes_a_motion_that_knows_only_one_second() {
    let place = |x: f64| whole(&format!("a = box(1, 2, 3) | move({x}, 0, 0)"));
    let moving = |near: Option<f64>| {
        let mut recorder = Recorder::new(near);
        for x in [0.0, 1.0] {
            assert!(recorder.take(&place(x), &|mesh| (Arc::clone(mesh), Motion::REST)).is_ok());
        }
        let mut scene = place(0.0);
        scene.set_motion(&Scene::new(), 1.0 / 30.0, Vec::new(), false, recorder);
        scene
    };

    let file = moving(None).export_scene_glb_bytes(true).expect("the whole motion");
    assert!(file.windows(12).any(|words| words == b"\"animations\""));
    assert!(moving(None).motion_numbers().is_some());
    let why = moving(Some(0.02)).export_scene_glb_bytes(true).expect_err("only one second").to_string();
    assert!(why.contains("one second"), "{why}");
    assert!(moving(Some(0.02)).motion_numbers().is_none());
}

#[test]
fn an_error_has_its_line_and_the_next_look_works() {
    let mut session = showing("t = animate(0, 1, seconds=4)\na = box(1, 2, 3) | move(t, 0, 0)");
    let why = session.at("t = animate(0, 1, seconds=4)\na = box(1, 2, 3) | move(q, 0, 0)", 1.0).err().expect("q is nothing").to_string();
    assert!(why.contains("line 2"), "{why}");
    assert_eq!(session.at("t = animate(0, 1, seconds=2)\na = box(1, 2, 3) | move(t, 0, 0)", 1.0).expect("it runs").goes.len(), 1);
}
