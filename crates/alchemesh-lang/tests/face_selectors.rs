//! A step that takes `faces=` never paints nothing in silence.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn refusal(script: &str) -> String {
    let mut scene = Scene::new();
    match eval_script(&mut scene, Dialect::Pipe, script) {
        Ok(seen) => panic!("{script} was accepted: {}", seen.text),
        Err(e) => {
            assert!(scene.part_names().is_empty(), "{script}: a refused script leaves no part");
            e
        }
    }
}

/// Every step that takes a selection of faces, with `?` in the place of the selection.
const STEPS: &[&str] = &[
    r#"mat("red", color=(1,0,0), faces=?)"#,
    r#"color(1, 0, 0, faces=?)"#,
    r#"vcolor(color=(1,0,0), faces=?)"#,
    r#"vcolor(fn=(p, n) -> (1, 0, 0), faces=?)"#,
    r#"unwrap(fn=(p, n) -> (p[0], p[1]), faces=?)"#,
    r#"extrude(?, 0.2)"#,
    r#"inset(?, 0.1)"#,
    r#"imprint(rect2d(0.2, 0.2), faces=?)"#,
    r#"grid_on(?, du=0.25, dv=0.25)"#,
];

#[test]
fn a_misspelt_side_is_refused_with_the_right_name() {
    for step in STEPS {
        let e = refusal(&format!("p = box(1,1,1) | {}", step.replace('?', r#""topp""#)));
        assert!(e.contains("'topp'") && e.contains("did you mean 'top'?"), "{step}: {e}");
    }
    let e = refusal(r#"q = scatter(box(1,1,1), 4, faces="topp")"#);
    assert!(e.contains("did you mean 'top'?"), "scatter: {e}");
}

#[test]
fn a_misspelt_tag_is_refused_with_the_tag_of_the_part() {
    for step in STEPS {
        let part = r#"box(4,0.3,3) | imprint(rect2d(1,1.4), faces=front, tag="window")"#;
        let e = refusal(&format!("p = {part} | {}", step.replace('?', r#""windw""#)));
        assert!(e.contains("did you mean 'window'?"), "{step}: {e}");
    }
}

#[test]
fn a_position_that_no_face_has_is_refused_without_a_guess() {
    let e = refusal(r#"p = box(1,1,1) | mat("red", color=(1,0,0), faces="z>9")"#);
    assert!(e.contains("'z>9'") && !e.contains("did you mean"), "{e}");
}

#[test]
fn a_selection_that_matches_still_paints() {
    let mut scene = Scene::new();
    let script = r#"p = box(1,1,1) | mat("red", color=(1,0,0), faces="top")"#;
    eval_script(&mut scene, Dialect::Pipe, script).expect("valid script");
    let mesh = scene.get_part("p").expect("a part");
    let red: Vec<f64> = (0..mesh.faces.len())
        .filter(|&fi| mesh.materials[mesh.faces[fi].mat_id as usize].name == "red")
        .map(|fi| mesh.face_normal(fi).z)
        .collect();
    assert_eq!(red, [1.0]);
}
