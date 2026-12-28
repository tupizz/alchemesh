//! `smooth_add`, `smooth_cut`, `smooth_intersect` and `remesh` build new faces. Each new face keeps
//! the material of the face it came from.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// Three touching cubes of side 20 in a row, one material each, and a cube with none.
const PARTS: &str = r#"
_red = box(20, 20, 20) | mat("red", color=(1, 0, 0))
_green = box(20, 20, 20) | mat("green", color=(0, 1, 0))
_blue = box(20, 20, 20) | mat("blue", color=(0, 0, 1))
_row = _red | add(_green, at=(20, 0, 0)) | add(_blue, at=(40, 0, 0))
_plain = box(20, 20, 20)
"#;

/// Checks the share of the surface that each material covers. The shares come from the areas of
/// the sharp solid, counted by hand, so rounding and voxels may move them by 0.03.
fn assert_shares(step: &str, expected: &[(&str, f64)]) {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("{PARTS}p = {step}\n")).expect("script runs");
    let part = scene.get_part("p").expect("part p");
    let mut area = vec![0.0; part.materials.len()];
    for (index, face) in part.faces.iter().enumerate() {
        area[usize::from(face.mat_id)] += part.face_area(index);
    }
    let total: f64 = area.iter().sum();
    let got: Vec<(&str, f64)> = part
        .materials
        .iter()
        .zip(&area)
        .filter(|(_, a)| **a > 0.0)
        .map(|(m, a)| (m.name.as_str(), a / total))
        .collect();
    let same = got.len() == expected.len()
        && expected
            .iter()
            .all(|(name, share)| got.iter().any(|(n, s)| n == name && (s - share).abs() < 0.03));
    assert!(same, "{step}\n  got      {got:.3?}\n  expected {expected:.3?}");
}

#[test]
fn smooth_add_keeps_every_material_of_both_parts() {
    // 18 squares of 20 x 20: five at each end of the row, four in the middle.
    let ends = 5.0 / 18.0;
    let middle = 4.0 / 18.0;
    assert_shares(
        r#"_row | smooth_add(_plain | mat("white", color=(1, 1, 1)), r=2, voxel_size=1, at=(60, 0, 0))"#,
        &[("red", ends), ("green", middle), ("blue", middle), ("white", ends)],
    );
    assert_shares(
        r#"_plain | mat("white", color=(1, 1, 1)) | smooth_add(_row, r=2, voxel_size=1, at=(20, 0, 0))"#,
        &[("white", ends), ("red", middle), ("green", middle), ("blue", ends)],
    );
}

/// The same rule as `add`: a first part without a material gets the default one, and a second part
/// without a material gets the first material of the first part.
#[test]
fn smooth_add_treats_a_part_without_a_material_as_add_does() {
    let ends = 5.0 / 18.0;
    let middle = 4.0 / 18.0;
    assert_shares(
        "_plain | smooth_add(_row, r=2, voxel_size=1, at=(20, 0, 0))",
        &[("default", ends), ("red", middle), ("green", middle), ("blue", ends)],
    );
    assert_shares(
        "_row | smooth_add(_plain, r=2, voxel_size=1, at=(60, 0, 0))",
        &[("red", 2.0 * ends), ("green", middle), ("blue", middle)],
    );
}

#[test]
fn smooth_cut_keeps_the_materials_around_the_hole() {
    // A 10 x 10 hole through the green cube: it takes 200 from the green faces and adds 800 of wall.
    let total = 6200.0;
    assert_shares(
        r#"_row | smooth_cut(box(10, 10, 30) | mat("white", color=(1, 1, 1)), r=1, voxel_size=1, at=(20, 0, 0))"#,
        &[("red", 2000.0 / total), ("green", 1400.0 / total), ("blue", 2000.0 / total), ("white", 800.0 / total)],
    );
    assert_shares(
        "_row | smooth_cut(box(10, 10, 30), r=1, voxel_size=1, at=(20, 0, 0))",
        &[("red", 2800.0 / total), ("green", 1400.0 / total), ("blue", 2000.0 / total)],
    );
}

#[test]
fn smooth_intersect_keeps_the_materials_of_both_parts() {
    // What is left is 60 x 12 x 20. The two sides of 60 x 20 come from the second part.
    let total = 4320.0;
    let row = [("red", 720.0 / total), ("green", 480.0 / total), ("blue", 720.0 / total)];
    let white = ("white", 2400.0 / total);
    assert_shares(
        r#"_row | smooth_intersect(box(80, 12, 40) | mat("white", color=(1, 1, 1)), r=1, voxel_size=1, at=(20, 0, 0))"#,
        &[row[0], row[1], row[2], white],
    );
    assert_shares(
        "_row | smooth_intersect(box(80, 12, 40), r=1, voxel_size=1, at=(20, 0, 0))",
        &[("red", 3120.0 / total), row[1], row[2]],
    );
}

#[test]
fn remesh_keeps_the_material_of_each_region() {
    assert_shares(
        "_row | remesh(1)",
        &[("red", 5.0 / 14.0), ("green", 4.0 / 14.0), ("blue", 5.0 / 14.0)],
    );
    // One material on every face, but not the first one of the part.
    assert_shares(
        r#"_plain | mat("lid", color=(1, 1, 0), faces="top") | mat("red", color=(1, 0, 0)) | remesh(1)"#,
        &[("red", 1.0)],
    );
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("{PARTS}p = _plain | remesh(1)\n")).expect("script runs");
    assert!(scene.get_part("p").expect("part p").materials.is_empty());
}
