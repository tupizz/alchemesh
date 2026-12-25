//! `subsurf` keeps the paint of a part.

use alchemesh_core::{PolyMesh, Scene};
use alchemesh_lang::{eval_script, Dialect};

fn part(script: &str) -> PolyMesh {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let mesh = scene.get_part("p").unwrap_or_else(|e| panic!("{script}: {e}"));
    (**mesh).clone()
}

/// A color that grows evenly along each axis is the same before and after, wherever a point is.
#[test]
fn a_gradient_goes_through_the_new_points() {
    const PAINT: &str = "vcolor(fn=(p, n) -> (0.5 + 0.4 * p[0], 0.5 + 0.4 * p[1], 0.5 + 0.4 * p[2]))";
    // Every edge is sharp, so the sides stay flat.
    let first = part(&format!("p = box(1,1,1) | {PAINT} | subsurf(2, crease=30)"));
    let last = part(&format!("p = box(1,1,1) | subsurf(2, crease=30) | {PAINT}"));
    assert_eq!(first.faces.len(), 96);
    for (fi, (got, want)) in first.faces.iter().zip(&last.faces).enumerate() {
        assert_eq!(got.colors.len(), want.colors.len(), "face {fi} lost its colors");
        for (a, b) in got.colors.iter().flatten().zip(want.colors.iter().flatten()) {
            assert!((a - b).abs() < 1e-6, "face {fi}: {:?} instead of {:?}", got.colors, want.colors);
        }
    }
}

#[test]
fn a_painted_side_does_not_bleed_into_the_others() {
    let mesh = part("p = box(1,1,1) | vcolor(color=(0,0,1)) | vcolor(color=(1,0,0), faces=top) | subsurf(3)");
    for face in &mesh.faces {
        let want = if face.has_tag("top") { [1.0, 0.0, 0.0, 1.0] } else { [0.0, 0.0, 1.0, 1.0] };
        assert_eq!(face.colors, [want; 4], "{:?}", face.tags);
    }
}

#[test]
fn a_part_without_paint_stays_without_it() {
    assert!(part("p = box(1,1,1) | subsurf(1)").faces.iter().all(|face| face.colors.is_empty()));
}
