//! The same input gives the same answer. Every hash table starts with a new seed, so an answer
//! that follows the order of one changes between two calls in the same process.

use alchemesh_cad::step_import::inspect_step_bytes;
use alchemesh_cad::workplane::{verify_workplane_references, FaceReference};
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

const RUNS: usize = 8;

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).expect("a valid script");
    scene
}

#[test]
fn step_colours_are_listed_in_the_order_of_the_file() {
    let names = ["red", "green", "blue", "grey", "gold"];
    let parts: Vec<String> = names
        .iter()
        .enumerate()
        .map(|(i, name)| format!("p{i} = box(1, 1, 1, at=({}, 0, 0)) | mat(\"{name}\", color=(0.{i}, 0.5, 0.9))\n", 3 * i))
        .collect();
    let step = scene(&parts.concat()).export_scene_bytes("step").expect("write STEP");
    for _ in 0..RUNS {
        let summary = inspect_step_bytes(&step).expect("read STEP");
        let found: Vec<&str> = summary.colors.iter().map(|color| color.name.as_str()).collect();
        assert_eq!(found, names);
    }
}

#[test]
fn a_workplane_lists_its_faces_in_the_same_order() {
    let drilled = scene("a = box(20, 20, 5) | cut([cyl(1.3, 30, at=(x, y, 0)) for (x, y) in [(-6, -6), (6, 6), (0, 0), (6, -5)]])");
    let reference: FaceReference =
        serde_json::from_str(r#"{ "id": "top", "part": "a", "expected_normal": [0, 0, 1] }"#).expect("a reference");
    let answer = || {
        let answer = verify_workplane_references(&drilled, std::slice::from_ref(&reference));
        serde_json::to_string(&answer).expect("JSON")
    };
    let first = answer();
    assert!(first.contains("face_indices"), "{first}");
    for _ in 1..RUNS {
        assert_eq!(answer(), first);
    }
}
