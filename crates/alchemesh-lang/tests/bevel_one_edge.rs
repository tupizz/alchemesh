//! A bevel with several segments is round on any edge, wherever the edge ends.

use alchemesh_core::{MeshInvariants, PolyMesh, Scene};
use alchemesh_lang::{eval_script, Dialect};

fn part(script: &str) -> (PolyMesh, MeshInvariants) {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let seen = eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|e| panic!("{script}: {e}"));
    assert!(seen.warnings.is_empty(), "{script}: {:?}", seen.warnings);
    let mesh = scene.get_part("p").unwrap_or_else(|e| panic!("{script}: {e}"));
    ((**mesh).clone(), seen.parts["p"].clone())
}

/// The largest distance between the corners of the bevel and the cylinder of radius `r` that
/// touches both faces of the edge. The cylinder runs along Y through `(x, z)`.
fn off_the_cylinder(mesh: &PolyMesh, (x, z): (f64, f64), r: f64) -> f64 {
    let bevel = mesh.faces.iter().filter(|f| f.has_tag("bevel"));
    bevel.flat_map(|f| &f.verts).map(|&v| ((mesh.verts[v].x - x).hypot(mesh.verts[v].z - z) - r).abs()).fold(0.0, f64::max)
}

/// What a round edge of radius 20 takes from 100 mm of a right angle: 100 x 20² x (1 - pi / 4).
const ROUND: f64 = 8_584.07;
/// Six flat strips take a little more than the arc, and a flat chamfer takes 20,000.
const SIX_STRIPS: f64 = 400.0;

#[test]
fn the_edge_between_two_faces_is_round() {
    let (mesh, inv) = part(r#"p = box(100,100,100) | bevel(between("top","right"), 20, segs=6)"#);
    assert!(off_the_cylinder(&mesh, (30.0, 30.0), 20.0) < 1e-9);
    let taken = 1e6 - inv.volume;
    assert!((ROUND..ROUND + SIX_STRIPS).contains(&taken), "took {taken}");
    assert_eq!(inv.tags["bevel"], 6);
}

#[test]
fn one_segment_is_still_a_flat_chamfer() {
    let (_, inv) = part(r#"p = box(100,100,100) | bevel(between("top","right"), 20)"#);
    assert!((inv.volume - 980_000.0).abs() < 1e-6, "{}", inv.volume);
}

/// A cut leaves the flat faces in triangles, and the bevel has to end on all of them.
#[test]
fn an_edge_is_round_after_a_cut_through_its_faces() {
    let holes = [
        ("cyl(10, 200)", "a hole through the top"),
        ("cyl(10, 200, axis=y)", "a hole through the ends of the edge"),
    ];
    // 32 sides of a circle of radius 10, 100 deep.
    let hole = 100.0 * 16.0 * 100.0 * (std::f64::consts::PI / 16.0).sin();
    for (tool, what) in holes {
        let (mesh, inv) = part(&format!(
            r#"p = box(100,100,100) | cut({tool}) | bevel(between("max_z","max_x"), 20, segs=6)"#
        ));
        assert!(off_the_cylinder(&mesh, (30.0, 30.0), 20.0) < 1e-6, "{what}: not on the cylinder");
        let taken = 1e6 - hole - inv.volume;
        assert!((ROUND..ROUND + SIX_STRIPS).contains(&taken), "{what}: took {taken}");
    }
}

/// A hole in the side does not touch the rim, so the order of the two operations does not matter.
#[test]
fn a_whole_rim_is_equally_round_after_a_cut_in_the_side() {
    let [before, after] = [
        "p = box(100,100,100) | bevel(outer_rim, 8, segs=6) | cut(cyl(10, 200, axis=y))",
        "p = box(100,100,100) | cut(cyl(10, 200, axis=y)) | bevel(outer_rim, 8, segs=6)",
    ]
    .map(|script| part(script).1.volume);
    // The two place the points at other angles of the same arc, and the rim takes 11,000.
    assert!((before - after).abs() < 5.0, "{before} against {after}");
}

/// The end of the edge is a slanted face. The fillet is the same cylinder, cut by that face.
#[test]
fn an_edge_that_ends_on_a_slanted_face_is_round_and_the_face_stays_flat() {
    let (mesh, _) = part(
        r#"p = extrude2d([(0,0),(100,0),(60,100),(0,100)], 0, 50) | rot(0,0,90) | bevel(between("top","right"), 10, segs=6)"#,
    );
    // The turned part has its right side on x = 0 and its top on z = 50.
    assert!(off_the_cylinder(&mesh, (-10.0, 40.0), 10.0) < 1e-9);
    for (fi, face) in mesh.faces.iter().enumerate() {
        let (normal, start) = (mesh.face_normal(fi), mesh.verts[face.verts[0]]);
        let bend = face.verts.iter().map(|&v| (mesh.verts[v] - start).dot(normal).abs()).fold(0.0, f64::max);
        assert!(bend < 1e-9, "face {fi} {:?} is bent by {bend}", face.tags);
    }
}
