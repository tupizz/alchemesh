//! Without strict, a surface that is not a solid is accepted, and the answer says so.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// What leaves and grass are made of, with what the warning calls it.
const NOT_SOLIDS: &[(&str, &str)] = &[
    ("p = sheet([[(0,0,0),(1,0,0)],[(0,1,0),(1,1,0)]], t=0, open=true)", "B=4"),
    ("p = merge(box(1,1,1), box(1,1,1,at=(0.5,0,0)))", "overlapping"),
];

#[test]
fn a_surface_that_is_no_solid_is_a_warning_and_no_error() {
    for (script, about) in NOT_SOLIDS {
        let mut scene = Scene::new();
        let seen = eval_script(&mut scene, Dialect::Pipe, script).unwrap();
        assert!(seen.ok && seen.text.starts_with("OK ["), "{script}: {}", seen.text);
        assert!(seen.warnings.len() == 1 && seen.warnings[0].contains(about), "{script}: {:?}", seen.warnings);
    }
}

#[test]
fn strict_still_refuses_it() {
    for (script, _) in NOT_SOLIDS {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        assert!(eval_script(&mut scene, Dialect::Pipe, script).is_err(), "{script}");
    }
}

/// A scene that was made without strict and is looked at with it.
#[test]
fn strict_calls_a_scene_that_has_one_an_error() {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, NOT_SOLIDS[0].0).unwrap();
    scene.strict_manifold = true;
    let seen = scene.observe(0.0, None);
    assert!(!seen.ok && seen.text.starts_with("ERR ["), "{}", seen.text);
}
