//! An internal gear has to mesh with the ordinary gear that `gear` makes.

use alchemesh_core::boolean::{boolean_op, BoolOp};
use alchemesh_core::mesh::PolyMesh;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn part(script: &str) -> PolyMesh {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("p = {script}")).expect("script runs");
    scene.get_part("p").expect("part p").as_ref().clone()
}

/// Angle in degrees between the two sides of the space on +X, on the circle of radius `r`.
fn space_at(ring: &PolyMesh, r: f64) -> f64 {
    let nearest = ring
        .verts
        .iter()
        .filter(|v| (v.x.hypot(v.y) - r).abs() < 1e-4)
        .map(|v| v.y.atan2(v.x).abs())
        .fold(f64::INFINITY, f64::min);
    2.0 * nearest.to_degrees()
}

/// The space between two teeth is the shape of an ordinary tooth, so it narrows outwards. The
/// angles come from the involute, `pi/2z + 0.02m/r + inv(20 deg) - inv(acos(rb/r))` on each side,
/// computed outside the engine. The teeth stop at the base circle, where the involute starts.
#[test]
fn the_space_between_internal_teeth_narrows_outwards() {
    for (teeth, module, narrow_end, wide_end) in [
        (24, 1.0, (13.25, 2.0449), (11.2763, 9.3989)),
        (30, 2.0, (32.5, 1.8065), (28.1908, 7.8607)),
        (60, 1.5, (46.875, 1.0978), (43.5, 4.2655)),
    ] {
        let ring = part(&format!("gear({teeth}, module={module}, h=4, internal=true)"));
        for (r, expected) in [narrow_end, wide_end] {
            let got = space_at(&ring, r);
            assert!((got - expected).abs() < 2e-3, "{teeth} teeth, r={r}: {got:.4} degrees, expected {expected}");
        }
    }
}

#[test]
fn an_internal_gear_turns_with_an_ordinary_gear_without_touching_it() {
    for (ring_teeth, planet_teeth) in [(24, 15), (30, 18), (60, 20)] {
        for step in 0..8 {
            let turn = 360.0 / f64::from(planet_teeth) * f64::from(step) / 8.0;
            let ring_turn = turn * f64::from(planet_teeth) / f64::from(ring_teeth);
            let centre = f64::from(ring_teeth - planet_teeth) / 2.0;
            let ring = part(&format!("gear({ring_teeth}, module=1, h=4, internal=true) | rot(0, 0, {ring_turn})"));
            let planet = part(&format!("gear({planet_teeth}, module=1, h=3) | rot(0, 0, {turn}) | move({centre}, 0, 0)"));
            let shared = boolean_op(&ring, &planet, BoolOp::Intersect, None, 9).expect("intersect runs");
            assert!(
                shared.faces.is_empty(),
                "{ring_teeth} and {planet_teeth} teeth, step {step}: they share {:.4} mm3",
                shared.signed_volume()
            );
        }
    }
}
