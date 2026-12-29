//! `subsurf` on a part that was cut, drilled or joined.
//!
//! A boolean leaves flat faces as long thin triangles between the holes and the outline. How those
//! triangles run is an accident, so it must not show in the smooth shape.

use std::collections::HashMap;

use alchemesh_core::math::Vec3;
use alchemesh_core::mesh::PolyMesh;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

const TWO_HOLES: &str = "box(12, 8, 1) | cut(cyl(1, 2, at=(-3, 0, 0))) | cut(cyl(1, 2, at=(3, 0, 0)))";
/// Two rows of ten holes, one cut after another.
fn twenty_holes() -> String {
    let mut script = "box(12, 8, 1)".to_owned();
    for (x, y) in twenty_centers() {
        script.push_str(&format!(" | cut(cyl(0.2, 2, at=({x}, {y}, 0)))"));
    }
    script
}

fn twenty_centers() -> Vec<(f64, f64)> {
    [-2.0, 2.0].iter().flat_map(|&y| (0..10).map(move |i| (f64::from(i) - 4.5, y))).collect()
}

/// The part of a script in strict mode, which also refuses a surface that crosses itself. A warning
/// is an error here.
fn part(expression: &str) -> Result<PolyMesh, String> {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let seen = eval_script(&mut scene, Dialect::Pipe, &format!("p = {expression}"))
        .map_err(|error| format!("{expression}: {error}"))?;
    if !seen.warnings.is_empty() {
        return Err(format!("{expression}: {:?}", seen.warnings));
    }
    scene.get_part("p").map(|mesh| (**mesh).clone()).map_err(|error| error.to_string())
}

fn triangles(mesh: &PolyMesh) -> Vec<[Vec3; 3]> {
    (0..mesh.faces.len())
        .flat_map(|fi| mesh.triangulate_face(fi).into_iter().map(|t| t.map(|v| mesh.verts[v])).collect::<Vec<_>>())
        .collect()
}

/// The points that a face with the tag shares with the wall of the round hole at `(x, y)`.
fn rim(mesh: &PolyMesh, tag: &str, (x, y): (f64, f64), reach: f64) -> Vec<f64> {
    let mut on = vec![(false, false); mesh.verts.len()];
    for face in &mesh.faces {
        for &v in &face.verts {
            on[v].0 |= face.has_tag(tag);
            on[v].1 |= face.has_tag("side");
        }
    }
    let radius = |p: Vec3| (p.x - x).hypot(p.y - y);
    mesh.verts.iter().zip(on).filter(|(p, on)| on.0 && on.1 && radius(**p) < reach).map(|(p, _)| radius(*p)).collect()
}

fn assert_round(mesh: &PolyMesh, center: (f64, f64), radius: f64, what: &str) {
    for tag in ["top", "bottom"] {
        let radii = rim(mesh, tag, center, 2.0 * radius);
        assert!(radii.len() >= 32, "{what}: {} points on the {tag} rim at {center:?}", radii.len());
        let (low, high) = radii.iter().fold((f64::MAX, 0.0_f64), |(low, high), r| (low.min(*r), high.max(*r)));
        let mean = radii.iter().sum::<f64>() / radii.len() as f64;
        assert!(high - low <= 0.05 * mean, "{what}: {tag} rim at {center:?} goes from {low:.4} to {high:.4}");
        assert!((mean / radius - 1.0).abs() < 0.25, "{what}: {tag} rim at {center:?} has a mean radius of {mean:.4}");
    }
}

/// Where the vertical line at `(x, y)` meets the part, from the bottom to the top.
fn heights(tris: &[[Vec3; 3]], x: f64, y: f64) -> Vec<f64> {
    let mut found: Vec<f64> = tris
        .iter()
        .filter_map(|[a, b, c]| {
            let area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
            let u = ((b.x - x) * (c.y - y) - (b.y - y) * (c.x - x)) / area;
            let v = ((c.x - x) * (a.y - y) - (c.y - y) * (a.x - x)) / area;
            let w = 1.0 - u - v;
            (area.abs() > 1e-12 && u >= 0.0 && v >= 0.0 && w >= 0.0).then_some(a.z * u + b.z * v + c.z * w)
        })
        .collect();
    found.sort_by(f64::total_cmp);
    found
}

/// A plate from -0.5 to 0.5 keeps both faces flat at each of these places, within 1% of its thickness.
fn assert_flat(mesh: &PolyMesh, places: &[(f64, f64)], what: &str) {
    let tris = triangles(mesh);
    for &(x, y) in places {
        // Off the lines of a regular script, where the line would meet two triangles at once.
        let at = heights(&tris, x + 0.001_37, y + 0.000_73);
        let (low, high) = (at.first().copied().unwrap_or(f64::NAN), at.last().copied().unwrap_or(f64::NAN));
        assert!((low + 0.5).abs() <= 0.01 && (high - 0.5).abs() <= 0.01, "{what}: at ({x}, {y}) it goes from {low:.4} to {high:.4}");
    }
}

/// The places of a grid over the 12 x 8 plate at least `gap` away from its outline and from every hole.
fn far_places(holes: &[(f64, f64)], radius: f64, gap: f64) -> Vec<(f64, f64)> {
    let grid = (-22..=22).flat_map(|i| (-14..=14).map(move |j| (f64::from(i) * 0.25, f64::from(j) * 0.25)));
    grid.filter(|(x, y)| {
        6.0 - x.abs() >= gap
            && 4.0 - y.abs() >= gap
            && holes.iter().all(|(hx, hy)| (x - hx).hypot(y - hy) >= radius + gap)
    })
    .collect()
}

fn distance_to_triangle(p: Vec3, [a, b, c]: [Vec3; 3]) -> f64 {
    let normal = (b - a).cross(c - a);
    let inside = [(a, b), (b, c), (c, a)].iter().all(|(s, e)| (*e - *s).cross(p - *s).dot(normal) >= 0.0);
    if inside && normal.len() > 1e-15 {
        return (p - a).dot(normal.normalized()).abs();
    }
    [(a, b), (b, c), (c, a)]
        .iter()
        .map(|(s, e)| {
            let along = *e - *s;
            let t = ((p - *s).dot(along) / along.len_sq().max(1e-30)).clamp(0.0, 1.0);
            (p - (*s + along * t)).len()
        })
        .fold(f64::MAX, f64::min)
}

/// The largest distance from a point of the mesh, moved by `mirror`, to the surface of the mesh.
/// A point with nothing within `reach` counts as infinitely far.
fn worst_mirror_distance(mesh: &PolyMesh, reach: f64, mirror: fn(Vec3) -> Vec3) -> f64 {
    let cell = |at: f64| (at * 4.0).floor() as i32;
    let mut near: HashMap<(i32, i32), Vec<[Vec3; 3]>> = HashMap::new();
    for t in triangles(mesh) {
        let low = |of: fn(&Vec3) -> f64| cell(t.iter().map(of).fold(f64::MAX, f64::min) - reach);
        let high = |of: fn(&Vec3) -> f64| cell(t.iter().map(of).fold(f64::MIN, f64::max) + reach);
        for x in low(|p| p.x)..=high(|p| p.x) {
            for y in low(|p| p.y)..=high(|p| p.y) {
                near.entry((x, y)).or_default().push(t);
            }
        }
    }
    let distance = |p: Vec3| {
        let candidates = near.get(&(cell(p.x), cell(p.y))).into_iter().flatten();
        candidates.map(|t| distance_to_triangle(p, *t)).fold(f64::INFINITY, f64::min)
    };
    mesh.verts.iter().map(|v| distance(mirror(*v))).fold(0.0, f64::max)
}

/// The largest angle between two faces that share an edge, in degrees.
fn sharpest_edge(mesh: &PolyMesh) -> f64 {
    let sharpest = mesh
        .build_adjacency()
        .edge_faces
        .values()
        .filter(|faces| faces.len() == 2)
        .map(|faces| mesh.face_normal(faces[0]).dot(mesh.face_normal(faces[1])))
        .fold(1.0, f64::min);
    sharpest.acos().to_degrees()
}

#[test]
fn two_holes_stay_round_in_a_flat_plate() {
    let holes = [(-3.0, 0.0), (3.0, 0.0)];
    for levels in [1, 2] {
        let mesh = part(&format!("{TWO_HOLES} | subsurf({levels})")).expect("a closed plate without warnings");
        let what = format!("subsurf({levels})");
        for hole in holes {
            assert_round(&mesh, hole, 1.0, &what);
        }
        assert_flat(&mesh, &far_places(&holes, 1.0, 0.75), &what);
    }
}

#[test]
fn twenty_holes_stay_round_in_a_flat_plate() {
    for levels in [1, 2] {
        let mesh = part(&format!("{} | subsurf({levels})", twenty_holes())).expect("a closed plate without warnings");
        let what = format!("subsurf({levels})");
        for hole in twenty_centers() {
            assert_round(&mesh, hole, 0.2, &what);
        }
        assert_flat(&mesh, &far_places(&twenty_centers(), 0.2, 0.75), &what);
    }
}

#[test]
fn a_symmetric_plate_stays_symmetric() {
    for levels in [1, 2] {
        let mesh = part(&format!("{TWO_HOLES} | subsurf({levels})")).expect("a closed plate without warnings");
        let in_x = worst_mirror_distance(&mesh, 0.12, |p| Vec3::new(-p.x, p.y, p.z));
        let in_y = worst_mirror_distance(&mesh, 0.12, |p| Vec3::new(p.x, -p.y, p.z));
        // 1% of the 12 mm of the plate.
        assert!(in_x <= 0.12 && in_y <= 0.12, "subsurf({levels}): {in_x:.4} from its mirror in x, {in_y:.4} in y");
    }
}

/// Parts that a plate of 12 x 8 x 1 becomes, with places where nothing was cut or added.
const OTHERS: [(&str, &str); 4] = [
    ("blind hole", "box(12, 8, 1) | cut(cyl(1, 1, at=(0, 0, 0.5)))"),
    ("hole near the edge", "box(12, 8, 1) | cut(cyl(1, 2, at=(0, 2.8, 0)))"),
    ("round boss", "box(12, 8, 1) | add(cyl(1, 2, at=(0, 0, 1)))"),
    ("turned", "box(12, 8, 1) | rot(0, 0, 30) | cut(cyl(1, 2)) | rot(0, 0, -30)"),
];

#[test]
fn other_cuts_and_joins_come_out_smooth() {
    for (what, script) in OTHERS {
        let mesh = part(&format!("{script} | subsurf(2)")).expect("a closed part without warnings");
        assert_flat(&mesh, &[(4.0, 0.0), (-4.0, 0.0), (4.0, 2.5), (-4.0, 2.5), (4.0, -2.5), (-4.0, -2.5), (0.0, -2.5)], what);
        // Two steps share the 90 degrees of a corner between several edges.
        let sharpest = sharpest_edge(&mesh);
        assert!(sharpest < 45.0, "{what}: an edge of {sharpest:.1} degrees is left");
    }
}

/// Cuts that leave little room beside an outline, or a round side in pieces.
#[test]
fn tight_and_crossing_cuts_stay_closed() {
    for script in [
        "cyl(3, 2) | cut(cyl(0.5, 8) | rot(90, 0, 0)) | subsurf(2)",
        "box(12, 8, 1) | cut(cyl(1, 1, at=(0, 0, 0.99))) | subsurf(2)",
        "box(12, 8, 1) | cut(cyl(1, 2)) | subsurf(1) | subsurf(1)",
        "sphere(2) | cut(box(10, 10, 2, at=(0, 0, 1.5))) | cut(cyl(0.5, 9)) | subsurf(2)",
        "box(12, 8, 1) | cut(cyl(1, 2, at=(0, 2.99, 0))) | subsurf(2)",
    ] {
        part(script).expect("a closed part without warnings");
    }
}

#[test]
fn round_holes_stay_round_wherever_they_are() {
    let mesh = part(&format!("{} | subsurf(2)", OTHERS[1].1)).expect("a hole near the edge");
    assert_round(&mesh, (0.0, 2.8), 1.0, OTHERS[1].0);
    let mesh = part(&format!("{} | subsurf(2)", OTHERS[3].1)).expect("a turned plate");
    assert_round(&mesh, (0.0, 0.0), 1.0, OTHERS[3].0);
}

#[test]
fn smoothing_a_drilled_plate_keeps_what_its_faces_are() {
    let cut = format!("{TWO_HOLES} | mat(\"steel\", color=(0.5, 0.6, 0.8)) | vcolor(color=(0, 0, 1)) | vcolor(color=(1, 0, 0), faces=top)");
    let before = part(&cut).expect("a drilled plate");
    let after = part(&format!("{cut} | subsurf(2)")).expect("a smooth drilled plate");
    let names = |mesh: &PolyMesh| {
        let mut names: Vec<String> = mesh.faces.iter().flat_map(|f| f.tags.iter().map(|t| t.as_str().to_owned())).collect();
        names.sort();
        names.dedup();
        names
    };
    assert_eq!(names(&before), names(&after));
    assert_eq!(before.materials.len(), after.materials.len());
    let steel = before.faces[0].mat_id;
    for (fi, face) in after.faces.iter().enumerate() {
        assert_eq!(face.mat_id, steel, "face {fi}");
        let painted = if face.has_tag("top") { [1.0, 0.0, 0.0] } else { [0.0, 0.0, 1.0] };
        assert_eq!(face.colors.len(), face.verts.len(), "face {fi}");
        assert!(face.colors.iter().all(|c| c[..3] == painted), "face {fi} {:?} has {:?}", face.tags, face.colors);
        // A face of the top looks up, and stays on the top.
        if face.has_tag("top") {
            assert!(after.face_normal(fi).z > 0.0 && after.face_centroid(fi).z > 0.0, "face {fi}");
        }
    }
    // Rounding the edges takes a little from 96 - 2 pi, and adds nothing.
    let full = 96.0 - 2.0 * std::f64::consts::PI;
    let volume = after.signed_volume();
    assert!(volume < full * 1.01 && volume > full * 0.9, "volume {volume:.3} of {full:.3}");
}

#[test]
fn a_gradient_goes_on_across_the_new_faces() {
    // Red goes from 0 at the left side to 1 at the right one.
    let mut mesh = part(TWO_HOLES).expect("a drilled plate");
    for face in &mut mesh.faces {
        face.colors = face.verts.iter().map(|&v| [((mesh.verts[v].x + 6.0) / 12.0) as f32, 0.0, 0.0, 1.0]).collect();
    }
    let smooth = alchemesh_core::ops::subsurf_catmull_clark(&mesh, 1, 9);
    for face in smooth.faces.iter().filter(|face| face.has_tag("top")) {
        for (&v, color) in face.verts.iter().zip(&face.colors) {
            let expected = (smooth.verts[v].x + 6.0) / 12.0;
            // Rounding moves a point by less than the 1 mm of the thickness, or sideways along an edge.
            assert!((f64::from(color[0]) - expected).abs() < 0.13, "red {} at x = {:.3}", color[0], smooth.verts[v].x);
        }
    }
}

/// One step gives a face to each corner, and each step after it gives four to each face. Another
/// count means that the mesh was changed before it was smoothed.
#[test]
fn parts_without_a_cut_are_smoothed_as_they_are() {
    for script in [
        "box(3, 2, 1)",
        "cyl(1, 2)",
        "cone(1, 0, 2)",
        "sphere(1)",
        "torus(2, 0.5)",
        "loft([(0, [(0,0),(3,0),(3,1),(1,1),(1,3),(0,3)]), (1, [(0,0),(3,0),(3,1),(1,1),(1,3),(0,3)]), (2, [(0,0),(3,0),(3,1),(1,1),(1,3),(0,3)])])",
        "revolve([(0,0),(1,0),(1,2),(0,2)])",
        "revolve([(0,0),(1,0),(2,0),(2,2),(1,2),(0,2)])",
        "revolve([(1,0),(2,0),(2,1),(1,1),(1,0)])",
        "revolve([(1,0),(1.3,0),(1.6,0),(2,0),(2,1),(1,1),(1,0)])",
    ] {
        let before = part(script).expect("a part");
        let corners: usize = before.faces.iter().map(|f| f.verts.len()).sum();
        for (levels, faces) in [(1, corners), (2, 4 * corners)] {
            let after = alchemesh_core::ops::subsurf_catmull_clark(&before, levels, 9);
            assert_eq!(after.faces.len(), faces, "{script} | subsurf({levels})");
        }
    }
}

/// What has no wrinkles without help is smoothed as it is: a box that `shell` made hollow, and flat
/// faces that a cut left in pieces with four corners. Each step gives a face to each corner, and another
/// count means that the flat faces were made again.
#[test]
fn square_parts_become_round_as_a_whole() {
    for script in [
        "box(3, 2, 1) | shell(0.02)",
        "box(3, 2, 1) | shell(0.1)",
        "box(3, 2, 1) | shell(0.4)",
        "box(3, 2, 1) | shell(0.1) | rot(10, 20, 30)",
        "box(12, 8, 1) | cut(box(2, 2, 2))",
        "box(12, 8, 1) | cut(box(2, 2, 2, at=(3, 1, 0)))",
        "box(12, 8, 1) | cut(box(2, 2, 1, at=(0, 0, 0.5)))",
        "box(12, 8, 1) | add(box(2, 2, 2, at=(0, 0, 1)))",
        "box(5, 1, 1) | add(box(1, 5, 1))",
    ] {
        let mut scene = Scene::new();
        eval_script(&mut scene, Dialect::Pipe, &format!("p = {script}")).expect(script);
        let before = (**scene.get_part("p").expect("a part")).clone();
        let corners: usize = before.faces.iter().map(|f| f.verts.len()).sum();
        let after = alchemesh_core::ops::subsurf_catmull_clark(&before, 2, 9);
        assert_eq!(after.faces.len(), 4 * corners, "{script}");
    }
}

/// A flat ring with `n` points on each of its two outlines, in triangles, and its two walls.
fn ring(n: usize) -> PolyMesh {
    let mut mesh = PolyMesh::new();
    for (radius, z) in [(2.0, 0.0), (1.0, 0.0), (2.0, 0.5), (1.0, 0.5)] {
        for i in 0..n {
            let (y, x) = (i as f64 / n as f64 * std::f64::consts::TAU).sin_cos();
            mesh.add_vert(Vec3::new(radius * x, radius * y, z));
        }
    }
    for i in 0..n {
        let j = (i + 1) % n;
        let [low, low_in, high, high_in] = [0, n, 2 * n, 3 * n];
        for face in [
            [high + i, high + j, high_in + i],
            [high + j, high_in + j, high_in + i],
            [low + i, low_in + i, low + j],
            [low + j, low_in + i, low_in + j],
        ] {
            mesh.faces.push(alchemesh_core::mesh::Face::new(&face[..], 0, 0));
        }
        for face in [[low + i, low + j, high + j, high + i], [low_in + j, low_in + i, high_in + i, high_in + j]] {
            mesh.faces.push(alchemesh_core::mesh::Face::new(&face[..], 0, 0));
        }
    }
    mesh
}

/// The time to even out a flat face grows with the square of its edges, and nothing else limits it: an
/// outline of text or from a drawing can have tens of thousands. Such a part is smoothed as it is.
#[test]
fn a_flat_face_with_too_many_edges_is_smoothed_as_it_is() {
    for (n, as_it_is) in [(64, false), (512, false), (2500, true), (40_000, true)] {
        let before = ring(n);
        let corners: usize = before.faces.iter().map(|f| f.verts.len()).sum();
        let after = alchemesh_core::ops::subsurf_catmull_clark(&before, 1, 9);
        assert_eq!(after.faces.len() == corners, as_it_is, "{n} points on each outline");
    }
}

/// `shell` leaves long thin triangles on a round cup, whatever its wall. They must not show.
#[test]
fn a_round_cup_stays_round() {
    for wall in [0.03, 0.1, 0.5] {
        let script = format!("cyl(1, 2) | shell({wall}) | subsurf(2)");
        let mesh = part(&script).expect("a closed cup without warnings");
        for mirror in [|p: Vec3| Vec3::new(-p.x, p.y, p.z), |p: Vec3| Vec3::new(p.x, -p.y, p.z)] {
            let off = worst_mirror_distance(&mesh, 0.02, mirror);
            assert!(off <= 0.02, "{script}: {off:.4} from its mirror");
        }
        // The outside keeps the radius of a cylinder with 64 sides, away from the rounded rims.
        for p in mesh.verts.iter().filter(|p| p.z.abs() < 0.4 && p.x.hypot(p.y) > 1.0 - 0.4 * wall) {
            assert!((p.x.hypot(p.y) - 1.0).abs() < 0.01, "{script}: a radius of {:.4}", p.x.hypot(p.y));
        }
    }
}

/// A rim as wide everywhere is not a bowl when the hole goes through, or when something stands on it.
#[test]
fn round_parts_with_a_hole_or_a_boss_stay_flat() {
    for (script, places) in [
        ("cyl(3, 1) | cut(cyl(1, 2))", [(2.0, 0.0), (0.0, 2.0), (-2.0, 0.0), (0.0, -2.0)]),
        ("cyl(3, 1) | add(cyl(1, 2, at=(0, 0, 1)))", [(2.0, 0.0), (0.0, 2.0), (-2.0, 0.0), (0.0, -2.0)]),
    ] {
        let mesh = part(&format!("{script} | subsurf(2)")).expect("a closed part without warnings");
        assert_flat(&mesh, &places, script);
    }
}

#[test]
fn square_holes_stay_symmetric() {
    let mirror_x: fn(Vec3) -> Vec3 = |p| Vec3::new(-p.x, p.y, p.z);
    let mirror_y: fn(Vec3) -> Vec3 = |p| Vec3::new(p.x, -p.y, p.z);
    for (holes, mirrors) in [
        (vec![(0.0, 0.0)], vec![mirror_x, mirror_y]),
        (vec![(3.0, 0.0)], vec![mirror_y]),
        (vec![(-3.0, 0.0), (3.0, 0.0)], vec![mirror_x, mirror_y]),
        (vec![(-3.0, 1.0), (3.0, 1.0)], vec![mirror_x]),
    ] {
        let cuts: String = holes.iter().map(|(x, y)| format!(" | cut(box(2, 2, 2, at=({x}, {y}, 0)))")).collect();
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        eval_script(&mut scene, Dialect::Pipe, &format!("p = box(12, 8, 1){cuts} | subsurf(2)")).expect("a closed plate");
        let mesh = (**scene.get_part("p").expect("a plate")).clone();
        for mirror in mirrors {
            let off = worst_mirror_distance(&mesh, 0.12, mirror);
            assert!(off <= 0.12, "{holes:?}: {off:.4} from its mirror");
        }
    }
}

/// Every edge between the flat faces and the walls is kept sharp, so nothing pulls on the flat faces.
#[test]
fn a_crease_keeps_a_drilled_plate_as_it_is() {
    let before = part(TWO_HOLES).expect("a drilled plate");
    let corners: usize = before.faces.iter().map(|f| f.verts.len()).sum();
    for crease in ["true", "30"] {
        let after = part(&format!("{TWO_HOLES} | subsurf(2, crease={crease})")).expect("a creased plate");
        assert_eq!(after.faces.len(), 4 * corners, "crease={crease}");
        assert!((after.aabb().size() - Vec3::new(12.0, 8.0, 1.0)).len() < 1e-9, "crease={crease}");
    }
}
