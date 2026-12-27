//! One edge of a part: the rim of a cut on one face, and another radius on an edge that is round already.

use alchemesh_core::math::Vec3;
use alchemesh_core::{MeshInvariants, PolyMesh, Scene};
use alchemesh_lang::{eval_script, Dialect};
use std::f64::consts::PI;

fn run(script: &str) -> Result<(PolyMesh, MeshInvariants, Vec<String>), String> {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let seen = eval_script(&mut scene, Dialect::Pipe, script)?;
    let mesh = scene.get_part("p").map_err(|e| e.to_string())?;
    Ok(((**mesh).clone(), seen.parts["p"].clone(), seen.warnings.clone()))
}
fn part(script: &str) -> (PolyMesh, MeshInvariants) {
    let (mesh, inv, warnings) = run(script).unwrap_or_else(|e| panic!("{script}: {e}"));
    assert!(warnings.is_empty(), "{script}: {warnings:?}");
    assert!(inv.watertight && inv.non_manifold_edges == 0, "{script}: {inv:?}");
    (mesh, inv)
}

/// The corners of the slice at `x`, in the quarter that looks to -Y and +Z from `(y, z)`: how many are at
/// `r` from there, and how far the others are. A slice also crosses the diagonals of the flat strips.
fn slice_of_the_arc(mesh: &PolyMesh, x: f64, (y, z): (f64, f64), r: f64) -> (usize, f64) {
    let mut at: Vec<(f64, f64)> = Vec::new();
    for face in &mesh.faces {
        for (i, &from) in face.verts.iter().enumerate() {
            let (a, b) = (mesh.verts[from], mesh.verts[face.verts[(i + 1) % face.verts.len()]]);
            if a.x < x && b.x > x {
                let p = a + (b - a) * ((x - a.x) / (b.x - a.x));
                at.push((p.y, p.z));
            }
        }
    }
    let off: Vec<f64> = at.iter().filter(|p| p.0 < y - 1e-6 && p.1 > z + 1e-6).map(|p| ((p.0 - y).hypot(p.1 - z) - r).abs()).collect();
    (off.iter().filter(|o| **o < 1e-5).count(), off.iter().fold(0.0, |a, b| a.max(*b)))
}

/// Corners of one mesh that the other one has not.
fn moved(from: &PolyMesh, to: &PolyMesh, stays: impl Fn(&Vec3) -> bool) -> usize {
    from.verts.iter().filter(|v| stays(v)).filter(|v| !to.verts.iter().any(|w| (**v - *w).len() < 1e-6)).count()
}

const SEAT: &str = "p = box(1755, 700, 140) | bevel(all, 45, segs=3)";
/// What a quarter of a circle of radius `r` leaves of the square around it, drawn with `n` lines.
fn left_over(r: f64, n: f64) -> f64 {
    r * r * (1.0 - n * (PI / 2.0 / n).sin() / 2.0)
}

#[test]
fn the_rim_of_a_cut_on_one_face_leaves_the_other_rim_sharp() {
    let (_, plain) = part("p = box(40, 40, 10) | cut(cyl(5, 20, segs=64) | move(8, 6, 0)) | cut(cyl(2, 20, segs=32) | move(-8, 6, 0))");
    let (mesh, inv) = part("p = box(40, 40, 10) | cut(cyl(2, 20, segs=32) | move(-8, 6, 0)) | cut(cyl(5, 20, segs=64) | move(8, 6, 0)) | bevel(seam(top), 1)");
    let widest = |z: f64| {
        let ring = mesh.verts.iter().filter(|v| (v.z - z).abs() < 1e-9 && (v.x - 8.0).hypot(v.y - 6.0) < 8.0);
        ring.map(|v| (v.x - 8.0).hypot(v.y - 6.0)).fold(0.0, f64::max)
    };
    assert!((widest(5.0) - 6.0).abs() < 0.02, "the top rim is {}", widest(5.0));
    assert!((widest(-5.0) - 5.0).abs() < 1e-9, "the bottom rim is {}", widest(-5.0));
    // A cone of 1 by 1 around a hole of 5: pi x (5 x 1 + 1 / 3).
    let taken = plain.volume - inv.volume;
    assert!((taken - PI * (5.0 + 1.0 / 3.0)).abs() < 0.1, "took {taken}");
}

/// The second cut touches a few faces of a part with many. Those and the others keep the step they come from.
#[test]
fn the_seam_is_the_rim_of_the_last_cut_only() {
    let holes = "p = box(40, 40, 10) | cut(cyl(2, 20, segs=32) | move(-8, 6, 0)) | cut(cyl(5, 20, segs=64) | move(8, 6, 0))";
    let (mesh, _) = part(holes);
    let rim = |v: &Vec3| ((v.x - 8.0).hypot(v.y - 6.0) - 5.0).abs() < 1e-6;
    let edges = alchemesh_core::EdgeSelector::Seam.select(&mesh);
    assert_eq!(edges.len(), 128);
    assert!(edges.iter().all(|&(a, b)| rim(&mesh.verts[a]) && rim(&mesh.verts[b])));
}

#[test]
fn a_seam_that_no_face_like_that_touches_says_so() {
    let error = run("p = box(40, 40, 10) | cut(cyl(5, 20)) | bevel(seam(front), 1)").unwrap_err();
    assert!(error.contains("matched 0 edges"), "{error}");
}

#[test]
fn one_round_edge_gets_a_smaller_radius_and_the_other_eleven_stay() {
    let (before, plain) = part(SEAT);
    let (mesh, inv) = part(&format!("{SEAT} | bevel(between(front, top), 20, segs=8)"));
    // The front is at -350 and the top at 70.
    let (corners, off) = slice_of_the_arc(&mesh, 3.0, (-330.0, 50.0), 20.0);
    assert!(corners == 7 && off < 0.11, "{corners} corners, {off} away");
    assert_eq!(moved(&before, &mesh, |v| v.y > -300.0 || v.z < 20.0), 0);
    assert_eq!((inv.bbox_min, inv.bbox_max), (plain.bbox_min, plain.bbox_max));
    // Most of the edge is a prism, and at each end the rounds of the neighbours go on.
    let more = left_over(45.0, 3.0) - left_over(20.0, 8.0);
    let gained = inv.volume - plain.volume;
    assert!(gained > more * (1755.0 - 90.0) && gained < more * 1755.0, "gained {gained}, and the prism is {}", more * 1755.0);
}

#[test]
fn one_round_edge_gets_a_larger_radius() {
    let (before, plain) = part(SEAT);
    let (mesh, inv) = part(&format!("{SEAT} | bevel(between(front, top), 60, segs=8)"));
    assert_eq!(moved(&before, &mesh, |v| v.y > -285.0 || v.z < 5.0), 0);
    let less = left_over(60.0, 8.0) - left_over(45.0, 3.0);
    let lost = plain.volume - inv.volume;
    assert!(lost > less * (1755.0 - 120.0) && lost < less * 1755.0, "lost {lost}, and the prism is {}", less * 1755.0);
}

/// Where the new round meets the rounds of the other two edges, the surface goes on without a ridge.
#[test]
fn the_corner_at_the_end_of_the_new_round_is_smooth() {
    for (first, width) in [("45, segs=8", 20.0), ("45, segs=8", 44.0), ("45, segs=8", 60.0), ("30, segs=6", 10.0)] {
        let part = |more: &str| part(&format!("p = box(400, 300, 140) | bevel(all, {first}){more}")).0;
        let sharpest = |mesh: &PolyMesh| {
            let near = |v: usize| mesh.verts[v].y < -90.0 && mesh.verts[v].z > 10.0;
            let edges = mesh.build_adjacency().edge_faces;
            let turns = edges.iter().filter(|((a, b), faces)| near(*a) && near(*b) && faces.len() == 2);
            turns.map(|(_, faces)| mesh.dihedral_angle(faces[0], faces[1]).to_degrees()).fold(0.0, f64::max)
        };
        let (plain, new) = (sharpest(&part("")), sharpest(&part(&format!(" | bevel(between(front, top), {width}, segs=8)"))));
        // A larger ball does not fit into the corner of the smaller ones, and leaves a low line there.
        let most = if width > 45.0 { 35.0 } else { plain.max(90.0 / 8.0) + 12.0 };
        assert!(new < most, "{first} and then {width}: {new:.1} degrees, and {plain:.1} before");
    }
}

/// People go on from one edge to the next, and come back to the first one.
#[test]
fn after_one_edge_its_neighbours_and_the_same_edge_get_their_widths_too() {
    let first = "p = box(60, 40, 10) | bevel(all, 2, segs=3) | bevel(between(front, top), ";
    let slice = |mesh: &PolyMesh, r: f64| slice_of_the_arc(mesh, 0.3, (-20.0 + r, 5.0 - r), r);
    for one in [1.0, 4.0] {
        for edge in ["between(left, top)", "between(right, top)", "between(front, left)", "between(front, right)"] {
            for two in [1.0, 3.0] {
                let script = format!("{first}{one}, segs=8) | bevel({edge}, {two}, segs=8)");
                let (mesh, _) = part(&script);
                let (on, off) = slice(&mesh, one);
                assert!(on >= 7 && off < 0.02 * one, "{script}: {on} corners, and one is {off} away");
            }
        }
        for two in [0.5, 2.0, 3.0] {
            let script = format!("{first}{one}, segs=8) | bevel(between(front, top), {two}, segs=8)");
            let (on, off) = slice(&part(&script).0, two);
            assert!(on >= 7 && off < 0.02 * two, "{script}: {on} corners, and one is {off} away");
        }
    }
}

#[test]
fn a_round_edge_becomes_a_chamfer_and_a_chamfer_becomes_round() {
    let ends = |first: &str, second: &str| part(&format!("p = box(100, 100, 100) | bevel(between(front, top), {first}) | bevel(between(front, top), {second})")).1.volume;
    let only = |one: &str| part(&format!("p = box(100, 100, 100) | bevel(between(front, top), {one})")).1.volume;
    for (first, second) in [("20, segs=6", "10"), ("10", "20, segs=6"), ("20, segs=6", "15"), ("20", "20, segs=8"), ("5, segs=2", "30, segs=8")] {
        let (twice, once) = (ends(first, second), only(second));
        assert!((twice - once).abs() < 1e-3, "{first} and then {second}: {twice}, and alone {once}");
    }
}

/// The edge is where it was: the size and the holes that come later change nothing about its name.
#[test]
fn the_name_of_the_edge_holds_when_the_part_changes() {
    for script in [
        "p = box(2100, 700, 140) | bevel(all, 45, segs=3) | bevel(between(front, top), 20, segs=8)",
        "p = box(1755, 700, 140) | bevel(all, 45, segs=3) | bevel(between(front, top), 20, segs=8) | cut(cyl(40, 400))",
        "p = box(1755, 700, 140) | bevel(all, 45, segs=3) | rot(0, 0, 30) | rot(0, 0, -30) | bevel(between(front, top), 20, segs=8)",
        "p = box(1.755, 0.7, 0.14) | bevel(all, 0.045, segs=3) | bevel(between(front, top), 0.02, segs=8) | scale(1000, 1000, 1000)",
    ] {
        let (mesh, _) = part(script);
        let (corners, off) = slice_of_the_arc(&mesh, 3.0, (-330.0, 50.0), 20.0);
        assert!(corners == 7 && off < 0.11, "{script}: {corners} corners, {off} away");
    }
}

/// A hole through the round has no edge to go back to on both sides of it.
#[test]
fn a_round_that_something_cuts_through_is_refused_with_the_way_out() {
    let error = run("p = box(200, 100, 100) | bevel(all, 20, segs=4) | cut(cyl(8, 300)  | move(0, -45, 0)) | bevel(between(front, top), 10, segs=4)").unwrap_err();
    assert!(error.contains("already round") && error.contains("first"), "{error}");
}

#[test]
fn a_round_that_does_not_close_is_refused_with_a_width_that_does() {
    let with = |width: &str| {
        run(&format!(
            "p = extrude2d([(-40,-30), (28.52,-30), (40,30), (-40,30)], 0, 47.9) | bevel(all, 2.847, segs=6) | bevel(between(back, top), {width}, segs=1)"
        ))
    };
    let error = with("2.84").unwrap_err();
    assert!(!error.contains("hull") && !error.contains("manifold"), "{error}");
    let width = error.split("such as ").nth(1).unwrap_or_else(|| panic!("no width to try: {error}")).trim();
    with(width).unwrap_or_else(|e| panic!("{width}: {e}"));
}

/// A smaller radius puts material into the corner. A hole from below that ends there must not go away without a word.
#[test]
fn a_hole_that_ends_under_the_corner_is_refused_and_one_farther_in_stays() {
    let script = |cut: &str| format!("p = box(400, 300, 140) | bevel(all, 45, segs=8){cut} | bevel(between(front, top), 20, segs=8)");
    let hole = |y: f64| script(&format!(" | cut(cyl(4, 105, z0=-70, segs=64) | move(0, {y}, 0))"));
    let error = run(&hole(-115.0)).unwrap_err();
    assert!(error.contains("already round") && error.contains("first"), "{error}");
    let less = part(&script("")).1.volume - part(&hole(0.0)).1.volume;
    assert!((less / (PI * 16.0 * 105.0) - 1.0).abs() < 0.01, "{less}");
}
