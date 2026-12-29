//! A value inside a line that moves, when time changes nothing in the value itself.
//!
//! The right scene at each moment is the one of the same script with the number of that moment written in
//! place of `animate(...)`. Nothing of the motion is in that scene, so nothing can be kept in it.

use alchemesh_core::math::Vec3;
use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script, Dialect};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|why| panic!("{why}\n{script}"));
    scene
}

fn error(script: &str) -> String {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).expect_err("the script is refused")
}

fn corners(scene: &Scene) -> BTreeMap<String, Vec<Vec3>> {
    scene.posed().placed_nodes().map(|node| (node.name.to_string(), node.world_mesh().verts.clone())).collect()
}

fn distance(a: &Scene, b: &Scene) -> f64 {
    let (a, b) = (corners(a), corners(b));
    assert_eq!(a.keys().collect::<Vec<_>>(), b.keys().collect::<Vec<_>>());
    let pairs = a.iter().flat_map(|(name, corners)| corners.iter().zip(&b[name]));
    pairs.map(|(a, b)| (*a - *b).len()).fold(0.0, f64::max)
}

const SECONDS: [f64; 5] = [0.0, 0.5, 1.0, 1.5, 2.0];

/// `script` has `TIME`, which goes from 0 to 2 in 2 seconds.
fn assert_right_at_every_moment(script: &str) {
    let moving = scene(&script.replace("TIME", "animate(0, 2, seconds=2, ease=\"linear\")"));
    let mut farthest: f64 = 0.0;
    for second in SECONDS {
        let expected = scene(&script.replace("TIME", &format!("{second:?}")));
        let far = distance(&moving.at(second), &expected);
        assert!(far < 1e-7, "at {second} s a corner is {far} away\n{script}");
        farthest = farthest.max(distance(&moving.at(0.0), &expected));
    }
    assert!(farthest > 0.1, "nothing moves in this test\n{script}");
}

#[test]
fn a_value_that_follows_time_in_any_way_is_calculated_at_every_moment() {
    for script in [
        // Through another name, a function, a function given as a value, and a default of a function
        "t = TIME\n_u = t * 2\na = box(1, 1, 1) | move(sum([_u for i in range(3)]), 0, 0)",
        "t = TIME\ndef far(n) = [n * t for i in range(2)]\na = box(1, 1, 1) | move(far(3)[1], 0, 0)",
        "def far(n) = n * TIME\ndef twice(n) = [far(n), far(n)]\na = box(1, 1, 1) | move(twice(2)[0], 0, 0)",
        "t = TIME\ndef far(n, by=t) = [n * by]\na = box(1, 1, 1) | move(far(2)[0], 0, 0)",
        // The time is an argument, or a value of the loop around
        "t = TIME\ndef twice(n) = sum([n for i in range(2)])\na = box(1, 1, 1) | move(twice(t), 0, 0)",
        "a = box(1, 1, 1) | move(sum([sum([v * i for i in range(3)]) for v in [TIME, 1]]), 0, 0)",
        // The name is first still and then moves
        "_n = 1\na = box(1, 1, 1) | move(sum([_n, TIME]), 0, 0)\n_n = TIME\nb = box(1, 1, 1) | move(sum([_n for i in range(2)]), 5, TIME)",
    ] {
        assert_right_at_every_moment(script);
    }
}

#[test]
fn a_still_value_of_a_function_or_a_loop_is_the_one_of_its_own_turn() {
    for script in [
        "def row(n) = sum([n * i for i in range(4)])\na = box(1, 1, 1) | move(row(1) + TIME, row(2), row(3))",
        "a = union([box(1, 1, 1) | move(sum([k for i in range(3)]), 0, 0) for k in range(3)]) | move(0, TIME, 0)",
        // The name says something still first, and something else afterwards
        "_n = 1\na = box(1, 1, 1) | move(max(_n, 0), TIME, 0)\n_n = 4\nb = box(1, 1, 1) | move(max(_n, 0), TIME, 0)",
    ] {
        assert_right_at_every_moment(script);
    }
}

#[test]
fn a_size_read_from_a_part_that_moved_is_read_at_every_moment() {
    for script in [
        "a = box(1, 1, 1) | move(TIME, 0, 0)\nb = box(1, 1, 1) | move(max(size_x(a | add(box(1, 1, 1))), 0), 3, TIME)",
        "a = box(1, 1, 1) | move(TIME, 0, 0)\nb = box(1, 1, 1) | move(max(size_x(union([a, box(1, 1, 1, at=(-9, 0, 0))])), 0), 3, TIME)",
        "box(1, 1, 1) | move(TIME, 0, 0)\nb = box(1, 1, 1) | move(size_x(union([result, box(1, 1, 1, at=(-9, 0, 0))])), 3, 0)",
        "box(1, 1, 1) | scale(1 + TIME)\nb = box(1, 1, 1) | move(size_x(result), 3, TIME)",
        "a = box(1, 1, 1) | scale(1 + TIME)\nb = box(1, 1, 1) | move(size_x(a), 3, TIME)",
    ] {
        assert_right_at_every_moment(script);
    }
}

#[test]
fn a_condition_gives_the_value_of_the_branch_of_each_moment() {
    assert_right_at_every_moment(
        "t = TIME\na = box(1, 1, 1) | move(max(1, 2) if t < 0.7 else max(5, 6) if t < 1.2 else max(9, 8), t, 0)",
    );
}

#[test]
fn a_kept_value_does_not_stay_for_the_next_script_of_a_session() {
    let script = "n = 3\na = box(1, 1, 1) | move(sum([n for i in range(3)]), animate(0, 2, seconds=2), 0)\n";
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    for n in ["n = 3", "n = 5", "n = 3"] {
        let script = script.replace("n = 3", n);
        session.run(&script).expect("the script works");
        for second in SECONDS {
            assert_eq!(corners(&session.scene().at(second)), corners(&scene(&script).at(second)), "{n} at {second} s");
        }
    }
}

/// The best of three, because other tests run at the same time.
fn time(script: &str) -> Duration {
    let once = |_| {
        let start = Instant::now();
        scene(script);
        start.elapsed()
    };
    (0..3).map(once).min().expect("three times")
}

#[test]
fn a_long_list_costs_the_same_inside_the_line_that_moves_as_on_its_own_line() {
    let path = "[(i / 100, sum([sin(i * k) for k in range(8)])) for i in range(400)]";
    let inside = format!("a = box(1, 1, 1) | move(animate(keys={path}, ease=\"linear\"), 0, 0)");
    let outside = format!("_keys = {path}\na = box(1, 1, 1) | move(animate(keys=_keys, ease=\"linear\"), 0, 0)");
    assert_eq!(corners(&scene(&inside).at(1.5)), corners(&scene(&outside).at(1.5)));
    let (inside, outside) = (time(&inside), time(&outside));
    assert!(inside < outside * 3, "{inside:?} inside, {outside:?} on its own line");
}

#[test]
fn a_kept_value_still_counts_in_the_work_budget() {
    let script = "_big = [0 for i in range(200000)]\na = box(1, 1, 1) | move(sum(_big) + animate(0, 2, seconds=20), 0, 0)";
    let why = error(script);
    // Where the engine stopped before it kept any value of a line that moves
    assert!(why.starts_with("line 2: the script needs more than its work budget of 80000000 units"), "{why}");
    assert!(why.ends_with("(at 13.2 s of the motion)"), "{why}");
}

#[test]
fn a_mesh_that_is_made_once_is_counted_once() {
    // A moment gets the mesh of the moment before, and pays only for reading it.
    let script = "_ball = icosphere(1, subdiv=5)\na = box(1, 1, 1) | move(size_x(union([_ball])) + TIME, 0, 0)";
    let moving = scene(&script.replace("TIME", "animate(0, 2, seconds=15, ease=\"linear\")"));
    assert!(distance(&moving.at(7.5), &scene(&script.replace("TIME", "1"))) < 1e-7);
}

#[test]
fn more_still_values_than_the_memory_takes_are_all_right() {
    let long = |from: usize| format!("sum([({from} + i) / 100000 for i in range(150000)]) / 100000");
    let lists: Vec<_> = (0..5).map(|n| format!("[{} for k in range(1)][0]", long(n))).collect();
    let script = format!("a = box(1, 1, 1) | move({} + TIME, 0, 0)", lists.join(" + "));
    let moving = scene(&script.replace("TIME", "animate(0, 2, seconds=0.1, ease=\"linear\")"));
    for (second, value) in [(0.0, "0"), (0.05, "1"), (0.1, "2")] {
        assert!(distance(&moving.at(second), &scene(&script.replace("TIME", value))) < 1e-7);
    }
}
