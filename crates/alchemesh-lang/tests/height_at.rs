//! `height_at(land, x, y)`: how high a part is at a point, so that something can stand on it.
//! The heights come from the shapes: a plane, the steps of a stair and a ball.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn run(script: &str) -> Result<Scene, String> {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).map(|_| scene)
}

fn number(script: &str) -> f64 {
    let scene = run(script).expect("a script");
    let (_, number) = scene.scalars().iter().find(|(name, _)| *name == "h").expect("a number h");
    *number
}

/// From z = 0 at x = -2 to z = 1 at x = 2, and the same for every y.
const RAMP: &str = "land = heightfield([[0, 1], [0, 1]], cell=4)\n";

#[test]
fn the_height_of_a_plane_a_stair_and_a_ball_is_the_one_of_their_formula() {
    for (script, height) in [
        (format!("{RAMP}h = height_at(land, 1, 0.5)"), 0.75),
        (format!("{RAMP}h = height_at(land, -2, -2)"), 0.0),
        (format!("{RAMP}h = height_at(part=land, y=1.9, x=0.4)"), 0.6),
        // On the edge of a step, a foot is on the higher one.
        ("land = union([box(1, 2, 0.17*(i + 1), at=(i, 0, 0), z0=0) for i in range(4)])\nh = height_at(land, 2.2, 0.3)".to_string(), 0.51),
        ("land = union([box(1, 2, 0.17*(i + 1), at=(i, 0, 0), z0=0) for i in range(4)])\nh = height_at(land, 1.5, 0.3)".to_string(), 0.51),
        // The top of a table, and not the floor under it.
        ("land = box(2, 2, 0.1, z0=0.7) | add(box(3, 3, 0.1, z0=0))\nh = height_at(land, 0.5, 0.5)".to_string(), 0.8),
        ("land = box(2, 2, 0.1, z0=0.7) | add(box(3, 3, 0.1, z0=0))\nh = height_at(land, 1.2, 0)".to_string(), 0.1),
        ("units(\"cm\")\nland = box(200, 200, 40, z0=0) | rot(0, -30, 0)\nh = height_at(land, 20, 0) - height_at(land, 0, 0)".to_string(), 20.0 * 30.0_f64.to_radians().tan()),
    ] {
        let found = number(&script);
        assert!((found - height).abs() < 1e-9, "{script}: {found} and not {height}");
    }
    // The flat sides of this ball are at most 0.002 inside of it.
    let ball = number("land = sphere(1, segs=128, rings=64)\nh = height_at(land, 0.3, 0.4)");
    assert!((ball - 0.75_f64.sqrt()).abs() < 2e-3, "{ball}");
}

#[test]
fn every_tree_of_a_forest_stands_on_the_hill() {
    let scene = run(&format!(
        "{RAMP}def tx(i) = 3.8*rand(i, 1) - 1.9\ndef ty(i) = 3.8*rand(i, 2) - 1.9\ntree = cone(0.1, 0, 1, z0=0)\n\
         forest = inst(tree, at=[(tx(i), ty(i), height_at(land, tx(i), ty(i))) for i in range(20)])\nlamp = box(0.1, 0.1, 2, z0=0) | move(1, 1, height_at(land, 1, 1))"
    ))
    .expect("a forest");
    let names: Vec<_> = scene.placed_nodes().map(|node| node.name.to_string()).collect();
    let copies: Vec<_> = scene.placed_nodes().filter(|node| !["land", "lamp", "tree"].contains(&node.name)).map(|node| node.trs.translation).collect();
    assert_eq!(copies.len(), 20, "{names:?}");
    for [x, _, z] in copies {
        assert!((z - (x + 2.0) / 4.0).abs() < 1e-9, "a tree at x = {x} stands at {z}");
    }
    assert!((scene.get_invariants("lamp").expect("a lamp").bbox_min[2] - 0.75).abs() < 1e-9);
}

#[test]
fn a_thing_that_moves_follows_the_ground() {
    let scene = run(&format!("{RAMP}x = animate(-2, 2, seconds=2)\nball = sphere(0.1) | move(x, 0, height_at(land, x, 0))")).expect("a ball that rolls");
    for (second, height) in [(0.0, 0.0), (1.0, 0.5), (1.5, 0.75)] {
        let now = scene.at(second);
        let ball = now.get_invariants("ball").expect("a ball");
        let middle = 0.5 * (ball.bbox_min[2] + ball.bbox_max[2]);
        assert!((middle - height).abs() < 1e-6, "at {second} s it is at {middle}");
    }
}

#[test]
fn a_point_beside_the_part_says_where_the_part_is() {
    let error = run(&format!("{RAMP}h = height_at(land, 3, 0.5)")).expect_err("nothing is there");
    for words in ["line 2", "(3, 0.5)", "x from -2 to 2", "y from -2 to 2"] {
        assert!(error.contains(words), "no {words} in {error}");
    }
    let hole = run("land = box(2, 2, 0.1) | cut(cyl(0.5, 1))\nh = height_at(land, 0, 0)").expect_err("a hole");
    assert!(hole.contains("(0, 0)") && hole.contains("hole"), "{hole}");
    assert!(run("land = box(2, 2, 0.1)\nh = height_at(land)").is_err());
    assert!(run("h = height_at(3, 0, 0)").is_err());
}

#[test]
fn a_line_that_only_measures_answers_with_the_number() {
    let answer = |line: &str| {
        let text = eval_script(&mut Scene::new(), Dialect::Pipe, &format!("{RAMP}{line}")).expect("a measure").text;
        text.lines().filter_map(|line| line.strip_prefix("query: ")).map(str::to_string).collect::<Vec<_>>()
    };
    assert_eq!(answer("height_at(land, 1, 0.5)"), ["height_at(land, 1, 0.5) = 0.75"]);
    assert_eq!(answer("size_x(land)"), ["size_x(land) = 4"]);
    // This one has more to say than its number.
    assert_eq!(answer("clearance(land, box(1, 1, 1, z0=3))").len(), 1);
    assert!(answer("h = height_at(land, 1, 0.5)").is_empty());
}

#[test]
fn a_script_with_a_function_of_the_same_name_stays_the_same() {
    assert_eq!(number("def height_at(x, y) = 10*x + y\nh = height_at(1, 2)"), 12.0);
}
