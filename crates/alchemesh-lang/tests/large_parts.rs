//! Parts and scenes at the edge of what fits. A cube divided n times has 6 * 4^n faces.
//!
//! The limits are small here, so that the tests are quick. `tests/large_parts.mjs` runs the real ones.

use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script, Dialect};

/// 96 faces
const PART: &str = "box(1, 1, 1) | subsurf(2)";

fn scene_for(part: usize, scene: usize) -> Scene {
    let mut new = Scene::new();
    new.max_faces_per_part = part;
    new.max_faces = scene;
    new
}

fn faces(scene: &Scene) -> usize {
    scene.part_names().iter().map(|name| scene.get_part(name).expect("a part").faces.len()).sum()
}

#[test]
fn a_part_can_have_as_many_faces_as_the_limit_and_not_one_more() {
    let script = format!("a = {PART}");
    let mut scene = scene_for(96, 1000);
    eval_script(&mut scene, Dialect::Pipe, &script).expect("at the limit");
    assert_eq!(faces(&scene), 96);

    let error = eval_script(&mut scene_for(95, 1000), Dialect::Pipe, &script).expect_err("one face too many");
    assert!(error.contains("line 1") && error.contains("(95)") && error.contains("Lower levels"), "{error}");
}

#[test]
fn two_parts_share_the_limit_of_the_scene() {
    let script = format!("a = {PART}\nb = {PART} | move(3, 0, 0)");
    let mut scene = scene_for(100, 192);
    eval_script(&mut scene, Dialect::Pipe, &script).expect("at the limit");
    assert_eq!(faces(&scene), 192);

    let mut scene = scene_for(100, 191);
    eval_script(&mut scene, Dialect::Pipe, "before = box(1, 1, 1)").expect("a small scene");
    let error = eval_script(&mut scene, Dialect::Pipe, &script).expect_err("one face too many");
    assert!(error.contains("191") && error.contains("198") && error.contains("inst()"), "{error}");
    assert_eq!(scene.part_names(), ["before"], "the scene of before stays");
}

#[test]
fn a_part_that_takes_the_place_of_another_counts_once_and_copies_count_as_one() {
    let mut scene = scene_for(100, 192);
    for _ in 0..3 {
        eval_script(&mut scene, Dialect::Pipe, &format!("a = {PART}")).expect("the same part again");
    }
    eval_script(&mut scene, Dialect::Pipe, &format!("inst({PART}, at=[(3 * i, 0, 0) for i in range(50)], name=\"copy\")")).expect("copies share their faces");
    let error = eval_script(&mut scene, Dialect::Pipe, "c = box(1, 1, 1)").expect_err("no room is left");
    assert!(error.contains("192"), "{error}");
}

#[test]
fn a_page_keeps_its_scene_when_the_next_one_is_too_large() {
    let mut session = Session::new(scene_for(100, 191), DEFAULT_MEMORY);
    session.run(&format!("a = {PART}")).expect("one part");
    let error = session.run(&format!("a = {PART}\nb = {PART}")).expect_err("two parts").to_string();
    assert!(error.contains("191"), "{error}");
    assert_eq!(faces(session.scene()), 96);
    session.run(&format!("b = {PART}")).expect("the next script works");
}
