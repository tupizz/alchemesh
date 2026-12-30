//! A cut through a part of three million triangles. It takes half a minute and 2 GB, so there is one.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// Takes a corner of the cube away. The box is turned, so every square at its sides is cut in pieces.
fn volume(divisions: &str) -> f64 {
    let mut scene = Scene::new();
    // Then a tool that had to be shifted, faces that cross and an open solid are errors.
    scene.strict_manifold = true;
    let script = format!("a = box(2, 2, 2) | {divisions} | cut(box(1, 1, 1, at=(0.5, 0.5, 0.5)) | rot(1, 2, 3))");
    let answer = eval_script(&mut scene, Dialect::Pipe, &script).expect("an exact and closed solid");
    assert!(answer.warnings.is_empty(), "{:?}", answer.warnings);
    let part = scene.get_invariants("a").expect("the part");
    assert_eq!((part.watertight, part.genus, part.components), (true, 0, 1));
    part.volume
}

#[test]
fn a_large_part_is_cut_as_exactly_as_a_small_one() {
    let (large, small) = (volume("subsurf(4) | subsurf(4) | subsurf(1)"), volume("subsurf(4)"));
    // The divisions come closer to one smooth shape, and four of them are within a few thousandths.
    assert!((large / small - 1.0).abs() < 0.005, "{large} and {small}");
}
