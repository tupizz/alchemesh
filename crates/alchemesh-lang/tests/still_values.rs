//! What reads a part that moves follows it.
//!
//! The right scene at each moment is the one of the same script with the number of that moment written in
//! place of `animate(...)`.

use alchemesh_core::math::Vec3;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use std::collections::BTreeMap;

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|why| panic!("{why}\n{script}"));
    scene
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
