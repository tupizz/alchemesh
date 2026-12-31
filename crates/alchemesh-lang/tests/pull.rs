//! `| pull(right, 10, from=0)`: all that is beyond the cut goes along, and what crosses it gets longer.
//!
//! What can go wrong, written before the code:
//! - The other side moves, or the part grows in the middle and not at the side.
//! - A round, a hole or a colour beyond the cut changes its size or its place on the side.
//! - A side goes in further than the part is straight, and the part turns inside out.
//! - The cut goes through something round or leaning, and it becomes another shape without a word.
//! - The cut is outside of the part, and nothing or all of it moves.
//! - A drawing of a hole in the STEP file stays where the hole was.
//! - A label stays in the air where the side was.
//! - The numbers of a part of a millimetre and of one of a kilometre need another tolerance.
//! - `from` is a word of other languages, and `0` could count as not given.

use alchemesh_core::{AnalyticSurface, PolyMesh, Scene};
use alchemesh_lang::{eval_script, Dialect};

fn part(script: &str) -> PolyMesh {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let facts = scene.get_invariants("p").expect("the part exists");
    assert!(facts.watertight, "{script} has a hole in its surface");
    (**scene.get_part("p").expect("the part exists")).clone()
}

fn refused(script: &str) -> String {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).expect_err(script)
}

/// The same solid: the same box around it, the same volume, and every corner of one on the other.
fn assert_same(pulled: &str, made: &str) {
    let (a, b) = (part(pulled), part(made));
    let (one, other) = (a.aabb(), b.aabb());
    let near = 1e-6 * (other.max - other.min).len();
    assert!((one.min - other.min).len() < near && (one.max - other.max).len() < near, "{pulled}: {one:?}, not {other:?}");
    let (now, wanted) = (a.signed_volume(), b.signed_volume());
    assert!((now - wanted).abs() < 1e-6 * wanted, "{pulled} has {now}, not {wanted}");
    for (some, all) in [(&a, &b), (&b, &a)] {
        for v in &some.verts {
            let is_on = all.verts.iter().any(|w| (*v - *w).len() < near)
                || (0..all.faces.len()).any(|f| {
                    let normal = all.face_normal(f);
                    (*v - all.verts[all.faces[f].verts[0]]).dot(normal).abs() < near
                });
            assert!(is_on, "{pulled}: {v:?} is on no side");
        }
    }
}

#[test]
fn each_side_goes_out_and_the_other_one_stays() {
    for (side, made) in [
        ("right", "box(70, 40, 24, at=(5, 0, 0))"),
        ("left", "box(70, 40, 24, at=(-5, 0, 0))"),
        ("back", "box(60, 50, 24, at=(0, 5, 0))"),
        ("front", "box(60, 50, 24, at=(0, -5, 0))"),
        ("top", "box(60, 40, 34, at=(0, 0, 5))"),
        ("bottom", "box(60, 40, 34, at=(0, 0, -5))"),
    ] {
        assert_same(&format!("p = box(60, 40, 24) | pull({side}, 10, from=0)"), &format!("p = {made}"));
    }
}

#[test]
fn rounds_keep_their_width_and_a_side_goes_in_too() {
    let rounded = |length: f64, at: f64| format!("p = box({length}, 40, 24, at=({at}, 0, 0)) | bevel(all, 3, segs=4)");
    assert_same("p = box(60, 40, 24) | bevel(all, 3, segs=4) | pull(right, 10, from=0)", &rounded(70.0, 5.0));
    assert_same("p = box(60, 40, 24) | bevel(all, 3, segs=4) | pull(right, -20, from=0)", &rounded(40.0, -10.0));
}

#[test]
fn a_hole_beyond_the_cut_goes_along_and_keeps_its_size() {
    let plate = |length: f64, at: f64, far: f64| format!("p = box({length}, 40, 6, at=({at}, 0, 0)) | cut(cyl(5, 20), at=[(-20, 0, 0), ({far}, 0, 0)])");
    assert_same("p = box(60, 40, 6) | cut(cyl(5, 20), at=[(-20, 0, 0), (20, 0, 0)]) | pull(right, 10, from=0)", &plate(70.0, 5.0, 30.0));
    assert_same("p = box(60, 40, 6) | cut(cyl(5, 20), at=[(-20, 0, 0), (20, 0, 0)]) | pull(left, 10, from=0)", "p = box(70, 40, 6, at=(-5, 0, 0)) | cut(cyl(5, 20), at=[(-30, 0, 0), (20, 0, 0)])");
}

#[test]
fn a_hole_along_the_way_gets_longer() {
    assert_same("p = cyl(10, 30, z0=0) | cut(cyl(4, 100)) | pull(top, 12, from=5)", "p = cyl(10, 42, z0=0) | cut(cyl(4, 100))");
}

#[test]
fn a_part_of_any_size_can_be_pulled() {
    for size in [1e-3, 1.0, 1e5] {
        let [w, d, by, long, at] = [60.0, 40.0, 10.0, 70.0, 5.0].map(|n| n * size);
        assert_same(&format!("p = box({w}, {d}, {d}) | pull(right, {by}, from=0)"), &format!("p = box({long}, {d}, {d}, at=({at}, 0, 0))"));
    }
}

#[test]
fn a_side_does_not_go_in_further_than_the_part_is_straight() {
    let plate = "p = box(60, 40, 6) | cut(cyl(5, 20), at=[(-20, 0, 0), (20, 0, 0)])";
    let error = refused(&format!("{plate} | pull(right, -30, from=0)"));
    // The holes end at -15 and begin at 15.
    assert!(error.contains("less than 30"), "{error}");
    part(&format!("{plate} | pull(right, -29, from=0)"));
}

#[test]
fn a_cut_through_something_round_or_leaning_is_refused() {
    for script in [
        "p = sphere(10) | pull(top, 5, from=1)",
        "p = cone(10, 4, 20) | pull(top, 5, from=0)",
        "p = cyl(10, 5) | pull(right, 5, from=3)",
        "p = box(60, 40, 6) | cut(cyl(5, 20)) | pull(right, 10, from=2)",
        "p = box(60, 40, 6) | rot(0, 0, 10) | pull(right, 10, from=0)",
        // A round begins on the cut itself.
        "p = box(60, 40, 24) | bevel(all, 3, segs=4) | pull(right, 10, from=27)",
    ] {
        let error = refused(script);
        assert!(error.contains("straight"), "{script}: {error}");
    }
}

#[test]
fn a_cut_outside_of_the_part_is_refused() {
    for from in [30, 31, -31] {
        let error = refused(&format!("p = box(60, 40, 24) | pull(right, 10, from={from})"));
        assert!(error.contains("-30") && error.contains("30"), "{error}");
    }
}

#[test]
fn a_call_without_its_cut_or_with_another_side_says_what_is_missing() {
    let error = refused("p = box(60, 40, 24) | pull(right, 10)");
    assert!(error.contains("from"), "{error}");
    let error = refused("p = box(60, 40, 24) | pull(sides, 10, from=0)");
    assert!(error.contains("right"), "{error}");
    let error = refused("p = box(60, 40, 24) | pull(right, 1/0, from=0)");
    assert!(!error.is_empty());
}

#[test]
fn colours_stay_on_their_faces() {
    let script = "p = box(60, 40, 24) | color(0.2, 0.2, 0.2) | color(1, 0, 0, faces=right)";
    let (before, after) = (part(script), part(&format!("{script} | pull(right, 10, from=0)")));
    let paint = |mesh: &PolyMesh| mesh.faces.iter().map(|face| (face.mat_id, face.tags.clone())).collect::<Vec<_>>();
    assert_eq!(paint(&before), paint(&after));
}

#[test]
fn what_a_step_file_says_of_a_hole_goes_with_it() {
    let mesh = part("p = box(60, 40, 6) | cut(cyl(5, 20), at=[(-20, 0, 0), (20, 0, 0)]) | pull(right, 10, from=0)");
    let mut holes = Vec::new();
    for face in &mesh.faces {
        let Some(surface) = face.surface else { continue };
        let surface = mesh.surfaces[surface.id as usize];
        for v in &face.verts {
            let off = surface.signed_distance(mesh.verts[*v]).abs();
            assert!(off < 1e-6, "{:?} is {off} from {surface:?}", mesh.verts[*v]);
        }
        if let AnalyticSurface::Cylinder { origin, .. } = surface {
            holes.push(origin.x.round() as i64);
        }
    }
    holes.sort_unstable();
    holes.dedup();
    assert_eq!(holes, [-20, 30]);
}

#[test]
fn a_ball_with_a_flat_band_gets_longer_and_is_no_ball_in_a_step_file() {
    // An odd number of rings leaves a band around the middle that goes straight up.
    let mesh = part("p = sphere(10, segs=32, rings=17) | pull(top, 5, from=0)");
    let size = mesh.aabb().max - mesh.aabb().min;
    assert!((size.z - 25.0).abs() < 1e-6, "{size:?}");
    for face in &mesh.faces {
        if let Some(surface) = face.surface {
            for v in &face.verts {
                assert!(mesh.surfaces[surface.id as usize].signed_distance(mesh.verts[*v]).abs() < 1e-6);
            }
        }
    }
}

#[test]
fn a_label_beyond_the_cut_goes_along() {
    let mesh = part(r#"p = box(60, 40, 24) | decal_anchor("logo", at=(30, 0, 0), normal=(1, 0, 0), size=(5, 5, 1)) | decal_anchor("mark", at=(-30, 0, 0), normal=(-1, 0, 0), size=(5, 5, 1)) | pull(right, 10, from=0)"#);
    assert_eq!(mesh.decal_anchors().iter().map(|a| a.origin.x).collect::<Vec<_>>(), [40.0, -30.0]);
}

#[test]
fn a_script_with_a_pull_of_its_own_still_works() {
    let own = "def pull(shape, by) = shape | move(by, 0, 0)\n";
    for call in ["box(2, 2, 2) | pull(5)", "pull(box(2, 2, 2), 5)"] {
        assert_same(&format!("{own}p = {call}"), "p = box(2, 2, 2, at=(5, 0, 0))");
    }
}

/// 1.1 * 7 - 5 is 2.700000000000001 for a computer, and so are the ends of a box there.
#[test]
fn a_cut_outside_of_the_part_reads_short_numbers() {
    let error = refused("p = box(1, 1, 1, at=(1.1*7 - 5, 0, 0)) | pull(right, 1, from=1.1*3 + 2)");
    assert!(error.contains("from=5.3 ") && error.contains("x=2.2 to 3.2"), "{error}");
}
