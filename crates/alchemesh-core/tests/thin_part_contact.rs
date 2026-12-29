//! A thin part against a much larger one: apart, seated on it, sunk into it or wholly inside it.
//!
//! The thickness of a shim is far below any fraction of the length of the rail that it sits on, so
//! each answer has to come from the shim itself, whatever the size, the turn and the order.

use alchemesh_core::{
    boolean::{boolean_op, BoolOp},
    math::Vec3,
    primitives::{make_box, make_cylinder},
    spatial::{classify_contact, clearance, ContactKind},
    PolyMesh,
};

#[derive(Debug, Clone, Copy, PartialEq)]
enum Meets {
    Apart,
    Seated,
    Sunk,
}

const TURNS: [[f64; 3]; 5] = [[0.0; 3], [23.0, 0.0, 0.0], [67.0, 0.0, 0.0], [90.0, 0.0, 0.0], [31.0, 31.0, 0.0]];

fn bar(size: [f64; 3], z: f64, k: f64) -> PolyMesh {
    let mut mesh = make_box(size[0] * k, size[1] * k, size[2] * k, 0);
    mesh.translate(Vec3::new(0.0, 0.0, z * k));
    mesh
}

/// Asks `clearance()` and the contacts of the lint, in both orders.
fn assert_meets(a: &PolyMesh, b: &PolyMesh, want: Meets, case: &str) {
    for (p, q) in [(a, b), (b, a)] {
        let hit = clearance(p, q);
        let got = match (hit.intersecting, hit.flush_contact) {
            (true, false) => Meets::Sunk,
            (false, true) => Meets::Seated,
            (false, false) => Meets::Apart,
            both => panic!("{case}: {both:?}"),
        };
        assert_eq!(got, want, "clearance, {case}: {hit:?}");
        assert_eq!(hit.min_distance == 0.0, want != Meets::Apart, "{case}: {hit:?}");
        let lint = match classify_contact(p, q, 0.0, None).0 {
            ContactKind::Intersecting => Meets::Sunk,
            ContactKind::FlushContact => Meets::Seated,
            _ => Meets::Apart,
        };
        assert_eq!(lint, want, "lint, {case}");
    }
}

fn assert_at_every_turn(big: [f64; 3], thin: [f64; 3], z: f64, want: Meets) {
    for k in [0.001, 1.0, 1000.0] {
        for turn in TURNS {
            let (mut a, mut b) = (bar(big, 0.0, k), bar(thin, z, k));
            a.rotate_deg(turn[0], turn[1], turn[2]);
            b.rotate_deg(turn[0], turn[1], turn[2]);
            assert_meets(&a, &b, want, &format!("{thin:?} at {z} of {big:?}, times {k}, turned {turn:?}"));
        }
    }
}

const RAIL: [f64; 3] = [2400.0, 45.0, 36.0];
const SHIM: [f64; 3] = [15.0, 12.0, 0.1];

#[test]
fn a_shim_wholly_inside_a_rail_is_sunk() {
    assert_at_every_turn(RAIL, SHIM, 0.0, Meets::Sunk);
}

#[test]
fn a_shim_on_top_of_a_rail_is_seated_at_every_turn() {
    assert_at_every_turn(RAIL, SHIM, 18.05, Meets::Seated);
}

#[test]
fn a_shim_that_sinks_a_fifth_of_its_thickness_is_not_seated() {
    assert_at_every_turn(RAIL, SHIM, 18.03, Meets::Sunk);
}

#[test]
fn a_shim_just_above_a_rail_is_apart() {
    assert_at_every_turn(RAIL, SHIM, 18.06, Meets::Apart);
}

#[test]
fn a_shim_that_came_from_a_file_is_still_seated() {
    // A GLB writes each number with seven digits, which moves the faces of the rail by more than a
    // ten-thousandth of the shim.
    for turn in TURNS {
        let (mut rail, mut shim) = (bar(RAIL, 0.0, 0.001), bar(SHIM, 18.05, 0.001));
        for mesh in [&mut rail, &mut shim] {
            mesh.rotate_deg(turn[0], turn[1], turn[2]);
            mesh.translate(Vec3::new(1.7, -0.9, 0.4));
            for vert in &mut mesh.verts {
                *vert = Vec3::new(f64::from(vert.x as f32), f64::from(vert.y as f32), f64::from(vert.z as f32));
            }
        }
        for (a, b) in [(&rail, &shim), (&shim, &rail)] {
            assert!(!clearance(a, b).intersecting, "turned {turn:?}");
            assert_ne!(classify_contact(a, b, 0.0, None).0, ContactKind::Intersecting, "turned {turn:?}");
        }
    }
}

#[test]
fn a_strip_as_long_as_its_bed_answers_like_a_short_one() {
    for width in [9.0, 600.0] {
        let (bed, strip) = ([2400.0, 900.0, 36.0], [1800.0, width, 0.1]);
        assert_at_every_turn(bed, strip, 18.05, Meets::Seated);
        assert_at_every_turn(bed, strip, 18.03, Meets::Sunk);
    }
}

#[test]
fn a_shim_in_an_open_slot_is_apart_although_the_box_of_the_rails_holds_it() {
    let mut rails = make_box(2400.0, 8.0, 36.0, 0);
    let mut other = rails.clone();
    rails.translate(Vec3::new(0.0, -12.0, 0.0));
    other.translate(Vec3::new(0.0, 12.0, 0.0));
    rails.append_mesh(&other);
    let shim = bar(SHIM, 0.0, 1.0);
    assert_meets(&rails, &shim, Meets::Apart, "slot");
    assert!((clearance(&rails, &shim).min_distance - 2.0).abs() < 1e-10);
}

#[test]
fn two_equal_parts_in_one_place_are_sunk() {
    for size in [[42.0, 36.0, 8.0], [1000.0, 10.0, 1.0]] {
        let part = bar(size, 0.0, 1.0);
        assert_meets(&part, &part.clone(), Meets::Sunk, "same place");
    }
}

#[test]
fn a_pin_that_fills_its_hole_is_seated_and_a_wider_one_is_sunk() {
    let plate = make_box(400.0, 60.0, 2.0, 0);
    let bored = boolean_op(&plate, &make_cylinder(3.0, 10.0, 48, 1), BoolOp::Difference, None, 9).expect("a hole");
    for (radius, want) in [(2.9, Meets::Apart), (3.0, Meets::Seated), (3.1, Meets::Sunk)] {
        for turn in [[0.0; 3], [31.0, 17.0, 0.0]] {
            let (mut a, mut b) = (bored.clone(), make_cylinder(radius, 10.0, 48, 1));
            a.rotate_deg(turn[0], turn[1], turn[2]);
            b.rotate_deg(turn[0], turn[1], turn[2]);
            assert_meets(&a, &b, want, &format!("pin of {radius}, turned {turn:?}"));
        }
    }
}

#[test]
fn a_foil_rolled_around_a_shaft_is_seated() {
    let outer = make_cylinder(10.05, 80.0, 64, 0);
    let foil = boolean_op(&outer, &make_cylinder(10.0, 100.0, 64, 1), BoolOp::Difference, None, 9).expect("a foil");
    for turn in [[0.0; 3], [40.0, 25.0, 0.0]] {
        let (mut a, mut b) = (make_cylinder(10.0, 900.0, 64, 1), foil.clone());
        a.rotate_deg(turn[0], turn[1], turn[2]);
        b.rotate_deg(turn[0], turn[1], turn[2]);
        assert_meets(&a, &b, Meets::Seated, &format!("foil, turned {turn:?}"));
    }
}
