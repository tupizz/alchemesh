//! What `clearance()` writes for a small gap.

use alchemesh_core::primitives::make_box;
use alchemesh_core::spatial::{clearance, clearance_analytic, slide_clearance};
use alchemesh_core::invariants::LintOptions;
use alchemesh_core::{math::Vec3, PolyMesh, Scene};

/// Two cubes of 1 m, 0.04 mm apart, in metres.
fn near_cubes() -> [PolyMesh; 2] {
    let a = make_box(1.0, 1.0, 1.0, 1);
    let mut b = a.clone();
    b.translate(Vec3::new(1.00004, 0.0, 0.0));
    [a, b]
}

#[test]
fn a_small_gap_is_written_with_its_real_size() {
    let [a, b] = near_cubes();

    let mesh = clearance(&a, &b).summary("a", "b");
    let exact = clearance_analytic(&a, &b).summary("a", "b");
    let slide = slide_clearance(&a, &b, Vec3::Y, 0.1, 2, 0.0).expect("a slide").summary("slide_clear", "a", "b", "");

    assert!(mesh.contains("CLEAR min_dist=4.00e-5 "), "{mesh}");
    assert!(exact.contains("CLEAR min_dist=4.00e-5 "), "{exact}");
    assert!(slide.contains("CLEAR min_dist=4.00e-5 "), "{slide}");
}

#[test]
fn the_points_of_a_small_gap_are_written_with_their_real_place() {
    // Two cubes of 2 mm in metres, 0.5 mm apart.
    let a = make_box(0.002, 0.002, 0.002, 1);
    let mut b = a.clone();
    b.translate(Vec3::new(0.0025, 0.0, 0.0));

    let text = clearance(&a, &b).summary("a", "b");

    assert!(text.contains("min_dist=5.00e-4 "), "{text}");
    assert!(text.contains("closest_a=[0.001,") && text.contains("closest_b=[0.0015,"), "{text}");
}

#[test]
fn an_everyday_gap_keeps_its_text() {
    let a = make_box(10.0, 10.0, 10.0, 1);
    let mut b = a.clone();
    b.translate(Vec3::new(13.0, 0.0, 0.0));

    let text = clearance(&a, &b).summary("a", "b");

    assert!(text.starts_with("clearance(a, b): CLEAR min_dist=3.0000 closest_a=[5.000,"), "{text}");
}

#[test]
fn the_lint_writes_the_same_real_size() {
    // Two cubes of 10 mm in metres, 4 micrometres apart.
    let a = make_box(0.01, 0.01, 0.01, 1);
    let mut b = a.clone();
    b.translate(Vec3::new(0.010004, 0.0, 0.0));
    let mut scene = Scene::new();
    scene.set_part("a", a).expect("a part");
    scene.set_part("b", b).expect("a part");

    let text = scene.lint(LintOptions::default()).full_text();

    assert!(text.contains("micro-gap (min_dist=4.00e-6)"), "{text}");
    assert!(text.contains("a<->b=NEAR_GAP(4.00e-6)"), "{text}");
}
