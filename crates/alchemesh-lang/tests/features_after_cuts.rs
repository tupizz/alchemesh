//! `features()` on a plate that was drilled and then smoothed. Around each hole are many small faces that
//! all touch the large flat one, and the search for round faces starts from each of them.

use alchemesh_core::features::{extract_features, faces_looked_at};
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// A plate with rows of ten holes, one cut after another.
fn plate(holes: usize, levels: usize) -> String {
    let mut script = "p = box(24, 24, 1)".to_owned();
    for i in 0..holes {
        script.push_str(&format!(" | cut(cyl(0.3, 2, at=({}, {}, 0)))", 2 * (i % 10) as i32 - 9, 2 * (i / 10) as i32 - 9));
    }
    script.push_str(&format!(" | subsurf({levels})"));
    script
}

/// How many faces the search looks at for each face of the plate. This counts work, because a time depends
/// on the machine.
fn work_for_each_face(holes: usize, levels: usize) -> f64 {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &plate(holes, levels)).expect("a plate");
    let mesh = scene.get_part("p").expect("a plate");
    let start = faces_looked_at();
    let found = extract_features(mesh);
    assert!(!found.cylinders.is_empty() && found.cylinders.iter().all(|c| c.kind == "bore"), "{holes} holes");
    (faces_looked_at() - start) as f64 / mesh.faces.len() as f64
}

/// A plate with more holes has more faces, and the work grows with them and not with their square.
#[test]
fn the_search_for_round_faces_does_not_start_over_at_each_face() {
    for (few, many, levels) in [(5, 20, 2), (5, 100, 1)] {
        let (small, large) = (work_for_each_face(few, levels), work_for_each_face(many, levels));
        assert!(large < 1.5 * small, "subsurf({levels}): {small:.0} for each face with {few} holes, {large:.0} with {many}");
    }
}
