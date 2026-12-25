//! The operations that have a file of their own in `src/ops/`: what each one makes, in every way that
//! a script can write it, and what a script is told when it writes one wrong.
use alchemesh_core::invariants::MeshInvariants;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use std::f64::consts::PI;

fn part(script: &str) -> Result<MeshInvariants, String> {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script)?;
    scene.get_invariants("p").cloned().map_err(|e| e.to_string())
}

fn error_of(script: &str) -> String {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).err().unwrap_or_default()
}

fn near(got: f64, wanted: f64) -> bool {
    (got - wanted).abs() < 1e-9 * (1.0 + wanted.abs())
}

/// The lowest corner, the highest corner and the volume of `p`, for every way of writing it.
fn assert_all_make(scripts: &[&str], min: [f64; 3], max: [f64; 3], volume: f64) {
    for script in scripts {
        let p = part(script).unwrap_or_else(|error| panic!("{script}: {error}"));
        assert!(p.watertight, "{script}: open");
        let is_at = |got: [f64; 3], wanted: [f64; 3]| got.iter().zip(wanted).all(|(got, wanted)| near(*got, wanted));
        assert!(is_at(p.bbox_min, min) && is_at(p.bbox_max, max), "{script}: {:?} to {:?}", p.bbox_min, p.bbox_max);
        assert!(near(p.volume, volume), "{script}: volume {}", p.volume);
    }
}

#[test]
fn a_box_takes_the_sizes_that_are_missing_from_the_ones_before() {
    assert_all_make(&["p = box(2)", "p = box(w=2)", "p = box(2, 2, 2)"], [-1.0; 3], [1.0; 3], 8.0);
    assert_all_make(
        &["p = box(2, 4)", "p = box(2, depth=4)", "p = box(sx=2, y=4, height=4)", "p = box(h=4, d=4, x=2)"],
        [-1.0, -2.0, -2.0],
        [1.0, 2.0, 2.0],
        32.0,
    );
}

#[test]
fn a_shape_is_turned_then_placed_then_put_on_its_base() {
    assert_all_make(
        &["p = box(2, 4, 6, rot=(0, 0, 90), at=(10, 0, 0), z0=1)", "p = box(2, 4, 6, rotate=(0, 0, 90), center=(10, 0, 0), z0=1)"],
        [8.0, -1.0, 1.0],
        [12.0, 1.0, 7.0],
        48.0,
    );
    assert_all_make(&["p = box(1, at=[(0, 0, 0), (5, 0, 0)])"], [-0.5; 3], [5.5, 0.5, 0.5], 2.0);
}

#[test]
fn a_cylinder_is_a_prism_with_the_sides_and_the_axis_that_it_is_given() {
    // The area of a regular polygon with n corners at the distance r: n * r^2 * sin(2 * pi / n) / 2.
    let volume = |sides: f64| 3.0 * sides * 4.0 * (2.0 * PI / sides).sin() / 2.0;
    assert_all_make(
        &["p = cyl(2, 3)", "p = cyl(radius=2, height=3)", "p = cylinder(2, h=3, axis=z)", "p = cyl(2, 3, 32, \"Z\")"],
        [-2.0, -2.0, -1.5],
        [2.0, 2.0, 1.5],
        volume(32.0),
    );
    assert_all_make(
        &["p = cyl(2, 3, 4, x)", "p = prism(2, 3, sides=4, axis=\"x\")", "p = cyl(r=2, len=3, segments=4, axis=\"X\")"],
        [-1.5, -2.0, -2.0],
        [1.5, 2.0, 2.0],
        volume(4.0),
    );
    assert_all_make(&["p = cyl(2, 3, 4, y)"], [-2.0, -1.5, -2.0], [2.0, 1.5, 2.0], volume(4.0));
}

#[test]
fn a_mirrored_part_keeps_the_original_unless_it_is_told_not_to() {
    assert_all_make(
        &[
            "p = box(1, at=(2, 0, 0)) | mirror(x)",
            "p = box(1, at=(2, 0, 0)) | mirror(axis=\"X\", union=true)",
            "p = mirror(box(1, at=(2, 0, 0)), x)",
        ],
        [-2.5, -0.5, -0.5],
        [2.5, 0.5, 0.5],
        2.0,
    );
    assert_all_make(
        &["p = box(1, at=(2, 0, 0)) | mirror(x, false)", "p = box(1, at=(2, 0, 0)) | mirror(x, union=0)"],
        [-2.5, -0.5, -0.5],
        [-1.5, 0.5, 0.5],
        1.0,
    );
}

#[test]
fn an_array_puts_each_copy_one_step_further() {
    assert_all_make(
        &[
            "p = box(1) | array(3, (2, 0, 1))",
            "p = box(1) | pattern_linear(n=3, step=(2, 0, 1))",
            "p = box(1) | array(count=3, step=(2, 0, 1), union=false)",
            "p = array(box(1), 3, (2, 0, 1), true)",
        ],
        [-0.5; 3],
        [4.5, 0.5, 2.5],
        3.0,
    );
}

#[test]
fn an_inset_divides_a_face_and_moves_the_middle_only_when_it_is_told_to() {
    let flat = part("p = box(2) | inset(top, 0.25)").expect("valid script");
    assert!(flat.watertight && near(flat.volume, 8.0), "{flat:?}");
    // One face becomes a face in the middle and one quad for each of its four edges.
    assert_eq!(flat.faces, 10);

    let scripts = [
        "p = box(2) | inset(top, 0.25, 0.5)",
        "p = box(2) | inset(faces=\"top\", amount=0.25, depth=0.5)",
        "p = inset(box(2), top, amt=0.25, depth=0.5)",
    ];
    let volumes: Vec<f64> = scripts.iter().map(|script| part(script).expect("valid script").volume).collect();
    assert!(volumes.iter().all(|volume| (volume - 8.0).abs() > 0.1 && near(*volume, volumes[0])), "{volumes:?}");
}

#[test]
fn a_missing_argument_is_called_by_its_name() {
    for (script, wanted) in [
        ("p = box()", "line 1: box(): missing argument 'sx'"),
        ("p = cyl(1)", "line 1: cyl(): missing argument 'h'"),
        ("p = box(1) | mirror()", "line 1: | mirror(): missing argument 'axis'"),
        ("p = box(1) | mirror(union=false)", "missing argument 'axis'"),
        ("p = box(1) | array()", "line 1: | array(): missing argument 'count'"),
        ("p = box(1) | array(3)", "missing argument 'step'"),
        ("p = box(1) | inset()", "line 1: | inset(): missing argument 'faces'"),
        ("p = box(1) | inset(top)", "missing argument 'amt'"),
    ] {
        let error = error_of(script);
        assert!(error.contains(wanted), "{script}: {error}");
    }
}

#[test]
fn a_value_that_cannot_be_is_called_by_its_name() {
    for (script, argument, value) in [
        ("p = cyl(0, 1)", "r must be", "(got 0)"),
        ("p = cyl(1, height=-2)", "h must be", "(got -2)"),
        ("p = cyl(1, 1, 12.5)", "segs must be", "(got 12.5)"),
        ("p = box(1) | array(-1, (1, 0, 0))", "count must be", "(got -1)"),
    ] {
        let error = error_of(script);
        assert!(error.starts_with("line 1: ") && error.contains(argument) && error.contains(value), "{script}: {error}");
    }
}

#[test]
fn a_value_of_another_kind_is_refused() {
    for (script, wanted) in [
        ("p = box(\"wide\")", "expected number"),
        ("p = cyl(1, (1, 2, 3))", "expected number"),
        ("p = cyl(1, 1, axis=\"up\")", "invalid axis 'up' (use x, y, z)"),
        ("p = box(1) | mirror(x, \"yes\")", "expected bool"),
        ("p = box(1) | array(3, 2)", "expected 3-tuple"),
        ("p = box(1) | inset(3, 0.1)", "expected string"),
        ("p = box(1) | inset(tpo, 0.1)", "tpo"),
        ("p = box(1) | inset(\"tpo\", 0.1)", "did you mean 'top'?"),
    ] {
        let error = error_of(script);
        assert!(error.contains(wanted), "{script}: {error}");
    }
}

#[test]
fn a_value_goes_in_once_and_only_by_a_name_that_exists() {
    for (script, wanted) in [
        ("p = box(1, sx=2)", "'sx' passed both positionally"),
        ("p = cyl(1, 1, radius=2)", "'radius' passed both positionally (as 'r')"),
        ("p = cyl(r=1, radius=1, h=1)", "'r' and 'radius' set the same value"),
        ("p = box(1) | mirror(x, axis=y)", "'axis' passed both positionally"),
        ("p = box(1) | mirror(x, unoin=false)", "did you mean 'union'?"),
        ("p = box(1) | array(2, (1, 0, 0), stpe=1)", "did you mean 'step'?"),
        ("p = box(1) | inset(top, 0.1, dpeth=1)", "did you mean 'depth'?"),
        ("p = box(1, 1, 1, 1)", "takes at most 3 positional argument(s), got 4; keywords: sx, x, w, width, sy"),
        ("p = box(1) | mirror(x, true, 1)", "takes at most 2 positional argument(s), got 3; keywords: axis, union"),
    ] {
        let error = error_of(script);
        assert!(error.contains(wanted), "{script}: {error}");
    }
}

#[test]
fn an_operation_of_the_table_obeys_the_settings_of_the_scene() {
    // No side is more than 0.01 inside of the circle, so a round of radius 9.99 fits in the prism.
    let fits = PI * 9.99 * 9.99;
    assert!(part("p = cyl(10, 1)").expect("valid script").volume < fits);
    assert!(part("chord_tol(0.01)\np = cyl(10, 1)").expect("valid script").volume > fits);

    let mut scene = Scene::new();
    scene.max_faces_per_part = 20;
    let error = eval_script(&mut scene, Dialect::Pipe, "p = box(1) | array(9, (2, 0, 0), union=false)")
        .expect_err("nine boxes have 54 faces");
    assert!(error.contains("| array():"), "{error}");

    let mut scene = Scene::new();
    let answer = eval_script(&mut scene, Dialect::Pipe, "p = cylinder(1, 1, segs=2)").expect("valid script");
    assert_eq!(answer.warnings, ["cyl: segs=2 clamped to 3 (supported range 3..=128)"]);
}
