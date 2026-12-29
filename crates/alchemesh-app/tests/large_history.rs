//! What a session keeps to undo, when its parts are large. `box(1, 1, 1) | subsurf(2)` has 96 faces.

use alchemesh_app::transaction;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// A scene holds 200 faces, and it holds 300 together with its history. The real ones are 8 and 13 million.
fn session() -> Scene {
    let mut scene = Scene::new();
    (scene.max_faces, scene.max_session_faces) = (200, 300);
    scene
}

fn eval(scene: &mut Scene, script: &str) -> Result<String, String> {
    eval_script(scene, Dialect::Pipe, script).map(|answer| answer.text)
}

fn part(width: f64) -> String {
    format!("a = box({width}, 1, 1) | subsurf(2)")
}

fn width(scene: &Scene) -> f64 {
    let size = scene.get_part("a").expect("the part").aabb().size();
    (size.x / size.y * 10.0).round() / 10.0
}

fn undo(scene: &mut Scene) -> Result<String, String> {
    transaction(scene, "undo", None)
}

#[test]
fn the_newest_steps_stay_and_undo_says_that_older_ones_are_gone() {
    let mut scene = session();
    for step in 1..=5 {
        eval(&mut scene, &part(f64::from(step))).expect("a part");
    }
    // 96 for the scene, and 96 for each of two steps. A third one would make 384.
    let first = undo(&mut scene).expect("the last step");
    assert_eq!(width(&scene), 4.0);
    assert!(first.contains("older steps were forgotten") && first.contains("1 left"), "{first}");
    undo(&mut scene).expect("the step before it");
    assert_eq!(width(&scene), 3.0);
    let end = undo(&mut scene).expect_err("nothing older is there");
    assert!(end.contains("nothing to undo") && end.contains("forgotten"), "{end}");
}

#[test]
fn the_last_step_can_be_undone_when_both_scenes_fit() {
    let mut scene = session();
    // 96 and 6 * 9 faces in each of two scenes: exactly 300 together.
    let two = |width: f64| format!("{0}\nb = box({width}, 1, 1, at=[(2 * i * {width}, 9, 0) for i in range(9)])", part(width));
    for step in 1..=4 {
        eval(&mut scene, &two(f64::from(step))).expect("150 faces");
    }
    undo(&mut scene).expect("the last step");
    assert_eq!(width(&scene), 3.0);
    undo(&mut scene).expect_err("two scenes of this size are all that fits");
}

#[test]
fn small_scenes_keep_64_steps_and_hear_nothing_about_it() {
    let mut scene = Scene::new();
    for step in 1..=70 {
        eval(&mut scene, &format!("a = box({step}, 1, 1)")).expect("a box");
    }
    for _ in 0..64 {
        let answer = undo(&mut scene).expect("one of 64 steps");
        assert!(!answer.contains("forgotten"), "{answer}");
    }
    let end = undo(&mut scene).expect_err("no more");
    assert!(!end.contains("forgotten"), "{end}");
}

#[test]
fn a_question_or_a_script_with_an_error_takes_no_step_away() {
    let mut scene = session();
    for step in 1..=3 {
        eval(&mut scene, &part(f64::from(step))).expect("a part");
    }
    eval(&mut scene, "section(a, 0)").expect("a question");
    eval(&mut scene, "b = box(1, 1,").expect_err("a mistake");
    undo(&mut scene).expect("the last step");
    undo(&mut scene).expect("the step before it");
    assert_eq!(width(&scene), 1.0);
}

#[test]
fn a_step_that_made_room_for_a_script_that_failed_is_gone_and_the_scene_is_not() {
    let mut scene = session();
    for step in 1..=3 {
        eval(&mut scene, &part(f64::from(step))).expect("a part");
    }
    // The scene of before, two new parts and two steps have 480 faces, and 400 is the most while a script runs.
    let script = format!("{}\nb = box(9, 1, 1) | subsurf(2)\nc = load(\"nothing.stl\")", part(4.0));
    eval(&mut scene, &script).expect_err("there is no such file");
    assert_eq!((width(&scene), scene.part_names().len()), (3.0, 1), "the scene of before stays");
    undo(&mut scene).expect("the last step");
    assert_eq!(width(&scene), 2.0);
    assert!(undo(&mut scene).expect_err("it made room").contains("forgotten"));
}

#[test]
fn a_checkpoint_is_never_forgotten_and_a_scene_without_room_beside_it_is_refused() {
    let mut scene = session();
    eval(&mut scene, &part(1.0)).expect("a part");
    transaction(&mut scene, "checkpoint", Some("one")).expect("room for one");
    eval(&mut scene, &part(2.0)).expect("a part");
    transaction(&mut scene, "checkpoint", Some("two")).expect("room for two");
    eval(&mut scene, &part(3.0)).expect("the scene and two checkpoints have 288 faces");
    transaction(&mut scene, "checkpoint", Some("three")).expect("it shares the faces of the scene");
    let error = eval(&mut scene, &part(4.0)).expect_err("384 faces");
    assert!(error.contains("checkpoints") && error.contains("300"), "{error}");
    transaction(&mut scene, "rollback", Some("one")).expect("the first checkpoint is there");
    assert_eq!(width(&scene), 1.0);
}

#[test]
fn a_painted_face_takes_the_room_of_two() {
    for paint in ["vcolor(color=(1, 0, 0))", "box_uv(size=(1, 1))"] {
        let mut scene = session();
        let painted = |width: f64| format!("{} | {paint}", part(width));
        for step in 1..=3 {
            eval(&mut scene, &painted(f64::from(step))).expect("192 of 200");
        }
        assert!(undo(&mut scene).expect_err("384 of 300").contains("forgotten"), "{paint}");
        let error = eval(&mut scene, "b = box(1, 1, 1) | subsurf(1)").expect_err("192 and 24");
        assert!(error.contains("216") && error.contains("counts twice"), "{error}");
    }
}

#[test]
fn an_undo_in_the_script_that_took_the_steps_says_why_there_are_none() {
    let mut scene = session();
    for step in 1..=3 {
        eval(&mut scene, &part(f64::from(step))).expect("a part");
    }
    // The scene of before, three new parts and the steps do not fit in 400, so both steps go.
    let script = format!("{}\nb = box(9, 1, 1) | subsurf(2)\na = box(8, 1, 1) | subsurf(2)\nundo()", part(4.0));
    let error = eval(&mut scene, &script).expect_err("the steps are gone");
    assert!(error.contains("forgotten"), "{error}");
}

#[test]
fn a_new_part_beside_checkpoints_counts_what_the_scene_of_before_still_holds() {
    let mut scene = session();
    scene.max_session_faces = 400;
    eval(&mut scene, &part(1.0)).expect("a part");
    transaction(&mut scene, "checkpoint", Some("one")).expect("room for one");
    eval(&mut scene, &format!("{}\nb = box(3, 1, 1) | subsurf(2)", part(2.0))).expect("192 faces beside 96");
    // 96 in the checkpoint, 192 of before and 192 that come are 480. After the script there would be 288.
    let error = eval(&mut scene, &format!("{}\nb = box(5, 1, 1) | subsurf(2)", part(4.0))).expect_err("480 of 400");
    assert!(error.contains("checkpoints") && error.contains("480") && error.contains("400 is the most"), "{error}");
    assert_eq!((width(&scene), scene.part_names().len()), (2.0, 2), "the scene of before stays");
}
