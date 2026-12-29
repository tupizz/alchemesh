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
    script + &format!(" | subsurf({levels})")
}

/// The work must grow with the mesh and not with its square, so each face is looked at a few dozen times
/// at most. This counts faces, because a time depends on the machine.
#[test]
fn the_search_for_round_faces_does_not_start_over_at_each_face() {
    for (holes, levels) in [(5, 2), (20, 2), (100, 1)] {
        let mut scene = Scene::new();
        eval_script(&mut scene, Dialect::Pipe, &plate(holes, levels)).expect("a plate");
        let mesh = scene.get_part("p").expect("a plate");
        let start = faces_looked_at();
        let found = extract_features(mesh);
        let times = (faces_looked_at() - start) / mesh.faces.len() as u64;
        assert!(times <= 40, "{holes} holes, subsurf({levels}): it looked {times} times at each of {} faces", mesh.faces.len());
        assert!(!found.cylinders.is_empty() && found.cylinders.iter().all(|c| c.kind == "bore"), "{holes} holes");
    }
}
