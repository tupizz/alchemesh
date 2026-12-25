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
    assert!(error.contains("line 2") && error.contains("inst(part | color(...), at=...)"), "{error}");
    for number in ["5 | move(1, 0, 0)", "a = 1\nb = a | move(1, 0, 0)", "(inst(_leg, at=[(9, 0, 0)], name=\"c\") + 1) | move(1, 0, 0)"] {
        let error = run(&format!("_leg = box(1, 1, 1)\nn = inst(_leg, at=[(1, 0, 0)])\n{number}")).expect_err("a number has no place");
        assert!(error.contains("expected mesh"), "{error}");
    }
}
