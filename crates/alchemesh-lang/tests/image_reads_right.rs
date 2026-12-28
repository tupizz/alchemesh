//! An image reads the same from outside on every face: no letter is in a mirror.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// How many triangles, and how many of them show the image in a mirror.
fn mirrored(step: &str) -> (usize, usize) {
    let mut scene = Scene::new();
    let script = format!("a = box(2, 3, 4) | {step}");
    eval_script(&mut scene, Dialect::Pipe, &script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let mesh = scene.get_part("a").expect("the part");
    let turns = mesh.faces.iter().flat_map(|face| {
        (1..face.verts.len() - 1).map(|i| {
            let [a, b, c] = [0, i, i + 1].map(|k| face.uvs[k]);
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        })
    });
    // The corners of a face go round to the left for who looks from outside, and `v` grows upwards.
    turns.fold((0, 0), |(all, wrong), turn| (all + 1, wrong + usize::from(turn <= 0.)))
}

#[test]
fn no_face_shows_an_image_in_a_mirror() {
    for step in ["box_uv()", "box_uv(scale=0.3)", "box_uv(rect=(0, 0, 1, 1))", "box_uv(axis=x)", "box_uv(axis=y)", "box_uv(axis=z)", "box_uv(axis=x, rect=(0, 0, 0.5, 1))", "unwrap()"] {
        let (all, wrong) = mirrored(step);
        assert!(all >= 12 && wrong == 0, "{step}: {wrong} of {all}");
    }
}
