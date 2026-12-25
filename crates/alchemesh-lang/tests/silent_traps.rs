//! A script that runs and does not do what it says gets a warning that says what to write.

use alchemesh_core::Scene;
use alchemesh_lang::live::Session;
use alchemesh_lang::{eval_script, Dialect};

fn warnings(script: &str) -> Vec<String> {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|e| panic!("{script}: {e}")).warnings
}

fn assert_one_warning(script: &str, words: &[&str]) {
    let got = warnings(script);
    assert_eq!(got.len(), 1, "{script}: {got:?}");
    let missing: Vec<_> = words.iter().filter(|word| !got[0].contains(**word)).collect();
    assert!(missing.is_empty(), "{script}: no {missing:?} in '{}'", got[0]);
}

fn assert_quiet(scripts: &[&str]) {
    for script in scripts {
        assert_eq!(warnings(script), [""; 0], "{script}");
    }
}

#[test]
fn a_crease_from_0_to_1_is_told_that_it_is_an_angle() {
    for crease in ["0.5", "1"] {
        assert_one_warning(
            &format!("p = box(1,1,1) | subsurf(2, crease={crease})"),
            &["line 1", &format!("crease={crease}"), "angle in degrees", "crease=30"],
        );
    }
    assert_quiet(&[
        "p = box(1,1,1) | subsurf(2, crease=30)",
        "p = box(1,1,1) | subsurf(2, crease=0)",
        "p = box(1,1,1) | subsurf(2, crease=true)",
        "p = box(1,1,1) | subsurf(2)",
    ]);
}

#[test]
fn noise_with_too_few_points_is_told_to_subdivide() {
    assert_one_warning(
        r#"p = box(1,1,1) | deform("noise", amount=0.2, scale=3)"#,
        &["line 1", "8 points", "subsurf(", "remesh("],
    );
    // A long side has as few points as a small box, whatever the count of its ends.
    assert_one_warning(r#"p = cyl(1, 10, segs=128) | deform("noise", amount=0.1, scale=2)"#, &["subsurf("]);
}

#[test]
fn noise_with_enough_points_is_quiet() {
    assert_quiet(&[
        // What the warning tells the reader to write.
        r#"p = box(1,1,1) | subsurf(3, crease=true) | deform("noise", amount=0.05, scale=3)"#,
        r#"p = box(1,1,1) | remesh(0.08) | deform("noise", amount=0.05, scale=3)"#,
        r#"p = icosphere(2, subdiv=3) | deform("noise", amount=0.2, scale=1.2)"#,
        r#"p = sphere(1) | deform("noise", amount=0.1, scale=2)"#,
    ]);
}

#[test]
fn a_cut_that_misses_is_told_so() {
    let misses = [
        ("p = box(1,1,1) | cut(box(1,1,1, at=(5,0,0)))", "far away"),
        ("p = box(1,1,1) | sub(box(1,1,1), at=[(5,0,0), (0,9,0)])", "two places, both far"),
        ("p = cut(box(1,1,1), box(1,1,1, at=(5,0,0)))", "written as a function"),
        ("p = box(3,3,3) | cut(box(2,4,2, at=(1,0,1))) | cut(cyl(0.3, 1, at=(1,0,1)))", "in the empty corner of an L"),
        ("p = sphere(1) | cut(box(0.3,0.3,0.3, at=(0.9,0.9,0.5)))", "beside a sphere, inside its box"),
        ("p = box(1,1,1) | cut(box(1,1,1, at=(1,0,0)))", "side by side"),
        ("p = box(1,1,1) | rot(10,20,30) | move(0.1,0.7,0.3) | cut(sphere(0.2, at=(2,2,2)))", "a turned part"),
    ];
    for (script, what) in misses {
        let got = warnings(script);
        assert!(got.len() == 1 && got[0].contains("cut nothing"), "{what}: {got:?}");
    }
}

#[test]
fn a_cut_that_takes_something_is_quiet() {
    assert_quiet(&[
        "p = box(1,1,1) | cut(box(1,1,1, at=(0.9,0,0)))",
        "p = box(1,1,1) | cut(cyl(0.1, 0.002, at=(0,0,0.5)))",
        "p = box(1,1,1) | cut(cyl(0.1, 2), at=[(0,0,0), (9,0,0)])",
        // A space inside changes the volume and not one of the faces that were there.
        "p = box(1,1,1) | cut(sphere(0.2))",
    ]);
}

/// The site keeps one session, and repeats a script that changed a little.
#[test]
fn the_warnings_come_back_when_a_session_runs_the_script_again() {
    let mut session = Session::new(Scene::new(), 1 << 20);
    let script = "p = box(1,1,1) | cut(box(1,1,1, at=(5,0,0)))\nq = box(1,1,1) | subsurf(2, crease=0.5)";
    let first = session.run(script).expect("valid script").warnings;
    let again = session.run(&format!("{script}\nr = box(2,2,2)")).expect("valid script").warnings;
    assert_eq!(first.len(), 2, "{first:?}");
    assert_eq!(first, again);
}
