//! `inst(...) | move(...)`, `| rot(...)` and `| scale(...)` change a whole set of copies, as they change a part.

use alchemesh_core::math::Vec3;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

const PLACES: &str = "at=[(3, 0, 0), (0, 5, 1), (-2, 1, 4)], rot=[(0, 0, 30), (10, 20, 30), (0, 90, 0)]";

fn run(script: &str) -> Result<Scene, String> {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).map(|_| scene)
}

fn corners(script: &str) -> Vec<Vec3> {
    let scene = run(script).unwrap_or_else(|error| panic!("{error}\n{script}"));
    (0..3).flat_map(|copy| scene.resolve_instance_mesh(&format!("legs_{copy}")).expect("a copy").verts.to_vec()).collect()
}

/// The copies end where each of their corners would, one by one.
#[test]
fn a_set_moves_turns_and_grows_as_one() {
    let turned = |p: Vec3| Vec3::new(-p.y, p.x, p.z);
    type Goes<'a> = &'a dyn Fn(Vec3) -> Vec3;
    let cases: [(&str, &str, Goes); 7] = [
        ("scale=[(1, 2, 3), (0.5, 0.5, 0.5), (1, 1, 2)]", "move(1, 2, 3)", &|p| p + Vec3::new(1.0, 2.0, 3.0)),
        ("scale=2", "move((1, 2, 3))", &|p| p + Vec3::new(1.0, 2.0, 3.0)),
        ("scale=[(1, 2, 3), (0.5, 0.5, 0.5), (1, 1, 2)]", "rot(0, 0, 90)", &turned),
        ("scale=[(1, 2, 3), (0.5, 0.5, 0.5), (1, 1, 2)]", "scale(3)", &|p| p * 3.0),
        ("", "rot(0, 0, 90) | move(1, 0, 0) | scale(2)", &|p| (turned(p) + Vec3::new(1.0, 0.0, 0.0)) * 2.0),
        ("", "rot(0, 0, 360)", &|p| p),
        ("", "move(0, 0, 0)", &|p| p),
    ];
    for (sizes, steps, place) in cases {
        let copies = format!("_leg = box(1, 2, 3, at=(0.5, 0, 0))\ninst(_leg, {PLACES}, {sizes}, name=\"legs\")").replace(", ,", ",");
        let expected: Vec<Vec3> = corners(&copies).into_iter().map(place).collect();
        for (made, wanted) in corners(&format!("{copies} | {steps}")).iter().zip(&expected) {
            assert!((*made - *wanted).len() < 1e-9, "{made:?} is not {wanted:?} after {steps}");
        }
    }
}

/// A size that is not the same in every axis would lean a copy that is turned, and a node of a file cannot lean.
#[test]
fn a_size_that_would_lean_a_copy_is_refused() {
    let straight = "_leg = box(1, 1, 1)\ninst(_leg, at=[(3, 0, 0), (0, 5, 1), (-2, 1, 4)], rot=[(0, 0, 0), (0, 0, 90), (0, 180, 0)], scale=[(1, 2, 3)], name=\"legs\")";
    for (made, old) in corners(&format!("{straight} | scale(2, 1, 0.5)")).iter().zip(corners(straight)) {
        assert!((*made - Vec3::new(old.x * 2.0, old.y, old.z * 0.5)).len() < 1e-9, "{made:?} from {old:?}");
    }
    // A lean of a hundredth of a degree counts too, and a tiny copy is not a lean.
    assert!(run("_leg = box(1, 1, 1)\ninst(_leg, at=[(1, 0, 0)], rot=(0, 0, 0.01)) | scale(2, 1, 1)").is_err());
    run("_leg = box(1, 1, 1)\ninst(_leg, at=[(1, 0, 0)], scale=0.00001) | scale(2, 1, 1)").expect("a tiny copy");
    let error = run(&format!("_leg = box(1, 1, 1)\ninst(_leg, {PLACES}) | scale(2, 1, 1)")).expect_err("a copy leans");
    assert!(error.contains("line 2") && error.contains("leg_0") && error.contains("same size in every axis"), "{error}");
    for wrong in ["scale(0)", "scale(-1)", "scale()", "move(1, 2, 3, 4)", "move(at=(1, 0, 0))", "rot(x)"] {
        assert!(run(&format!("_leg = box(1, 1, 1)\ninst(_leg, at=[(1, 0, 0)]) | {wrong}")).is_err(), "{wrong}");
    }
}

#[test]
fn the_number_of_copies_is_still_the_value() {
    let scene = run("_leg = box(1, 1, 1)\n\
        def row(part, y) = inst(part, at=[(i, y, 0) for i in range(4)], name=\"row_\" + str(y))\n\
        count = inst(_leg, at=[(1, 0, 0), (2, 0, 0)], name=\"legs\") | move(0, 0, 5)\n\
        assert count == 2\nmore = row(_leg, 3) | move(0, 0, 1) | rot(0, 0, 90)\nassert more == 4\n".replace("\"row_\" + str(y)", "\"row_\" + y").as_str())
        .expect("a script");
    let bounds = scene.resolve_instance_mesh("row_3_0").expect("a copy").aabb();
    assert!((bounds.center() - Vec3::new(-3.0, 0.0, 1.0)).len() < 1e-9, "{bounds:?}");
}

#[test]
fn other_steps_and_other_numbers_say_what_to_do() {
    let error = run("_leg = box(1, 1, 1)\ninst(_leg, at=[(1, 0, 0)]) | color(1, 0, 0)").expect_err("no colour for a set");
    assert!(error.contains("line 2") && error.contains("inst(part | color(...), at=..., name=\"leg\")"), "{error}");
    // The advice, for two sets of the same part: each one keeps its name.
    let scene = run("_leg = box(1, 1, 1)\ninst(_leg | color(1, 0, 0), at=[(1, 0, 0)], name=\"leg\")\ninst(_leg | color(0, 1, 0), at=[(5, 0, 0)], name=\"arm\")")
        .expect("two painted sets");
    assert_eq!([scene.copies("leg").len(), scene.copies("arm").len()], [1, 1]);
    for number in ["5 | move(1, 0, 0)", "a = 1\nb = a | move(1, 0, 0)", "(inst(_leg, at=[(9, 0, 0)], name=\"c\") + 1) | move(1, 0, 0)"] {
        let error = run(&format!("_leg = box(1, 1, 1)\nn = inst(_leg, at=[(1, 0, 0)])\n{number}")).expect_err("a number has no place");
        assert!(error.contains("expected mesh"), "{error}");
    }
}

/// The variable of a set has the number of its copies. The error says where the step goes, and it works there.
#[test]
fn a_step_on_the_variable_of_a_set_says_where_it_goes() {
    let start = "_leg = box(1, 1, 1)\nlegs = inst(_leg, at=[(1, 0, 0), (2, 0, 0)])";
    for step in ["\nlegs | move(1, 0, 0)", "\nmove(legs, 1, 0, 0)", "\nmove(inst(_leg, at=[(1, 0, 0)], name=\"b\"), 1, 0, 0)", "\nx = legs | color(1, 0, 0)"] {
        let error = run(&format!("{start}{step}")).expect_err("a number has no place");
        assert!(error.contains("line 3") && error.contains("inst(part, at=...) | move(...)"), "{step}: {error}");
    }
    let scene = run(&format!("{start} | move(1, 0, 0)")).expect("the step on the line of the call");
    assert_eq!(scene.copies("leg").iter().map(|copy| copy.trs.translation[0]).collect::<Vec<_>>(), [2.0, 3.0]);
}

/// Each step places every copy again, so it counts as work, as it does for a part.
#[test]
fn a_step_costs_what_its_copies_cost() {
    let steps = |count: usize| format!("_leg = box(1, 1, 1)\ninst(_leg, at=[(i, 0, 0) for i in range(20000)]){}", " | move(1, 0, 0)".repeat(count));
    run(&steps(20)).expect("some steps");
    let error = run(&steps(4100)).expect_err("82 million copies");
    assert!(error.contains("line 2") && error.contains("work budget"), "{error}");
}

#[test]
fn a_step_that_leaves_no_finite_place_is_refused() {
    let start = "_leg = box(1, 1, 1)\ninst(_leg, at=[(1e308, 0, 0)])";
    for step in ["move(1e308, 0, 0)", "scale(10)", "move(1, 0, 0) | scale(1, 10, 10) | scale(10)"] {
        let error = run(&format!("{start} | {step}")).expect_err("no such place");
        assert!(error.contains("line 2") && error.contains("'leg' would be at a place that is not a finite number"), "{step}: {error}");
    }
}

/// Only the value of `inst(...)` itself stands for the set. Every other number is a number, also when it is
/// as large as the count.
#[test]
fn a_function_gets_the_number_of_copies() {
    let start = "_leg = cyl(0.05, 0.7)\ndef top(n) = box(1.2, 0.3 * n, 0.05)\ndef two(n) = n\ndef row() = inst(_leg, at=[(0, 0, 0), (1, 0, 0)])\n";
    for table in [
        "inst(_leg, at=[(0, 0, 0), (1, 0, 0)]) | top()",
        "inst(_leg, at=[(0, 0, 0), (1, 0, 0)]) * 1 | top()",
        "(2 if inst(_leg, at=[(0, 0, 0), (1, 0, 0)]) > 1 else 5) | top()",
        "inst(_leg, at=[(0, 0, 0), (1, 0, 0)]) | two() | top()",
        "inst(_leg, at=[(0, 0, 0), (1, 0, 0)]) | move(0, 0, 1) | top()",
        "row() | top()",
    ] {
        let scene = run(&format!("{start}table = {table}")).unwrap_or_else(|error| panic!("{error}\n{table}"));
        let size = scene.get_part("table").expect("a table").aabb().size();
        assert!((size.y - 0.6).abs() < 1e-9 && scene.copies("leg").len() == 2, "{table}: {size:?}");
    }
    for number in ["inst(_leg, at=[(0, 0, 0)]) * 1", "max(inst(_leg, at=[(0, 0, 0)]), 1)", "[inst(_leg, at=[(0, 0, 0)])][0]", "two(row())"] {
        let error = run(&format!("{start}{number} | move(1, 0, 0)")).expect_err("a number has no place");
        assert!(error.contains("expected mesh"), "{number}: {error}");
    }
    // The set that the value is, and not the one that was made on the way to it.
    let scene = run(&format!("{start}inst(_leg, at=[(i, 0, 0) for i in range(row())], name=\"far\") | move(0, 9, 0)")).expect("two sets");
    assert!(scene.copies("leg").iter().all(|copy| copy.trs.translation[1] == 0.0));
    assert!(scene.copies("far").iter().all(|copy| copy.trs.translation[1] == 9.0));
}

#[test]
fn a_script_can_include_another_in_the_expression_that_makes_a_set() {
    let start = "_leg = box(1, 1, 1)\ndef two(a, b) = a\n";
    for line in [
        "x = [inst(_leg, at=[(0, 0, 0), (3, 0, 0)]), include(\"lib.alchemesh\")]",
        "x = two(inst(_leg, at=[(0, 0, 0), (3, 0, 0)]), include(\"lib.alchemesh\"))",
        "x = inst(_leg, at=[(0, 0, 0), (3, 0, 0)]) | two(include(\"lib.alchemesh\"))",
        "x = include(\"lib.alchemesh\") and inst(_leg, at=[(0, 0, 0), (3, 0, 0)])",
    ] {
        let mut scene = Scene::new();
        scene.insert_asset("lib.alchemesh", b"base = box(9, 9, 0.2)\ninst(base, at=[(0, 0, 5)], name=\"lid\")\n".to_vec());
        eval_script(&mut scene, Dialect::Pipe, &format!("{start}{line}")).unwrap_or_else(|error| panic!("{error}\n{line}"));
        assert_eq!([scene.copies("leg").len(), scene.copies("lid").len()], [2, 1], "{line}");
        assert!(scene.get_part("base").is_ok(), "{line}");
    }
    let mut scene = Scene::new();
    scene.insert_asset("lib.alchemesh", b"_a = box(1, 1, 1)\ninst(_a, at=[(0, 0, 5)])\n".to_vec());
    let error = eval_script(&mut scene, Dialect::Pipe, "include(\"lib.alchemesh\") | move(1, 0, 0)").expect_err("a file has no place");
    assert!(error.contains("expected mesh"), "{error}");
}

/// What the error says to write is written, and it works.
#[test]
fn a_group_goes_into_the_call() {
    let start = "_leg = box(1, 1, 1)\ninst(_leg, at=[(1, 0, 0)]";
    let error = run(&format!("{start}) | group(\"legs\")")).expect_err("a set has no step for a group");
    assert!(error.contains("line 2") && error.contains("inst(part, at=..., group=\"legs\")"), "{error}");
    let scene = run(&format!("{start}, group=\"legs\")")).expect("a group");
    assert!(scene.placed_nodes().any(|node| node.name == "leg" && node.group == Some("legs")));
}

#[test]
fn a_step_that_is_not_there_is_named_with_the_one_that_is_near() {
    let error = run("_leg = box(1, 1, 1)\ninst(_leg, at=[(1, 0, 0)]) | mov(1, 0, 0)").expect_err("no such step");
    assert!(error.contains("line 2") && error.contains("unknown pipeline op 'mov'") && error.contains("did you mean 'move'"), "{error}");
}

#[test]
fn a_size_that_is_refused_says_why() {
    let start = "_leg = box(1, 1, 1)\ninst(_leg, at=[(1, 2, 4)])";
    for mirror in ["scale(-1)", "scale(-1, 1, 1)", "scale(2, 3, -1)"] {
        let error = run(&format!("{start} | {mirror}")).expect_err("a copy is no mirror");
        assert!(error.contains("mirror") && !error.contains("is turned"), "{mirror}: {error}");
    }
    // Two mirrors are a turn, and a size can be tiny in one direction.
    for (size, [x, y, z]) in [("-1, -1, 1", [-1.0, -1.0, 1.0]), ("0.0001, 0.0001, 0.00005", [1e-4, 1e-4, 5e-5]), ("1, 0.0000001, 0.0000001", [1.0, 1e-7, 1e-7])] {
        let scene = run(&format!("{start} | scale({size})")).unwrap_or_else(|error| panic!("{size}: {error}"));
        let size = scene.resolve_instance_mesh("leg").expect("a copy").aabb();
        let wanted = Vec3::new(x, 2.0 * y, 4.0 * z);
        let sides = Vec3::new(x.abs(), y.abs(), z.abs());
        assert!((size.center() - wanted).len() < 1e-9 && (size.size() - sides).len() < 1e-9, "{size:?}");
    }
}

/// The engine writes the place of a copy with 32 bits, and JSON has 64: 0.3 must not come out as 0.30000001192092896.
#[test]
fn a_file_has_the_numbers_of_a_copy_as_somebody_wrote_them() {
    let nodes = |script: &str| -> Vec<serde_json::Value> {
        let glb = run(script).expect(script).export_scene_glb_bytes(true).expect("a GLB");
        let end = 20 + u32::from_le_bytes(glb[12..16].try_into().expect("a length")) as usize;
        let doc: serde_json::Value = serde_json::from_slice(&glb[20..end]).expect("the JSON of a GLB");
        doc["nodes"].as_array().expect("nodes").clone()
    };
    for hundredths in 1..100 {
        let [x, y, z, size] = [0, 100, 1200, 200].map(|more| f64::from(hundredths + more) / 100.0);
        // In metres, and in the millimetres that a file turns into metres. In a GLB, Y is up.
        for (unit, by) in [("m", 1.0), ("mm", 1000.0)] {
            let script = format!("units(\"{unit}\")\n_leg = box({by}, {by}, {by})\ninst(_leg, at=[({}, {}, {})], scale={size}, name=\"leg\")", x * by, -y * by, z * by);
            let node = &nodes(&script)[0];
            assert_eq!((&node["translation"], &node["scale"]), (&serde_json::json!([x, z, y]), &serde_json::json!([size, size, size])), "{script}");
        }
    }
    // A quarter of a turn is half of the square root of 2, in as many digits as 32 bits have.
    let turned = &nodes("_leg = box(1, 1, 1)\ninst(_leg, at=[(3, 0, 0)], rot=(0, 0, 90), name=\"leg\")")[0]["rotation"];
    for number in [&turned[1], &turned[3]] {
        assert!((number.as_f64().expect("a number") - 0.5f64.sqrt()).abs() < 1e-7 && number.to_string().len() <= 10, "{number}");
    }
    // The group of a set has a place too.
    let grouped = nodes("_leg = box(1, 1, 1)\ninst(_leg, at=[(0.4, 0.6, 0.8)], name=\"leg\")\ngroup(\"legs\", \"leg\", pivot=(0.1, -0.2, 0.3))");
    let group = grouped.iter().find(|node| node["name"] == "legs").expect("the group");
    assert_eq!(group["translation"], serde_json::json!([0.1, 0.3, 0.2]));
}
