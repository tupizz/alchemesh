//! A value outside the range of its argument never changes in silence.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// The warnings of a script, and everything that it built, as text.
fn run(dialect: Dialect, script: &str) -> (Vec<String>, String) {
    let mut scene = Scene::new();
    let observation = eval_script(&mut scene, dialect, script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let mut built = format!("{:?} {:?}", scene.lights(), scene.export_settings);
    for name in scene.part_names() {
        let part = scene.get_part(&name).expect("a part of this scene");
        built += &format!("{name} {:?} {:?}", part.verts, part.faces);
    }
    (observation.warnings, built)
}

/// The value at the limit builds the same as the value beyond it, and only the second one warns,
/// with the limit as the value that was used.
fn assert_warns(dialect: Dialect, script: &str, argument: &str, limit: &str, beyond: &str) {
    let (quiet, at_limit) = run(dialect, &script.replace('?', limit));
    let (warnings, built) = run(dialect, &script.replace('?', beyond));
    assert!(quiet.is_empty(), "{script} at {limit}: {quiet:?}");
    let expected = format!("{argument}={beyond} clamped to {limit} ");
    assert!(warnings.iter().any(|w| w.contains(&expected)), "{script} at {beyond}: no '{expected}' in {warnings:?}");
    assert!(built == at_limit, "{script}: {beyond} does not build what {limit} builds");
}

const CURVE: &str = "[(0,0,0),(1,0,1),(2,1,0),(3,0,1),(4,1,0),(5,0,0),(6,1,1),(7,0,0)]";
const GRID: &str = "[[(x, y, x * y / 9) for x in range(7)] for y in range(7)]";

#[test]
fn a_part_argument_beyond_its_limit_warns() {
    let cases = [
        ("p = ellipsoid(1, 0.5, 0.4, segs=?)", "ellipsoid: segs", "96", "500"),
        ("p = ellipsoid(1, 0.5, 0.4, segs=?, rings=12)", "ellipsoid: segs", "4", "3"),
        ("p = ellipsoid(1, 0.5, 0.4, rings=?)", "ellipsoid: rings", "48", "49"),
        ("p = capsule(0.5, 1, segs=?)", "capsule: segs", "128", "500"),
        ("p = slot2d(3, 1, segs=?) | extrude2d(0, 1)", "slot2d: segs", "64", "1000"),
        ("p = slot2d(1, 1, segs=?) | extrude2d(0, 1)", "slot2d: segs", "12", "5"),
        ("p = rect2d(3, 2, r=0.3, segs=?) | extrude2d(0, 1)", "rect2d: segs", "2", "1"),
        ("p = ellipse2d(3, 2, segs=?) | extrude2d(0, 1)", "ellipse2d: segs", "6", "4"),
        ("p = superellipse(3, 2, segs=?) | extrude2d(0, 1)", "superellipse: segs", "256", "400"),
        ("p = lens(3, 2, segs=?) | extrude2d(0, 1)", "lens: segs", "256", "400"),
        ("p = rect2d(3, 2) | fillet2d(0.3, segs=?) | extrude2d(0, 1)", "fillet2d: segs", "2", "1"),
        ("p = rect2d(3, 2) | offset2d(0.3, join=\"round\", segs=?) | extrude2d(0, 1)", "offset2d: segs", "32", "500"),
        ("p = box(1, 1, 4) | deform(\"twist\", axis=z, angle=45, subdivs=?)", "deform: subdivs", "24", "200"),
        ("p = box(1, 1, 4) | deform(\"taper\", axis=z, factor=?)", "deform: factor", "-0.95", "-2"),
        ("p = box(1, 1, 4) | deform(\"curve\", path=[(0,0,0),(0,0,2),(1,0,4)], subdivs=?)", "deform: subdivs", "16", "40"),
        ("p = gear(12, 1, 2, helix=20, helix_steps=?)", "gear: helix_steps", "64", "100"),
        ("p = box(1, 1, 1) | unwrap(angle=?)", "unwrap: angle", "179", "400"),
        ("p = box(1, 1, 1) | unwrap(margin=?)", "unwrap: margin", "0.05", "0.5"),
        // The longest side has at most 128 cells, so one cell of a side of 1 is 1 / 128.
        ("p = box(1, 1, 1) | remesh(?)", "remesh: voxel_size", "0.0078125", "0.0001"),
        ("p = box(1, 1, 1) | remesh(?)", "remesh: voxel_size", "0.0078125", "0.000001"),
        // 96 cells over the two boxes and 1.25 times the radius on each side: 1.5 + 2 x 0.25 x 1.25.
        ("p = box(1, 1, 1) | smooth_add(box(1, 1, 1, at=(0.5, 0, 0)), 0.2, voxel_size=?)", "smooth_add: voxel_size", "0.020833333333333332", "0.001"),
    ];
    for (script, argument, limit, beyond) in cases {
        assert_warns(Dialect::Pipe, script, argument, limit, beyond);
    }
}

#[test]
fn a_curve_argument_beyond_its_limit_warns() {
    let tube = |curve: &str| format!("p = tube({}, r=0.05)", curve.replace("CURVE", CURVE));
    let sheet = |degree: &str| format!("p = nurbs_surface({GRID}, {degree}, tol=0.2)");
    let cases = [
        (tube("nurbs(CURVE, degree=?)"), "nurbs: degree", "5", "7"),
        // A curve of three points has at most degree 2.
        (tube("nurbs([(0,0,0),(1,0,1),(2,1,0)], degree=?)"), "nurbs: degree", "2", "3"),
        (tube("spline(CURVE, segs=?)"), "spline: segs", "2", "1"),
        (sheet("degree_u=?"), "nurbs_surface: degree_u", "5", "6"),
        (sheet("degree_v=?"), "nurbs_surface: degree_v", "5", "6"),
    ];
    for (script, argument, limit, beyond) in cases {
        assert_warns(Dialect::Pipe, &script, argument, limit, beyond);
    }
}

#[test]
fn a_scene_argument_beyond_its_limit_warns() {
    let cases = [
        ("p = box(1, 1, 1)\nsmooth(?)", "smooth: angle", "180", "999"),
        ("p = box(1, 1, 1)\nlight(\"spot\", outer_cone=?)", "light: outer_cone", "89.9", "170"),
        ("p = box(1, 1, 1)\nlight(\"spot\", inner_cone=?, outer_cone=89.9)", "light: inner_cone", "89", "120"),
        ("p = box(1, 1, 1)\nlight(\"point\", color=?)", "color", "(1, 0.5, 0)", "(255, 0.5, 0)"),
        ("a = box(1, 1, 1)\nb = box(1, 1, 1, at=(3, 0, 0))\nswing_clear(a, b, deg=20, steps=?)", "swing_clear: steps", "256", "5000"),
        ("a = box(1, 1, 1)\nb = box(1, 1, 1, at=(3, 0, 0))\nslide_clear(a, b, dist=1, steps=?)", "slide_clear: steps", "2", "1"),
    ];
    for (script, argument, limit, beyond) in cases {
        assert_warns(Dialect::Pipe, script, argument, limit, beyond);
    }
}

#[test]
fn a_bevel_gear_warns_when_its_face_is_too_wide() {
    // The pitch cone of 20 teeth of module 1 at 30 degrees is 10 / sin(30) = 20 long, and a face
    // takes at most 0.45 of it.
    let (warnings, _) = run(Dialect::Pipe, "p = bevel_gear(20, 1, 30, face_width=15)");
    assert!(warnings.iter().any(|w| w.contains("bevel_gear: face_width=15 clamped to 9.0")), "{warnings:?}");
    let (warnings, _) = run(Dialect::Pipe, "p = bevel_gear(20, 1, 30, face_width=8.9)");
    assert!(warnings.is_empty(), "{warnings:?}");
}

#[test]
fn an_internal_gear_refuses_the_pressure_angles_that_a_gear_refuses() {
    for script in ["p = gear(20, 1, 2, pressure_angle=60)", "p = gear(20, 1, 2, pressure_angle=60, internal=true)"] {
        let error = eval_script(&mut Scene::new(), Dialect::Pipe, script).expect_err(script);
        assert!(error.contains("pressure_angle must be in 5..=45 degrees (got 60)"), "{script}: {error}");
    }
}

#[test]
fn a_default_never_warns() {
    let short = "[(0, 0, 0), (1, 0, 1)]";
    let patch = "[[(0, 0, 0), (1, 0, 0)], [(0, 1, 0), (1, 1, 1)]]";
    let scripts = [
        format!("p = tube(nurbs({short}), r=0.05)"),
        format!("p = nurbs_surface({patch}, tol=0.2)"),
        "p = box(1, 1, 1)\nlight(\"spot\", inner_cone=50)".to_string(),
        "p = bevel_gear(20, 1, 10)".to_string(),
        "p = box(1, 1, 1) | remesh()".to_string(),
        "p = box(1, 1, 1) | deform(\"twist\", axis=z, angle=45, subdivs=0)".to_string(),
    ];
    for script in scripts {
        let (warnings, _) = run(Dialect::Pipe, &script);
        assert!(!warnings.iter().any(|w| w.contains("clamped")), "{script}: {warnings:?}");
    }
}

#[test]
fn a_chord_tolerance_raises_the_limits_and_the_warning_follows() {
    for (script, argument, limit, beyond) in [
        ("chord_tol(0.01)\np = cyl(1, 1, segs=?)", "cyl: segs", "1024", "3000"),
        ("chord_tol(0.01)\np = sphere(1, segs=16, rings=?)", "sphere: rings", "512", "600"),
        ("chord_tol(0.01)\np = torus(2, 0.5, segs=16, rings=?)", "torus: rings", "512", "600"),
    ] {
        assert_warns(Dialect::Pipe, script, argument, limit, beyond);
    }
}

#[test]
fn the_compact_dialect_warns_too() {
    let cases = [
        ("new p cyl 1 1 ?", "cyl: segs", "128", "500"),
        ("new p cone 1 0.5 1 ?", "cone: segs", "3", "2"),
        ("new p sph 1 ?", "sph: segs", "96", "500"),
        ("new p rev ? 0,0 1,0 0,1", "rev: segs", "128", "500"),
        ("new p arc 0 0 0 2 2 0 180 0.1 ?", "arc: segs", "4", "1"),
    ];
    for (script, argument, limit, beyond) in cases {
        assert_warns(Dialect::Compact, script, argument, limit, beyond);
    }
    let error = eval_script(&mut Scene::new(), Dialect::Compact, "new p cyl 1 1 -5").expect_err("a negative count");
    assert!(error.contains("whole number") && error.contains("-5"), "{error}");
}

/// The smallest space between two islands, as a share of the texture. Every face of the part is an
/// island with straight sides.
fn smallest_space(scene: &Scene, part: &str) -> f64 {
    let islands: Vec<[f64; 4]> = scene.get_part(part).expect("a part").faces.iter().map(|face| {
        let side = |axis: usize, pick: fn(f64, f64) -> f64, start: f64| {
            face.uvs.iter().fold(start, |best, uv| pick(best, f64::from(uv[axis])))
        };
        [side(0, f64::min, 1.0), side(1, f64::min, 1.0), side(0, f64::max, 0.0), side(1, f64::max, 0.0)]
    }).collect();
    let mut smallest = f64::INFINITY;
    for (i, a) in islands.iter().enumerate() {
        for b in &islands[..i] {
            let space = (a[0] - b[2]).max(b[0] - a[2]).max(a[1] - b[3]).max(b[1] - a[3]);
            smallest = smallest.min(space);
        }
    }
    smallest
}

#[test]
fn a_margin_that_does_not_fit_warns_with_the_margin_that_is_there() {
    // 200 cubes have 1,200 islands, and there is no room for 5 % of the texture around each one.
    let cubes = "p = merge([box(1, 1, 1, at=(3 * i, 0, 0)) for i in range(200)]) | unwrap(margin=0.05)";
    let mut scene = Scene::new();

    let warnings = eval_script(&mut scene, Dialect::Pipe, cubes).expect("an unwrapped part").warnings;

    let warning = warnings.iter().find(|w| w.contains("unwrap: margin=0.05 clamped to ")).expect("a warning");
    let said = warning.split("clamped to ").nth(1).and_then(|rest| rest.split(' ').next()).expect("a margin");
    let there = smallest_space(&scene, "p");
    assert!((said.parse::<f64>().expect("a number") - there).abs() < 1e-3, "{there} is there: {warning}");
}

#[test]
fn a_margin_that_fits_is_quiet() {
    // 30 cubes have 180 islands: 0.05 is the most that fits.
    let cubes = "p = merge([box(1, 1, 1, at=(3 * i, 0, 0)) for i in range(30)]) | unwrap(margin=0.05)";
    let mut scene = Scene::new();

    let warnings = eval_script(&mut scene, Dialect::Pipe, cubes).expect("an unwrapped part").warnings;

    assert!(warnings.is_empty(), "{warnings:?}");
    let there = smallest_space(&scene, "p");
    assert!(there > 0.049, "{there}");
}
