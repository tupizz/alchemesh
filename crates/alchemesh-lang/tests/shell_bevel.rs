//! `shell` after a bevel that is too narrow for the wall: the error names a way that works.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// Runs the script in strict mode, with its own assertions.
fn run(script: &str) -> Result<(), String> {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    eval_script(&mut scene, Dialect::Pipe, &format!("units(\"mm\")\n{script}")).map(|_| ())
}

#[test]
fn a_bevel_narrower_than_the_wall_says_what_works() {
    for (body, height, bevel, wall) in [
        ("box(60,40,30,z0=0)", 30.0, "bevel(all,0.5)", 2.0),
        ("box(60,40,30,z0=0)", 30.0, "bevel(all,0.5,segs=4)", 2.0),
        ("cyl(5,20,z0=0)", 20.0, "bevel(top_rim,1)", 3.0),
        ("cyl(20,30,z0=0)", 30.0, "bevel(all,0.5,segs=4)", 2.0),
    ] {
        let case = format!("{body} | {bevel}");
        let error = run(&format!("p = {case} | shell({wall})")).expect_err(&case);
        assert!(error.contains("hollow the part before the bevel"), "{case}: {error}");
        // The way in the message: a floor as thick as the wall, an open top and a beveled rim.
        run(&format!(
            "plain = {body} | shell({wall})
p = {body} | shell({wall}) | {bevel}
assert section_loops(p,{wall} - 0.1) == 1
assert section_loops(p,{wall} + 0.1) == 2
assert section_loops(p,{height} - 0.1) == 2
assert section_area(p,{height} - 0.1) < 0.9 * section_area(plain,{height} - 0.1)"
        ))
        .expect(&case);
    }
}

#[test]
fn the_advice_is_left_out_where_it_may_not_work() {
    for (case, body) in [
        ("no bevel", "cone(20,1,30,z0=0) | shell(2)"),
        // 1.15 mm from the hole to the side: a wall of 1.94 mm does not fit, beveled or not.
        ("a hole near the side", "box(38,52,34,z0=0) | diff(cyl(1.2,90,z0=-5) | move(16.65,13,0)) | bevel(all,1) | shell(1.94)"),
    ] {
        let error = run(&format!("p = {body}")).expect_err(case);
        assert!(error.contains("reduce thickness"), "{case}: {error}");
        assert!(!error.contains("before the bevel"), "{case}: {error}");
    }
}
