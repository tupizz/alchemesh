//! `animate`: a number or a point of a script that changes with time.
//!
//! A scene that moves has one right answer at each moment: the scene of the same script with the number
//! of that moment written in place of `animate(...)`. So the tests write that script and compare.

use alchemesh_core::math::Vec3;
use alchemesh_core::instancing::Trs;
use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script, Dialect};
use std::collections::BTreeMap;

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|why| panic!("{why}\n{script}"));
    scene
}

fn error(script: &str) -> String {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).expect_err("the script is refused")
}

fn output(script: &str) -> String {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).expect("the script works").text
}

/// The parts and copies that move, with their places.
fn tracks(scene: &Scene) -> BTreeMap<String, Vec<Trs>> {
    scene.nodes_in_time().filter_map(|(node, track)| Some((node.name.to_string(), track?.to_vec()))).collect()
}

/// The corners of every part and copy, as a picture has them.
fn corners(scene: &Scene) -> BTreeMap<String, Vec<Vec3>> {
    scene.posed().placed_nodes().map(|node| (node.name.to_string(), node.world_mesh().verts.clone())).collect()
}

/// The largest distance between the corners of two scenes with the same parts.
fn distance(a: &Scene, b: &Scene) -> f64 {
    let (a, b) = (corners(a), corners(b));
    assert_eq!(a.keys().collect::<Vec<_>>(), b.keys().collect::<Vec<_>>());
    let pairs = a.iter().flat_map(|(name, corners)| corners.iter().zip(&b[name]));
    pairs.map(|(a, b)| (*a - *b).len()).fold(0.0, f64::max)
}

/// `script` has `TIME`, that `animate` says, and `still` says what it is at each second.
fn assert_moves(script: &str, animate: &str, still: impl Fn(f64) -> String, seconds: &[f64]) {
    let moving = scene(&script.replace("TIME", animate));
    let first = scene(&script.replace("TIME", &still(seconds[0])));
    let mut farthest: f64 = 0.0;
    for second in seconds {
        let expected = scene(&script.replace("TIME", &still(*second)));
        let far = distance(&moving.at(*second), &expected);
        assert!(far < 1e-7, "at {second} s the scene is {far} away");
        farthest = farthest.max(distance(&first, &expected));
    }
    assert!(farthest > 0.1, "nothing moves in this test");
}

/// A crank, a rod and a piston. The rod leans and the piston slides by formulas of the turn.
const PISTON: &str = include_str!("scenes/piston.alchemesh");

#[test]
fn a_piston_is_at_every_moment_where_its_formulas_put_it() {
    let seconds: Vec<f64> = (0..=180).step_by(13).map(|moment| f64::from(moment) / 30.0).collect();
    assert_moves(PISTON, "animate(0, 360, seconds=6)", |second| format!("{}", second * 60.0), &seconds);
}

#[test]
fn a_hand_follows_a_target_that_moves() {
    let arm = r#"
goal = TIME
upper = box(0.4, 0.4, 3, at=(0, 0, 8.5))
fore = box(0.3, 0.3, 4, at=(0, 0, 5))
joint("shoulder", "upper", at=(0, 0, 10))
joint("elbow", "fore", at=(0, 0, 7))
reach("elbow", goal, from="shoulder", tip=(0, 0, 3), bend=(-1, 0, 0))
"#;
    let still = |second: f64| match second <= 1.0 {
        true => format!("({}, 0, {})", 3.0 + 2.0 * second, 6.0 + 3.0 * second),
        false => format!("({}, 0, {})", 7.0 - 2.0 * second, 12.0 - 3.0 * second),
    };
    assert_moves(arm, "animate(keys=[(0, (3, 0, 6)), (1, (5, 0, 9)), (2, (3, 0, 6))])", still, &[0.0, 0.5, 1.0, 1.7, 2.0]);
}

#[test]
fn copies_and_a_part_that_grows_move_too() {
    let script = r#"
turn = TIME
_leaf = box(3, 0.5, 0.1, at=(2, 0, 0))
inst(_leaf, at=[(0, 0, 1), (0, 0, 2), (0, 0, 3)], name="leaf") | rot(0, 0, turn)
ball = sphere(1) | scale(1 + turn / 90) | move(0, 0, 5)
"#;
    assert_moves(script, "animate(0, 90, seconds=1)", |second| format!("{}", 90.0 * second), &[0.0, 0.3, 0.9, 1.0]);
}

#[test]
fn a_part_made_with_a_number_that_moves_can_stretch() {
    let script = "tall = TIME\nbar = box(1, 1, tall, at=(4, 0, tall / 2)) | mat(\"red\", color=(1, 0, 0))\n";
    assert_moves(script, "animate(1, 4, seconds=1)", |second| format!("{}", 1.0 + 3.0 * second), &[0.0, 0.5, 1.0]);
}

#[test]
fn a_wheel_turns_many_times_while_the_rest_turns_once() {
    let script = "t = TIME\nwheel = box(4, 1, 1) | rot(0, 0, 360 * 5 * t)\ndoor = box(1, 3, 1, at=(9, 0, 0)) | rot(0, 0, 90 * t)\n";
    assert_moves(script, "animate(0, 1, seconds=2)", |second| format!("{}", second / 2.0), &[0.0, 0.1, 0.5, 1.9, 2.0]);
}

#[test]
fn ease_says_where_it_is_slow() {
    let at = |ease: &str, second: f64| {
        let scene = scene(&format!("a = box(1, 1, 1) | move(animate(0, 8, seconds=2, ease=\"{ease}\"), 0, 0)"));
        let at = scene.at(second).get_part("a").expect("the part").aabb().min.x + 0.5;
        at
    };
    for (ease, quarter, half) in [("linear", 2.0, 4.0), ("in", 0.5, 2.0), ("out", 3.5, 6.0), ("in_out", 1.25, 4.0)] {
        assert!((at(ease, 0.5) - quarter).abs() < 1e-9, "{ease} at a quarter: {}", at(ease, 0.5));
        assert!((at(ease, 1.0) - half).abs() < 1e-9, "{ease} at half: {}", at(ease, 1.0));
        assert!((at(ease, 2.0) - 8.0).abs() < 1e-9, "{ease} at the end: {}", at(ease, 2.0));
    }
}

#[test]
fn a_short_animate_waits_at_its_last_value() {
    let scene = scene("a = box(1, 1, 1) | move(animate(keys=[(1, 5), (2, 7)]), 0, 0)\nb = box(1, 1, 1) | move(0, animate(0, 3, seconds=4), 0)\n");
    let x = |second: f64| scene.at(second).get_part("a").expect("the part").aabb().min.x + 0.5;

    assert_eq!(scene.timeline().expect("it moves").seconds, 4.0);
    for (second, expected) in [(0.0, 5.0), (1.0, 5.0), (1.5, 6.0), (2.0, 7.0), (4.0, 7.0)] {
        assert!((x(second) - expected).abs() < 1e-9, "{} at {second}", x(second));
    }
}

#[test]
fn the_camera_follows_what_moves() {
    let scene = scene("x = animate(0, 6, seconds=2)\na = box(1, 1, 1) | move(x, 0, 0)\ncamera(eye=(0, -9, 3), target=(x, 0, 0))\n");

    assert_eq!(scene.at(1.0).cameras()[0].target, Vec3::new(3.0, 0.0, 0.0));
    assert_eq!(scene.at(1.0).cameras()[0].eye, Vec3::new(0.0, -9.0, 3.0));
}

#[test]
fn the_answer_says_what_moves_and_where_the_loop_jumps() {
    let closed = output("turn = animate(0, 360, seconds=6)\nwheel = box(4, 1, 1) | rot(0, 0, turn)\nbase = box(9, 9, 1)\n");
    assert!(closed.contains("motion: 6 s, 1 part moves (wheel)"), "{closed}");
    assert!(!closed.contains("jump"), "{closed}");

    let open = output("door = box(4, 1, 1) | move(animate(0, 3, seconds=1.5), 0, 0)\n");
    assert!(open.contains("motion: 1.5 s, 1 part moves (door)"), "{open}");
    assert!(open.contains("door jumps 3"), "{open}");
}

#[test]
fn a_part_that_changes_its_shape_is_refused_with_its_line() {
    for post in ["union([box(8, 1, 1) | rot(0, 0, 60 * i + 20 * wide) for i in range(3)])", "box(4, 4, 1) | cut(cyl(wide, 3))", "box(4, 4, 1) | rot(0, 0, 20 * wide) | cut(cyl(1, 3) | move(1, 0, 0))", "cyl(1, 2, segs=8 + 4 * floor(wide))"] {
        let why = error(&format!("wide = animate(1, 1.5, seconds=1)\nbase = box(9, 9, 1)\npost = {post}\n").replace("1.5", "2"));

        assert!(why.starts_with("line 3: "), "{why}");
        assert!(why.contains("'post'") && why.contains("changes its shape") && why.contains("put move, rot and scale last"), "{why}");
    }
}

#[test]
fn an_error_in_the_middle_says_when() {
    let why = error("x = animate(0, 4, seconds=4)\na = box(1, 1, 1) | move(x, 0, 0)\nassert x < 2.5, \"too far\"\n");

    assert!(why.contains("line 3") && why.contains("too far"), "{why}");
    assert!(why.contains("at 2.5 s"), "{why}");
}

#[test]
fn values_without_a_meaning_are_refused_with_their_line() {
    for (call, says) in [
        ("animate(0, 1)", "seconds"),
        ("animate(0, 1, seconds=0)", "more than 0"),
        ("animate(0, 1, seconds=-2)", "more than 0"),
        ("animate(0, 1, seconds=100000)", "120"),
        ("animate(0, (1, 2, 3), seconds=1)", "point"),
        ("animate(0, 1, seconds=1, ease=\"bouncy\")", "in_out"),
        ("animate(keys=[(0, 1)])", "two"),
        ("animate(keys=[(0, 1), (2, 3), (1, 4)])", "order"),
        ("animate(keys=[(0, 1), (0, 4)])", "order"),
        ("animate(keys=[(-1, 1), (1, 4)])", "0"),
        ("animate(keys=[(0, 1), (900, 4)])", "120"),
        ("animate(keys=[(0, 1), (1, (4, 5, 6))])", "point"),
        ("animate(0, 1, seconds=1, keys=[(0, 1), (1, 4)])", "keys"),
    ] {
        let why = error(&format!("a = box(1, 1, 1)\nx = {call}\n"));
        assert!(why.starts_with("line 2: ") && why.contains(says), "{call} says: {why}");
    }
}

#[test]
fn a_script_with_its_own_animate_still_works() {
    let own = scene("def animate(a, b) = a + b\np = box(animate(1, 2), 1, 1)\n");
    assert_eq!(own.get_part("p").expect("the part").aabb().size().x, 3.0);
    assert!(own.timeline().is_none());

    let variable = scene("animate = 4\np = box(animate, 1, 1)\n");
    assert_eq!(variable.get_part("p").expect("the part").aabb().size().x, 4.0);
    assert!(variable.timeline().is_none());
}

#[test]
fn a_scene_without_animate_has_no_motion() {
    let still = scene("a = box(1, 1, 1)\n");
    assert!(still.timeline().is_none());
    assert!(!output("a = box(1, 1, 1)\n").contains("motion"));
}

#[test]
fn an_edit_in_a_session_moves_as_a_new_scene_does() {
    let moving = PISTON.replace("TIME", "animate(0, 360, seconds=6)");
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    session.run(&moving).expect("the piston works");
    for edit in [("R = 20", "R = 18"), ("ROD = 70", "ROD = 75"), ("seconds=6", "seconds=3")] {
        let script = moving.replace(edit.0, edit.1);
        session.run(&script).expect("the edit works");
        let new = scene(&script);
        assert_eq!(session.scene().timeline(), new.timeline(), "after {edit:?}");
        assert_eq!(tracks(session.scene()), tracks(&new), "after {edit:?}");
    }
    session.run("a = box(1, 1, 1)\n").expect("a still scene works");
    assert!(session.scene().timeline().is_none());
}

#[test]
fn a_later_script_keeps_what_moves_unless_it_makes_the_part_again() {
    let mut both = scene("a = box(1, 1, 1) | move(animate(0, 5, seconds=2), 0, 0)\nb = box(1, 1, 1) | move(0, animate(0, 5, seconds=2), 0)\n");
    eval_script(&mut both, Dialect::Pipe, "floor = box(9, 9, 1, at=(0, 0, -3))\nb = box(2, 2, 2)\n").expect("the second script works");

    let x = |name: &str, second: f64| both.at(second).get_part(name).expect("the part").aabb().max.x;
    assert!((x("a", 2.0) - 5.5).abs() < 1e-9);
    assert!((both.at(2.0).get_part("b").expect("the part").aabb().max.y - 1.0).abs() < 1e-9);

    both.undo().expect("there is something to undo");
    assert!((both.at(2.0).get_part("b").expect("the part").aabb().max.y - 5.5).abs() < 1e-9);
}

#[test]
fn a_colour_that_changes_with_time_is_said_and_not_lost_in_silence() {
    let said = output("t = animate(0, 1, seconds=1)\na = box(1, 1, 1) | mat(\"red\", color=(t, 0, 0)) | move(t, 0, 0)\n");
    assert!(said.contains("'a'") && said.contains("material") && said.contains("first moment"), "{said}");
}

#[test]
fn a_field_of_grass_that_stands_still_does_not_spend_the_budget_of_the_motion() {
    let scene = scene("turn = animate(0, 360, seconds=6)\ngrass = inst(box(0.1, 0.1, 1), at=[(i, 0, 0) for i in range(9000)], rot=[(0, 0, i) for i in range(9000)])\nsail = box(1, 1, 9) | rot(0, turn, 0)\n");

    assert_eq!(tracks(&scene).keys().collect::<Vec<_>>(), ["sail"]);
    assert_eq!(scene.at(1.0).total_instance_count(), 9000);
}

#[test]
fn a_part_or_a_copy_that_comes_and_goes_is_refused() {
    for (script, node) in [
        ("t = animate(0, 1, seconds=1)\na = box(1, 1, 1)\ninst(a, at=[(i, 0, 0) for i in range(3 + floor(t))], name=\"set\")\n", "'set'"),
        ("t = animate(0, 1, seconds=1)\na = box(1, 1, 1)\nb = box(1, 1, 1) if t < 0.5 else 3\n", "'b'"),
    ] {
        let why = error(script);
        assert!(why.starts_with("line 3: ") && why.contains(node), "{why}");
    }
}

#[test]
fn every_order_of_the_steps_at_the_end_of_a_line_gives_the_same_place() {
    let script = r#"
t = TIME
a = box(1, 2, 3) | rot(10 * t, 20, 0) | move(t, 0, 0) | mat("red", color=(0.7, 0.1, 0.1)) | smooth(30) | rot(0, 0, 30 * t)
b = box(1, 2, 3) | move(9, t, 0) | scale(1 + t) | rot(0, 0, 15 * t) | flat() | move(0, 0, t)
c = box(1, 2, 3) | rot(0, 0, 40) | cut(cyl(0.2, 9)) | move(-9, 0, t) | rot(0, 5 * t, 0)
d = a | move(0, 20, 0)
e = box(1, 2, 3) | rot(10 * t, 20, 0) | move(0, -20, 0)
f = box(1, 2, 3) | rot(10 * t, 20, 0)
"#;
    assert_moves(script, "animate(0, 1, seconds=1)", |second| format!("{second}"), &[0.0, 0.3, 0.7, 1.0]);
}

/// Where a part or a camera of `script` is along x at each second. `V` in the script is what `animate` says.
fn along_x(scene: &Scene, second: f64) -> f64 {
    let now = scene.at(second);
    let part = now.get_part("a").expect("the part").aabb();
    let at = 0.5 * (part.min.x + part.max.x);
    assert!((now.cameras()[0].eye.x - at).abs() < 1e-9, "the camera is at {} and the part at {at}", now.cameras()[0].eye.x);
    at
}

fn filmed(value: &str) -> Scene {
    scene(&format!("x = {value}\na = box(1, 1, 1) | move(x, 0, 0)\ncamera(eye=(x, -9, 3), target=(x, 0, 0))\n"))
}

#[test]
fn a_value_that_holds_stays_until_the_next_key_and_changes_there() {
    let scene = filmed("animate(keys=[(0, 1), (1.37, 6), (2.2, 2), (3, 2)], ease=\"hold\")");
    for (second, expected) in [(0.0, 1.0), (1.3, 1.0), (1.3667, 1.0), (1.3699, 1.0), (1.3701, 6.0), (1.4, 6.0), (2.1999, 6.0), (2.2001, 2.0), (3.0, 2.0)] {
        assert!((along_x(&scene, second) - expected).abs() < 1e-9, "{} at {second} s", along_x(&scene, second));
    }
    assert_eq!(scene.timeline().expect("it moves").cuts, [1.37, 2.2]);
}

/// Wherever the keys are between two moments of the engine.
#[test]
fn a_thirtieth_of_a_second_is_a_cut_and_a_twentieth_is_a_move() {
    for step in 0..20 {
        let first = 1.0 + f64::from(step) / 600.0;
        for (gap, is_cut) in [(0.0001, true), (0.01, true), (1.0 / 30.0, true), (0.05, false), (0.1, false)] {
            let second = first + gap;
            let scene = filmed(&format!("animate(keys=[(0, 0), ({first}, 0), ({second}, 6), (3, 6)])"));
            let cuts = scene.timeline().expect("it moves").cuts.clone();
            assert_eq!(cuts.len(), usize::from(is_cut), "{first} to {second}");
            assert_eq!(scene.timeline().expect("it moves").is_quick, gap == 0.05, "{first} to {second}");
            if is_cut {
                assert!((cuts[0] - second).abs() < 1e-5);
                for (at, expected) in [(first - 0.02, 0.0), (first, 0.0), (second - 1e-4, 0.0), (second + 1e-4, 6.0), (second + 0.02, 6.0)] {
                    assert!((along_x(&scene, at) - expected).abs() < 1e-9, "{} at {at} s, for a cut from {first} to {second}", along_x(&scene, at));
                }
            }
        }
    }
}

#[test]
fn what_moves_through_a_cut_does_not_stop() {
    let scene = scene("slow = animate(0, 3, seconds=3)\njump = animate(keys=[(0, 0), (1.415, 9)], ease=\"hold\")\na = box(1, 1, 1) | move(slow, 0, 0)\nb = box(1, 1, 1) | move(jump + slow, 0, 0)\n");
    for step in 0..300 {
        let second = f64::from(step) / 100.0 + 0.001;
        let now = scene.at(second);
        let x = |name: &str| now.get_part(name).expect("the part").aabb().min.x + 0.5;
        assert!((x("a") - second).abs() < 2e-5, "a is at {} at {second} s", x("a"));
        let expected = second + if second < 1.415 { 0.0 } else { 9.0 };
        assert!((x("b") - expected).abs() < 2e-5, "b is at {} at {second} s", x("b"));
    }
}

/// A path that somebody recorded has a key in every frame, and it is a move.
#[test]
fn keys_that_are_close_because_the_whole_path_has_many_are_no_cut() {
    let keys = |rate: f64| (0..60).map(|key| format!("({}, {})", f64::from(key) / rate, (f64::from(key) / 9.0).sin())).collect::<Vec<_>>().join(", ");
    for rate in [30.0, 60.0] {
        assert!(filmed(&format!("animate(keys=[{}])", keys(rate))).timeline().expect("it moves").cuts.is_empty(), "{rate} keys in a second");
    }
    let steady = filmed("animate(keys=[(0, 0), (1, 10), (1.02, 10.2), (2, 20)])");
    assert!(steady.timeline().expect("it moves").cuts.is_empty());
}

#[test]
fn a_cut_on_the_last_key_shows_only_at_the_end() {
    for script in ["animate(keys=[(0, 0), (3, 6)], ease=\"hold\")", "animate(keys=[(0, 0), (2.99, 0), (3, 6)])"] {
        let scene = filmed(script);
        for second in [0.0, 2.95, 2.98, 2.9999] {
            assert!(along_x(&scene, second).abs() < 1e-9, "{} at {second} s", along_x(&scene, second));
        }
        assert!((along_x(&scene, 3.0) - 6.0).abs() < 1e-9);
    }
}

#[test]
fn a_later_script_with_other_cuts_keeps_the_ones_of_what_already_moved() {
    let mut both = scene("a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1.37, 6), (3, 6)], ease=\"hold\"), 0, 0)");
    eval_script(&mut both, Dialect::Pipe, "b = box(1, 1, 1) | move(0, animate(keys=[(0, 0), (0.55, 4), (2, 4)], ease=\"hold\"), 0)").expect("the second script works");
    for (second, a, b) in [(0.5499, 0.0, 0.0), (0.5501, 0.0, 4.0), (1.3699, 0.0, 4.0), (1.3701, 6.0, 4.0), (3.0, 6.0, 4.0)] {
        let now = both.at(second);
        let (x, y) = (now.get_part("a").expect("a").aabb().min.x + 0.5, now.get_part("b").expect("b").aabb().min.y + 0.5);
        assert!((x - a).abs() < 1e-6 && (y - b).abs() < 1e-6, "a is at {x} and b at {y} at {second} s");
    }
}

#[test]
fn a_key_says_how_its_value_goes_to_the_next_one() {
    let scene = filmed("animate(keys=[(0, 0), (1, 8, \"in\"), (2, 0), (3, 4, \"hold\"), (4, 9)])");
    for (second, value) in [(0.5, 4.0), (1.5, 6.0), (2.5, 2.0), (3.0, 4.0), (3.9, 4.0), (4.0, 9.0)] {
        assert!((along_x(&scene, second) - value).abs() < 1e-9, "{} at {second} s", along_x(&scene, second));
    }
    assert_eq!(scene.timeline().expect("it moves").cuts, [4.0]);
}

#[test]
fn the_word_of_a_key_wins_over_the_ease_of_all() {
    let scene = filmed("animate(keys=[(0, 0), (1, 8, \"linear\"), (2, 0)], ease=\"hold\")");
    for (second, value) in [(0.9, 0.0), (1.0, 8.0), (1.5, 4.0), (2.0, 0.0)] {
        assert!((along_x(&scene, second) - value).abs() < 1e-9, "{} at {second} s", along_x(&scene, second));
    }
    assert_eq!(scene.timeline().expect("it moves").cuts, [1.0]);
}

#[test]
fn a_word_in_each_key_is_the_same_as_one_for_all() {
    for ease in ["linear", "in", "out", "in_out", "hold"] {
        // Nothing comes after the last key, so its word changes nothing.
        let each = filmed(&format!("animate(keys=[(0, 1, \"{ease}\"), (1.37, 6, \"{ease}\"), (2, 2, \"in\")])"));
        let all = filmed(&format!("animate(keys=[(0, 1), (1.37, 6), (2, 2)], ease=\"{ease}\")"));
        assert_eq!(tracks(&each), tracks(&all), "{ease}");
        assert_eq!(each.timeline().expect("it moves").cuts, all.timeline().expect("it moves").cuts, "{ease}");
    }
}

#[test]
fn a_wrong_word_in_a_key_is_refused_wherever_it_is() {
    for keys in ["(0, 0, \"jump\"), (1, 5)", "(0, 0), (1, 5, \"jump\")"] {
        let said = error(&format!("a = box(1, 1, 1) | move(animate(keys=[{keys}]), 0, 0)"));
        assert!(said.contains("\"in_out\"") && said.contains("\"jump\""), "{said}");
    }
    for keys in ["(0, 0, 3), (1, 5)", "(0, 0, \"in\", 1), (1, 5)", "(0), (1, 5)"] {
        error(&format!("a = box(1, 1, 1) | move(animate(keys=[{keys}]), 0, 0)"));
    }
}

#[test]
fn a_wrong_ease_says_every_ease_that_there_is() {
    let said = error("a = box(1, 1, 1) | move(animate(0, 1, seconds=1, ease=\"jump\"), 0, 0)");
    for ease in ["linear", "in", "out", "in_out", "hold"] {
        assert!(said.contains(&format!("\"{ease}\"")), "{said}");
    }
}
