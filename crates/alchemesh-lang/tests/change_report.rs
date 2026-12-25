//! After a change, the answer names what is different, and calls a part unchanged only when it is.

use alchemesh_core::{Observation, Scene};
use alchemesh_lang::{eval_script, Dialect};

const PARTS: &str = "a = box(1,1,1)\nb = box(2,2,2)\nc = box(3,3,3)";

/// What the answer says when `change` runs in a scene that already has the parts of `start`.
fn after(start: &str, change: &str) -> Observation {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, start).unwrap_or_else(|e| panic!("{start}: {e}"));
    eval_script(&mut scene, Dialect::Pipe, change).unwrap_or_else(|e| panic!("{change}: {e}"))
}

/// The parts that the answer calls unchanged, such as "a, b".
fn unchanged(seen: &Observation) -> &str {
    let line = seen.text.lines().find(|line| line.starts_with("unchanged(")).unwrap_or_default();
    line.split(": ").nth(1).and_then(|names| names.split(" (").next()).unwrap_or_default()
}

fn assert_changed(start: &str, change: &str, words: &[&str]) {
    let seen = after(start, change);
    let missing: Vec<_> = words.iter().filter(|word| !seen.diff.contains(**word)).collect();
    assert!(missing.is_empty(), "{change}: no {missing:?} in the diff '{}'", seen.diff);
    assert_eq!(unchanged(&seen), "b, c", "{change}: {}", seen.text);
}

#[test]
fn a_new_material_is_named_with_the_one_before_it() {
    let red = format!("{PARTS}\na = a | mat(\"red\", color=(1,0,0))");
    assert_changed(&red, r#"a = a | mat("blue", color=(0,0,1))"#, &["a: ", "red", " -> ", "blue"]);
    assert_changed(PARTS, r#"a = a | mat("red", color=(1,0,0))"#, &["a: ", "default", " -> ", "red"]);
}

#[test]
fn a_material_that_keeps_its_name_says_which_property_changed() {
    let start = format!("{PARTS}\na = a | mat(\"paint\", color=(1,0,0), roughness=0.5)");
    let seen = after(&start, r#"a = a | mat("paint", color=(0,0,1), roughness=0.5)"#);
    assert!(seen.diff.contains("paint") && seen.diff.contains("color (1, 0, 0) -> (0, 0, 1)"), "{}", seen.diff);
    assert!(!seen.diff.contains("roughness"), "{}", seen.diff);
    assert_changed(&start, r#"a = a | mat("paint", color=(1,0,0), roughness=0.1)"#, &["paint", "roughness 0.5 -> 0.1"]);
    assert_changed(&start, r#"a = a | mat("paint", color=(1,0,0), ior=1.3)"#, &["paint", "ior 1.5 -> 1.3"]);
}

#[test]
fn paint_that_moves_to_other_faces_is_a_change() {
    let base = r#"box(1,1,1) | mat("white", color=(1,1,1)) | mat("red", color=(1,0,0), faces=?)"#;
    let start = format!("{PARTS}\na = {}", base.replace('?', "top"));
    assert_changed(&start, &format!("a = {}", base.replace('?', "bottom")), &["a: ", "material"]);
    assert_changed(PARTS, "a = a | vcolor(color=(1,0,0))", &["a: ", "vertex colors"]);
}

/// The volume, the size and the count of faces are the same. The hole is in another place.
#[test]
fn a_hole_that_moves_is_a_change() {
    let start = format!("{PARTS}\na = box(4,4,1) | cut(cyl(0.5, 2), at=[(1,1,0)])");
    assert_changed(&start, "a = box(4,4,1) | cut(cyl(0.5, 2), at=[(-1,-1,0)])", &["a: ", "shape"]);
}

#[test]
fn a_shape_and_a_material_that_change_together_are_both_reported() {
    let start = format!("{PARTS}\na = a | mat(\"red\", color=(1,0,0))");
    assert_changed(&start, r#"a = box(1,1,2) | mat("blue", color=(0,0,1))"#, &["vol +1.000", "red", "blue"]);
}

#[test]
fn the_same_part_built_again_is_unchanged() {
    let painted = format!("{PARTS}\na = box(4,4,1) | cut(cyl(0.5, 2)) | mat(\"red\", color=(1,0,0))");
    let seen = after(&painted, &painted);
    assert_eq!((unchanged(&seen), seen.diff.as_str()), ("a, b, c", ""), "{}", seen.text);
}
