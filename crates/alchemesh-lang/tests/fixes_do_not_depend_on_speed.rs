//! The `fix:` lines of an error depend on the script, and not on how fast the machine runs it.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn error_of(script: &str) -> String {
    let mut scene = Scene::new();
    match eval_script(&mut scene, Dialect::Pipe, script) {
        Ok(_) => panic!("{script} is accepted"),
        Err(error) => error,
    }
}

#[test]
fn a_slow_script_shows_every_fix() {
    // Each blend takes a tenth of a second or more, so trying the first fix takes longer than the
    // 400 ms that used to end the search.
    let blend = |i: usize| format!("b{i} = smooth_add(box(1, 1, 1, at=({i}, 0, 0)), sphere(0.7, at=({i}, 0, 0)), 0.1{i})\n");
    let slow: String = (1..=6).map(blend).collect();

    let error = error_of(&format!("{slow}c = shpere(1)\nd = cylindr(1, 2)"));

    assert!(error.contains("fix line 7: c = sphere(1)"), "{error}");
    assert!(error.contains("fix line 8: d = cylinder(1, 2)"), "{error}");
}

#[test]
fn a_large_script_stops_the_search_after_the_first_fix() {
    // 300 steps of a part with 512 faces or more go through over 150,000 faces.
    let large = format!("a = sphere(1, segs=32)\n{}", "a = a | move(1, 0, 0)\n".repeat(300));

    let error = error_of(&format!("{large}c = shpere(1)\nd = cylindr(1, 2)"));

    assert!(error.contains("fix: c = sphere(1)"), "{error}");
    assert!(error.contains("next: line 303:"), "{error}");
}
