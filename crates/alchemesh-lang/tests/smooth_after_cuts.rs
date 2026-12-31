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
    // A fine mesh has many points beside each other, and some of them all over it are enough.
    mesh.verts.iter().step_by(1 + mesh.verts.len() / 3000).map(|v| distance(mirror(*v))).fold(0.0, f64::max)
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
        "cyl(1, 2, segs=12)",
        "sphere(1)",
        "torus(2, 0.5)",
        "loft([(0, [(0,0),(3,0),(3,1),(1,1),(1,3),(0,3)]), (1, [(0,0),(3,0),(3,1),(1,1),(1,3),(0,3)]), (2, [(0,0),(3,0),(3,1),(1,1),(1,3),(0,3)])])",
        "revolve([(0,0),(1,0),(1,2),(0,2)], segs=12)",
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

/// What has no wrinkles without help is smoothed as it is: flat faces that a cut left in pieces with four
/// corners, points that somebody added, and a hollow box with a fine mesh. Each step gives a face to each
/// corner, and another count means that the flat faces were made again.
#[test]
fn square_parts_become_round_as_a_whole() {
    for script in [
        "box(2, 2, 1) | extrude(\"top\", 0.2)",
        "box(3, 2, 1) | shell(0.2) | remesh(0.2)",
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

/// Hollow boxes with a wall of 3% to 20% of their shortest side, some of them long, flat or tall.
fn hollow_boxes() -> Vec<([f64; 3], f64, bool)> {
    let sizes = [[3.0, 2.0, 1.0], [4.0, 4.0, 4.0], [12.0, 8.0, 3.0], [10.0, 1.0, 1.0], [1.0, 1.0, 8.0], [10.0, 10.0, 1.0]];
    let each = |size: [f64; 3]| {
        let shortest = size.iter().copied().fold(f64::MAX, f64::min);
        [0.03, 0.05, 0.1, 0.2].iter().flat_map(move |share| [(size, share * shortest, true), (size, share * shortest, false)])
    };
    sizes.into_iter().flat_map(each).collect()
}

fn hollow([x, y, z]: [f64; 3], wall: f64, is_open: bool) -> String {
    format!("box({x}, {y}, {z}) | shell({wall}, open_top={is_open})")
}

/// How thick the wall is where the ray from outside meets it: from there to the nearest face of the cavity.
fn thickness(mesh: &PolyMesh, from: Vec3, way: Vec3) -> f64 {
    let sheet = |is_inside: bool| {
        let faces = (0..mesh.faces.len()).filter(move |&fi| mesh.faces[fi].has_tag("bool:cavity") == is_inside);
        faces.flat_map(|fi| mesh.triangulate_face(fi)).map(|t| t.map(|v| mesh.verts[v]))
    };
    let mut far = f64::MAX;
    for t in sheet(false) {
        let normal = (t[1] - t[0]).cross(t[2] - t[0]).normalized();
        let there = (t[0] - from).dot(normal) / normal.dot(way);
        if there > 0.0 && there < far && distance_to_triangle(from + way * there, t) < 1e-9 {
            far = there;
        }
    }
    sheet(true).map(|t| distance_to_triangle(from + way * far, t)).fold(f64::MAX, f64::min)
}

/// The thickness in the middle of each wall and of the floor, in parts of `wall`.
fn walls(mesh: &PolyMesh, size: [f64; 3], wall: f64) -> Vec<f64> {
    // A hair beside the middle, where the ray would meet a corner of the faces.
    let hair = 1e-6 * size.iter().copied().fold(0.0, f64::max);
    let ways = [Vec3::new(1.0, 0.0, 0.0), Vec3::new(-1.0, 0.0, 0.0), Vec3::new(0.0, 1.0, 0.0), Vec3::new(0.0, -1.0, 0.0), Vec3::new(0.0, 0.0, 1.0)];
    ways.iter().map(|&way| thickness(mesh, Vec3::new(hair, 1.3 * hair, 1.7 * hair) - way * 20.0, way) / wall).collect()
}

/// A triangle, its points in the mesh, and the smallest and the largest of its coordinates.
struct Piece {
    at: [Vec3; 3],
    corners: [usize; 3],
    reach: [[f64; 2]; 3],
}

/// How many pairs of triangles without a common point pass through each other.
fn crossings(mesh: &PolyMesh) -> usize {
    let goes_through = |s: Vec3, e: Vec3, [a, b, c]: [Vec3; 3]| {
        let normal = (b - a).cross(c - a).normalized();
        let (from, to) = ((s - a).dot(normal), (e - a).dot(normal));
        let at = s + (e - s) * (from / (from - to));
        from * to < -1e-20 && [(a, b), (b, c), (c, a)].iter().all(|(p, q)| (*q - *p).cross(at - *p).dot(normal) > 1e-12)
    };
    let mut pieces: Vec<Piece> = (0..mesh.faces.len())
        .flat_map(|fi| mesh.triangulate_face(fi))
        .map(|corners| {
            let at = corners.map(|v| mesh.verts[v]);
            let range = |of: fn(Vec3) -> f64| [of(at[0]).min(of(at[1])).min(of(at[2])), of(at[0]).max(of(at[1])).max(of(at[2]))];
            Piece { at, corners, reach: [range(|p| p.x), range(|p| p.y), range(|p| p.z)] }
        })
        .collect();
    // Along the longest side, so that each one looks only as far as it reaches.
    let size = mesh.aabb().size();
    let k = if size.x >= size.y.max(size.z) { 0 } else if size.y >= size.z { 1 } else { 2 };
    pieces.sort_by(|one, other| one.reach[k][0].total_cmp(&other.reach[k][0]));
    let mut count = 0;
    for (i, one) in pieces.iter().enumerate() {
        for other in pieces[i + 1..].iter().take_while(|other| other.reach[k][0] <= one.reach[k][1]) {
            let is_near = one.reach.iter().zip(&other.reach).all(|(a, b)| a[0] <= b[1] && b[0] <= a[1]);
            if is_near && !one.corners.iter().any(|v| other.corners.contains(v)) {
                let (a, b) = (one.at, other.at);
                let hits = (0..3).any(|k| goes_through(a[k], a[(k + 1) % 3], b) || goes_through(b[k], b[(k + 1) % 3], a));
                count += usize::from(hits);
            }
        }
    }
    count
}

/// Boxes of any size, with walls that are each 3% to 20% of the shortest side, turned and moved.
#[test]
fn any_hollow_box_stays_whole() {
    const SEED: u64 = 7;
    let mut state = SEED;
    let mut between = |low: f64, high: f64| {
        state = (state * 1_103_515_245 + 12_345) % (1 << 31);
        low + (high - low) * state as f64 / f64::from(1u32 << 31)
    };
    for i in 0..80 {
        let size = [between(1.0, 10.0), between(1.0, 10.0), between(1.0, 10.0)];
        let shortest = size.iter().copied().fold(f64::MAX, f64::min);
        let wall = [0; 5].map(|_| between(0.03, 0.2) * shortest);
        let turn = [0; 3].map(|_| between(0.0, 360.0));
        let made = if i % 2 == 0 {
            hollow(size, wall[0], i % 4 == 0)
        } else {
            let (x, y) = (size[0] - wall[0] - wall[1], size[1] - wall[2] - wall[3]);
            let at = [(wall[0] - wall[1]) / 2.0, (wall[2] - wall[3]) / 2.0, wall[4]];
            format!("box({}, {}, {}) | cut(box({x}, {y}, {}, at=({}, {}, {})))", size[0], size[1], size[2], size[2], at[0], at[1], at[2])
        };
        let script = format!("{made} | rot({}, {}, {}) | move({}, 20, -5) | subsurf({})", turn[0], turn[1], turn[2], turn[0] / 9.0, 1 + i % 3);
        let mesh = part(&script).unwrap_or_else(|error| panic!("seed {SEED}, box {i}: {error}"));
        assert_eq!(crossings(&mesh), 0, "seed {SEED}, box {i}: {script}");
    }
}

const MIRRORS: [fn(Vec3) -> Vec3; 2] = [|p| Vec3::new(-p.x, p.y, p.z), |p| Vec3::new(p.x, -p.y, p.z)];

#[test]
fn a_hollow_box_stays_symmetric_and_whole() {
    for (size, wall, is_open) in hollow_boxes() {
        for levels in [1, 2] {
            let script = format!("{} | subsurf({levels})", hollow(size, wall, is_open));
            let mesh = part(&script).expect("a closed part without warnings");
            for mirror in MIRRORS {
                let off = worst_mirror_distance(&mesh, 0.05, mirror);
                assert!(off < 1e-6, "{script}: {off:.4} from its mirror");
            }
            assert_eq!(crossings(&mesh), 0, "{script}");
        }
    }
}

/// Smoothing makes a solid box smaller, and the wall of a hollow one may lose the same share and no more. It
/// may gain a little, because the round shape is made of flat pieces.
#[test]
fn a_hollow_box_keeps_its_wall() {
    for (size, wall, is_open) in hollow_boxes() {
        for levels in [1, 2, 3] {
            let script = format!("{} | subsurf({levels})", hollow(size, wall, is_open));
            let solid = part(&format!("box({}, {}, {}) | subsurf({levels})", size[0], size[1], size[2])).expect("a solid box");
            let share = solid.aabb().size().x / size[0];
            for (i, part_of_wall) in walls(&part(&script).expect("a closed part"), size, wall).iter().enumerate() {
                assert!(*part_of_wall > share - 0.01 && *part_of_wall < 1.05, "{script}: wall {i} is {part_of_wall:.3} of {wall}, a solid box keeps {share:.3}");
            }
        }
    }
}

/// The distance from the corner of a square with a round corner is 0.41 of its radius. A radius of a
/// quarter of the side makes that a tenth of the side.
#[test]
fn a_hollow_box_has_round_corners_and_a_rim() {
    for (size, wall, is_open) in hollow_boxes() {
        let script = format!("{} | subsurf(2)", hollow(size, wall, is_open));
        let mesh = part(&script).expect("a closed part");
        let side = size[0].min(size[1]);
        let from_corner = mesh.verts.iter().map(|p| (size[0] / 2.0 - p.x.abs()).hypot(size[1] / 2.0 - p.y.abs())).fold(f64::MAX, f64::min);
        assert!(from_corner > 0.1 * side, "{script}: {from_corner:.3} from the corner");
    }
    // Close to the opening the wall is as thick as in its middle.
    for wall in [0.03, 0.1, 0.2] {
        let mesh = part(&format!("{} | subsurf(2)", hollow([3.0, 2.0, 1.0], wall, true))).expect("a tray");
        let high = mesh.aabb().max.z - wall;
        for way in [Vec3::new(1.0, 0.0, 0.0), Vec3::new(0.0, 1.0, 0.0)] {
            let there = thickness(&mesh, Vec3::new(1e-6, 2e-6, high) - way * 20.0, way) / wall;
            assert!(there > 0.8, "a wall of {wall} is {there:.3} of that below the rim");
        }
    }
}

/// How a cut leaves the faces depends on where the box is, how it is turned and which operation made
/// it hollow. The shape does not.
#[test]
fn a_hollow_box_is_the_same_shape_however_it_was_made() {
    let expected = part("box(3, 2, 1) | shell(0.1) | subsurf(2)").expect("a tray");
    for script in [
        "box(3, 2, 1) | cut(box(2.8, 1.8, 1, at=(0, 0, 0.1))) | subsurf(2)",
        "box(3, 2, 1, at=(50, 20, 7)) | shell(0.1) | subsurf(2) | move(-50, -20, -7)",
        "box(3, 2, 1) | rot(0, 0, 30) | shell(0.1) | subsurf(2) | rot(0, 0, -30)",
        "box(3, 2, 1) | shell(0.1) | rot(90, 0, 0) | subsurf(2) | rot(-90, 0, 0)",
        "box(3, 2, 1) | shell(0.1) | array(2, (0, 3, 0)) | subsurf(2)",
    ] {
        let mesh = part(script).expect("a closed part without warnings");
        let tris = triangles(&mesh);
        for p in &expected.verts {
            let off = tris.iter().map(|t| distance_to_triangle(*p, *t)).fold(f64::MAX, f64::min);
            assert!(off < 1e-6, "{script}: {off:.6} from the tray at {p:?}");
        }
        let trays = if script.contains("array") { 2 } else { 1 };
        assert_eq!(mesh.verts.len(), trays * expected.verts.len(), "{script}");
    }
}

/// What a person may do to a hollow box, with the mirrors that it keeps.
#[test]
fn hollow_parts_of_other_shapes_come_out_clean() {
    let [in_x, in_y] = MIRRORS;
    for (script, mirrors) in [
        ("box(3, 2, 1) | cut(box(2.6, 1.8, 1, at=(0.1, 0, 0.1)))", vec![in_y]),
        ("box(3, 2, 1) | cut(box(2.5, 1.94, 1, at=(0.22, 0, 0.03)))", vec![in_y]),
        ("extrude2d([(-1.5, -1), (1.5, -1), (1, 1), (-1, 1)], -0.5, 0.5) | shell(0.1)", vec![in_x]),
        ("extrude2d([(-1.5, -1), (1.5, -1), (0, 1)], -0.5, 0.5) | shell(0.1)", vec![in_x]),
        ("box(3, 2, 1) | bevel(\"vertical\", 0.3, segs=4) | shell(0.1)", vec![in_x, in_y]),
        ("box(3, 2, 1) | bevel(\"vertical\", 0.5, segs=4) | shell(0.2)", vec![in_x, in_y]),
        ("box(3, 2, 1) | bevel(\"bottom\", 0.2, segs=3) | shell(0.1)", vec![in_x, in_y]),
        ("box(3, 2, 1) | shell(0.1) | cut(cyl(0.2, 1) | rot(0, 90, 0) | move(1.4, 0, 0))", vec![in_y]),
        ("box(3, 2, 1) | shell(0.1) | cut(cyl(0.2, 6) | rot(0, 90, 0))", vec![in_x, in_y]),
        ("box(3, 2, 1) | shell(0.1) | cut(cyl(0.2, 4))", vec![in_x, in_y]),
    ] {
        for levels in [1, 2] {
            let script = format!("{script} | subsurf({levels})");
            let mesh = part(&script).expect("a closed part without warnings");
            for mirror in mirrors.iter() {
                let off = worst_mirror_distance(&mesh, 0.05, *mirror);
                assert!(off < 0.003, "{script}: {off:.4} from its mirror");
            }
        }
    }
}

#[test]
fn a_crease_keeps_a_hollow_box_as_it_is() {
    for (size, wall, is_open) in hollow_boxes() {
        let mesh = part(&format!("{} | subsurf(2, crease=true)", hollow(size, wall, is_open))).expect("a creased box");
        assert!((mesh.aabb().size() - Vec3::new(size[0], size[1], size[2])).len() < 1e-9);
        assert!(walls(&mesh, size, wall).iter().all(|part_of_wall| (part_of_wall - 1.0).abs() < 1e-6));
    }
}

#[test]
fn smoothing_a_hollow_box_keeps_what_its_faces_are() {
    let mut before = part("box(3, 2, 1) | shell(0.1) | mat(\"steel\", color=(0.5, 0.6, 0.8))").expect("a tray");
    // Red goes from 0 at the floor to 1 at the rim.
    for face in &mut before.faces {
        face.colors = face.verts.iter().map(|&v| [(before.verts[v].z + 0.5) as f32, 0.0, 0.0, 1.0]).collect();
    }
    let after = alchemesh_core::ops::subsurf_catmull_clark(&before, 2, 9);
    let names = |mesh: &PolyMesh| {
        let mut names: Vec<String> = mesh.faces.iter().flat_map(|f| f.tags.iter().map(|t| t.as_str().to_owned())).collect();
        names.sort();
        names.dedup();
        names
    };
    assert_eq!(names(&before), names(&after));
    for (fi, face) in after.faces.iter().enumerate() {
        assert_eq!(face.mat_id, before.faces[0].mat_id, "face {fi}");
        assert_eq!(face.colors.len(), face.verts.len(), "face {fi}");
        // The bottom is black, and the floor above it is at a tenth of the height.
        for color in &face.colors {
            assert!((0.0..=1.0).contains(&color[0]), "face {fi} has {color:?}");
            assert!(!face.has_tag("bottom") || color[0] < 0.1 + 1e-6, "face {fi} of the bottom has {color:?}");
        }
    }
    // A wall with a gradient keeps it: red follows the height from the floor to the rim.
    for face in after.faces.iter().filter(|face| face.has_tag("left")) {
        for (&v, color) in face.verts.iter().zip(&face.colors) {
            let height = after.verts[v].z + 0.5;
            assert!((f64::from(color[0]) - height).abs() < 0.25, "red {} at a height of {height:.3}", color[0]);
        }
    }
}

/// A box from which a square hole takes everything but its walls, on the left, right, front and back.
fn tube([x, y, z]: [f64; 3], [left, right, front, back]: [f64; 4]) -> String {
    let hole = format!("box({}, {}, {}, at=({}, {}, 0))", x - left - right, y - front - back, 2.0 * z, (left - right) / 2.0, (front - back) / 2.0);
    format!("box({x}, {y}, {z}) | cut({hole})")
}

/// Square tubes with a wall of 3% to 30% of their shorter side, some of them long or flat.
fn tubes() -> Vec<([f64; 3], f64)> {
    let sizes: [[f64; 3]; 5] = [[2.0, 2.0, 3.0], [4.0, 2.0, 1.0], [1.0, 1.0, 6.0], [3.0, 3.0, 0.3], [12.0, 8.0, 3.0]];
    sizes.into_iter().flat_map(|size| [0.03, 0.1, 0.2, 0.3].map(|share| (size, share * size[0].min(size[1])))).collect()
}

/// Where the ray meets the part, from near to far, each place once.
fn meets(mesh: &PolyMesh, from: Vec3, way: Vec3) -> Vec<f64> {
    let mut found: Vec<f64> = triangles(mesh)
        .iter()
        .filter_map(|t| {
            let normal = (t[1] - t[0]).cross(t[2] - t[0]).normalized();
            let there = (t[0] - from).dot(normal) / normal.dot(way);
            (there.is_finite() && distance_to_triangle(from + way * there, *t) < 1e-9).then_some(there)
        })
        .collect();
    found.sort_by(f64::total_cmp);
    found.dedup_by(|b, a| *b - *a < 1e-7);
    found
}

/// The largest distance from a point of one part to the surface of the other.
fn apart(one: &PolyMesh, other: &PolyMesh) -> f64 {
    let one_way = |from: &PolyMesh, to: &PolyMesh| {
        let tris = triangles(to);
        from.verts.iter().map(|p| tris.iter().map(|t| distance_to_triangle(*p, *t)).fold(f64::MAX, f64::min)).fold(0.0, f64::max)
    };
    one_way(one, other).max(one_way(other, one))
}

#[test]
fn a_square_tube_stays_symmetric_and_whole() {
    let mirrors: [fn(Vec3) -> Vec3; 3] = [MIRRORS[0], MIRRORS[1], |p| Vec3::new(p.x, p.y, -p.z)];
    for (size, wall) in tubes() {
        for levels in [1, 2, 3] {
            let script = format!("{} | subsurf({levels})", tube(size, [wall; 4]));
            let mesh = part(&script).expect("a closed part without warnings");
            let longest = size.iter().copied().fold(0.0, f64::max);
            for mirror in mirrors {
                let off = worst_mirror_distance(&mesh, 0.01 * longest, mirror);
                assert!(off < 0.001 * longest, "{script}: {off:.4} from its mirror");
            }
            assert_eq!(crossings(&mesh), 0, "{script}");
        }
    }
}

/// The wall is as thick beside the openings as in the middle, up to what a solid box loses, and the outside is as
/// wide there: no waist.
#[test]
fn a_square_tube_keeps_its_wall_and_has_no_waist() {
    for (size, wall) in tubes().into_iter().filter(|(size, wall)| *wall <= 0.25 * size[0].min(size[1])) {
        for levels in [1, 2, 3] {
            let script = format!("{} | subsurf({levels})", tube(size, [wall; 4]));
            let mesh = part(&script).expect("a closed part without warnings");
            let solid = part(&format!("box({}, {}, {}) | subsurf({levels})", size[0], size[1], size[2])).expect("a solid box");
            let share = solid.aabb().size().x / size[0];
            let high = 0.5 * mesh.aabb().size().z - wall.min(size[2] / 4.0);
            let mut wide = Vec::new();
            for z in [1e-5, high] {
                for way in [Vec3::new(1.0, 0.0, 0.0), Vec3::new(0.0, 1.0, 0.0)] {
                    let at = meets(&mesh, Vec3::new(1.3e-5, 1.7e-5, z) - way * 20.0, way);
                    assert_eq!(at.len(), 4, "{script}: {at:?} at a height of {z}");
                    for thick in [at[1] - at[0], at[3] - at[2]] {
                        // Beside an opening the rounding of the rim begins.
                        let least = if z < 0.01 { share - 0.01 } else { 0.8 };
                        assert!(thick > least * wall && thick < 1.05 * wall, "{script}: {:.3} of the wall at a height of {z}", thick / wall);
                    }
                    wide.push(at[3] - at[0]);
                }
                let corner = Vec3::new(size[0], size[1], 0.0).normalized();
                let at = meets(&mesh, Vec3::new(1.3e-5, 1.7e-5, z) - corner * 20.0, corner);
                wide.push(at[at.len() - 1] - at[0]);
            }
            for i in 0..3 {
                assert!((wide[i] / wide[i + 3] - 1.0).abs() < 0.03, "{script}: {:.3} wide in the middle, {:.3} beside an opening", wide[i], wide[i + 3]);
            }
        }
    }
}

/// How a cut leaves the rims depends on where the tube is, how it is turned and what made the hole.
#[test]
fn a_square_tube_is_the_same_shape_however_it_was_made() {
    // The second one is between a tube and a plate, and the last one is a plate.
    for (across, walls) in [(1.6, "0.2"), (0.84, "0.58"), (0.5, "0.75")] {
        let expected = part(&format!("box(2, 2, 3) | cut(box({across}, {across}, 4)) | subsurf(2)")).expect("a tube");
        for script in [
            format!("box(2, 2, 3, at=(50, 20, 7)) | cut(box({across}, {across}, 4, at=(50, 20, 7))) | subsurf(2) | move(-50, -20, -7)"),
            format!("box(2, 2, 3) | cut(box({across}, {across}, 4)) | rot(90, 0, 25) | subsurf(2) | rot(0, 0, -25) | rot(-90, 0, 0)"),
            format!("box(2, 2, 3) | cut(box({across}, {across}, 4)) | array(2, (0, 3, 0)) | subsurf(2)"),
        ] {
            let mesh = part(&script).expect("a closed part without warnings");
            let tris = triangles(&mesh);
            for p in &expected.verts {
                let off = tris.iter().map(|t| distance_to_triangle(*p, *t)).fold(f64::MAX, f64::min);
                assert!(off < 1e-6, "walls of {walls}, {script}: {off:.6} from the tube at {p:?}");
            }
        }
    }
    // Turned before the cut, the rims are in triangles.
    for across in [1.6, 0.5] {
        let expected = part(&format!("box(2, 2, 3) | cut(box({across}, {across}, 4)) | subsurf(2)")).expect("a tube");
        let turned = part(&format!("box(2, 2, 3) | rot(0, 0, 30) | cut(box({across}, {across}, 4) | rot(0, 0, 30)) | subsurf(2) | rot(0, 0, -30)")).expect("a turned tube");
        let off = apart(&expected, &turned);
        assert!(off < 1e-6, "a hole of {across}: {off}");
    }
}

/// The outer walls of a plate stay plain walls, however small its hole is and wherever it is: from the middle of a wall
/// toward its corners the surface only goes in. Where it comes out again, a person sees a lump.
#[test]
fn a_plate_with_a_square_hole_has_walls_without_lumps() {
    for (script, [x, y, z], hole) in [
        ("box(3, 3, 1) | cut(box(0.8, 0.8, 4))", [3.0, 3.0, 1.0], [0.0, 0.0]),
        ("box(12, 8, 1) | cut(box(2, 2, 2))", [12.0, 8.0, 1.0], [0.0, 0.0]),
        // A third, as a person writes it.
        ("box(8, 8, 1) | cut(box(2.666667, 2.666667, 2))", [8.0, 8.0, 1.0], [0.0, 0.0]),
        ("box(2, 2, 6) | cut(box(0.6, 0.6, 7))", [2.0, 2.0, 6.0], [0.0, 0.0]),
        ("box(12, 8, 1) | cut(box(2, 2, 2, at=(3, 1, 0)))", [12.0, 8.0, 1.0], [3.0, 1.0]),
        ("box(12, 8, 1) | cut(box(2, 2, 2, at=(4.8, 2.8, 0)))", [12.0, 8.0, 1.0], [4.8, 2.8]),
        ("box(12, 8, 1) | cut(box(4, 7, 2))", [12.0, 8.0, 1.0], [0.0, 0.0]),
    ] {
        let sharp = part(script).expect("a plate").signed_volume();
        for levels in [1, 2] {
            let kept = part(&format!("box({x}, {y}, {z}) | subsurf({levels})")).expect("a solid box").signed_volume() / (x * y * z);
            let script = format!("{script} | subsurf({levels})");
            let mesh = part(&script).expect("a closed plate without warnings");
            assert_eq!(crossings(&mesh), 0, "{script}");
            assert!(mesh.signed_volume() > kept * sharp, "{script}: it loses more than a plate without a hole");
            assert_eq!(meets(&mesh, Vec3::new(hole[0] + 1e-5, hole[1] + 2e-5, 20.0), Vec3::new(0.0, 0.0, -1.0)).len(), 0, "{script}: the hole is open");
            for (long, wide, way, along) in [(x, y, Vec3::Y, Vec3::X), (x, y, -Vec3::Y, Vec3::X), (y, x, Vec3::X, Vec3::Y), (y, x, -Vec3::X, Vec3::Y)] {
                for height in [-0.2, 0.0, 0.2] {
                    // How far out the wall is at 21 places on it, from corner to corner.
                    let out: Vec<f64> = (-10..=10)
                        .map(|i| {
                            let at = along * (f64::from(i) * 0.04 * long + 1.3e-5) + Vec3::Z * (height * z + 1.7e-5);
                            wide - meets(&mesh, at + way * wide, -way).first().expect("the ray meets the wall")
                        })
                        .collect();
                    let top = out.iter().copied().fold(0.0, f64::max);
                    let first = out.iter().position(|o| *o > top - 1e-9).expect("a highest place");
                    // The pieces of a round corner are flat, and a ray between two of them is a little off.
                    let slack = 1e-3 * z;
                    let grows = |outs: &[f64]| outs.windows(2).all(|two| two[1] > two[0] - slack);
                    let back: Vec<f64> = out[first..].iter().rev().copied().collect();
                    assert!(grows(&out[..=first]) && grows(&back), "{script}: a lump on the wall toward {way:?} at {height}: {out:.4?}");
                }
            }
        }
    }
}

/// A part whose wall grows from that of a tube to that of a plate changes little by little.
#[test]
fn a_tube_becomes_a_plate_without_a_jump() {
    for size in [[2.0_f64, 2.0, 0.5], [2.0, 2.0, 2.0], [2.0, 2.0, 6.0], [3.0, 2.0, 1.0]] {
        let longest = size.iter().copied().fold(0.0, f64::max);
        let made = |share: f64, levels: usize| {
            let wall = share * size[0].min(size[1]);
            part(&format!("{} | subsurf({levels})", tube(size, [wall; 4]))).expect("a closed part without warnings")
        };
        // Each step moves the wall by at most 1% of the part.
        let step = 0.01;
        let mut before = made(0.2, 2);
        for i in 1..=20 {
            let share = 0.2 + step * f64::from(i);
            let after = made(share, 2);
            let moved = 100.0 * apart(&before, &after) / longest;
            assert!(moved < 3.0, "{size:?}: a wall of {share:.2} moves a point by {moved:.2}% of the part");
            before = after;
        }
        // At a quarter the mesh changes, and so does the place of its flat pieces on the round shape. That is less
        // with finer ones. At a third the shape is the one of the plate.
        for (levels, border, most) in [(1, 0.25, 0.03), (2, 0.25, 0.03), (3, 0.25, 0.015), (1, 1.0 / 3.0, 1e-4), (2, 1.0 / 3.0, 1e-4)] {
            let jump = apart(&made(border - 1e-6, levels), &made(border + 1e-6, levels)) / longest;
            assert!(jump < most, "{size:?} | subsurf({levels}): a jump of {:.2}% at a wall of {border:.3}", 100.0 * jump);
        }
    }
}

/// Tubes of any size, turned before the cut or after it. Half of them have a wall of 3% to 45% of the shorter side and
/// others of 3% to 20%, each different.
#[test]
fn any_square_tube_stays_whole() {
    const SEED: u64 = 11;
    let mut state = SEED;
    let mut between = |low: f64, high: f64| {
        state = (state * 1_103_515_245 + 12_345) % (1 << 31);
        low + (high - low) * state as f64 / f64::from(1u32 << 31)
    };
    for i in 0..80 {
        let size = [between(1.0, 10.0), between(1.0, 10.0), between(0.3, 10.0)];
        let shorter = size[0].min(size[1]);
        let first = between(0.03, 0.3) * shorter;
        let mut walls = [0; 4].map(|_| if i % 2 == 0 { first } else { between(0.03, 0.2) * shorter });
        if i % 2 == 1 {
            walls[0] = between(0.03, 0.45) * shorter;
        }
        let turn = format!(" | rot({}, {}, {})", between(0.0, 360.0), between(0.0, 360.0), between(0.0, 360.0));
        let made = tube(size, walls);
        let (whole, hole) = made.split_once(" | cut(").expect("a cut");
        let hole = hole.strip_suffix(')').expect("the end of the cut");
        let made = if i % 4 < 2 { format!("{made}{turn}") } else { format!("{whole}{turn} | cut({hole}{turn})") };
        let script = format!("{made} | move({}, 20, -5) | subsurf({})", 3 * i, 1 + i % 3);
        let mesh = part(&script).unwrap_or_else(|error| panic!("seed {SEED}, tube {i}: {error}"));
        assert_eq!(crossings(&mesh), 0, "seed {SEED}, tube {i}: {script}");
    }
}

#[test]
fn smoothing_a_square_tube_keeps_what_its_faces_are() {
    // The second one is between a tube and a plate.
    for wall in [0.1, 0.58] {
        let mut before = part(&format!("{} | mat(\"steel\", color=(0.5, 0.6, 0.8))", tube([2.0, 2.0, 3.0], [wall; 4]))).expect("a tube");
        // Red goes from 0 at the lower end to 1 at the upper one.
        for face in &mut before.faces {
            face.colors = face.verts.iter().map(|&v| [(before.verts[v].z / 3.0 + 0.5) as f32, 0.0, 0.0, 1.0]).collect();
        }
        let after = alchemesh_core::ops::subsurf_catmull_clark(&before, 2, 9);
        let names = |mesh: &PolyMesh| {
            let mut names: Vec<String> = mesh.faces.iter().flat_map(|f| f.tags.iter().map(|t| t.as_str().to_owned())).collect();
            names.sort();
            names.dedup();
            names
        };
        assert_eq!(names(&before), names(&after));
        for (fi, face) in after.faces.iter().enumerate() {
            assert_eq!(face.mat_id, before.faces[0].mat_id, "face {fi}");
            assert_eq!(face.colors.len(), face.verts.len(), "face {fi}");
            for (&v, color) in face.verts.iter().zip(&face.colors) {
                let height = after.verts[v].z / 3.0 + 0.5;
                assert!((f64::from(color[0]) - height).abs() < 0.2, "a wall of {wall}: red {} at a height of {height:.3}", color[0]);
            }
        }
    }
    // With creases it keeps its edges.
    let mesh = part(&format!("{} | subsurf(2, crease=true)", tube([2.0, 2.0, 3.0], [0.1; 4]))).expect("a creased tube");
    assert!((mesh.aabb().size() - Vec3::new(2.0, 2.0, 3.0)).len() < 1e-9);
}

type Mirror = fn(Vec3) -> Vec3;

const IN_Z: Mirror = |p| Vec3::new(p.x, p.y, -p.z);

/// A round bar that lies along y.
fn lying(radius: f64, length: f64) -> String {
    format!("(cyl({radius}, {length}) | rot(90, 0, 0))")
}

/// Round walls that something crosses, with the mirrors that each part keeps: a hole across a bar, bars that are joined,
/// and a block with two holes. Some leave a very thin wall between two holes.
fn crossed_parts() -> Vec<(String, Vec<Mirror>)> {
    let [in_x, in_y] = MIRRORS;
    let all = vec![in_x, in_y, IN_Z];
    let mut parts: Vec<(String, Vec<Mirror>)> = Vec::new();
    for (radius, height, hole) in [(1.0, 3.0, 0.4), (3.0, 2.0, 0.5), (1.0, 3.0, 0.8), (1.0, 8.0, 0.2)] {
        parts.push((format!("cyl({radius}, {height}) | cut({})", lying(hole, 8.0)), all.clone()));
    }
    for (radius, other) in [(1.0, 1.0), (1.0, 0.95), (1.0, 0.9), (1.0, 0.6), (1.0, 0.3), (0.5, 0.5)] {
        parts.push((format!("cyl({radius}, 4) | add({})", lying(other, 4.0)), all.clone()));
    }
    for (size, up, across) in [("2, 2, 2", 0.5, 0.5), ("2, 2, 2", 0.6, 0.3), ("4, 3, 2", 0.5, 0.5)] {
        parts.push((format!("box({size}) | cut(cyl({up}, 5)) | cut({})", lying(across, 5.0)), all.clone()));
    }
    for wall in [0.04, 0.01] {
        let apart = 0.4 + wall / 2.0;
        let bar = format!("cyl(1, 4) | cut({} | move(0, 0, {apart}))", lying(0.4, 4.0));
        parts.push((format!("{bar} | cut({} | move(0, 0, -{apart}))", lying(0.4, 4.0)), all.clone()));
        parts.push((format!("{bar} | cut(cyl(0.4, 4) | rot(0, 90, 0) | move(0, 0, -{apart}))"), vec![in_x, in_y]));
        let apart = 0.3 + wall / 2.0;
        parts.push((format!("box(2, 2, 2) | cut(cyl(0.3, 3, at=({apart}, 0, 0))) | cut({} | move(-{apart}, 0, 0))", lying(0.3, 3.0)), vec![in_y, IN_Z]));
    }
    // Other bars, and more than one.
    parts.push((format!("cyl(1, 3) | cut(cyl(0.8, 4)) | cut({})", lying(0.3, 4.0)), all.clone()));
    parts.push((format!("cyl(0.5, 4) | add({}) | add(cyl(0.5, 4) | rot(0, 90, 0))", lying(0.5, 4.0)), all.clone()));
    parts.push(("cyl(1, 4) | add(cyl(0.6, 3) | rot(90, 0, 0) | move(0, 1.5, 0))".to_owned(), vec![in_x, IN_Z]));
    parts.push(("cyl(1, 5) | add(cyl(0.5, 5) | rot(45, 0, 0))".to_owned(), vec![in_x]));
    parts.push((format!("cyl(1, 3) | cut({})", "box(4, 0.6, 0.6)"), all));
    parts
}

/// Every fourth of the parts, from `first` on, so that the tests run side by side.
fn assert_crossed_parts_stay_symmetric_and_whole(first: usize) {
    for (script, mirrors) in crossed_parts().into_iter().skip(first).step_by(4) {
        let sharp = part(&script).expect("a closed part");
        let size = sharp.aabb().size();
        let longest = size.x.max(size.y).max(size.z);
        for levels in [1, 2] {
            let script = format!("{script} | subsurf({levels})");
            let mesh = part(&script).expect("a closed part without warnings");
            for mirror in &mirrors {
                let off = worst_mirror_distance(&mesh, 0.01 * longest, *mirror);
                assert!(off < 0.001 * longest, "{script}: {off:.5} from its mirror");
            }
            assert_eq!(crossings(&mesh), 0, "{script}");
            // Only what is close to an edge changes.
            let kept = mesh.signed_volume() / sharp.signed_volume();
            assert!(kept > 0.97 && kept < 1.01, "{script}: {kept:.4} of the volume");
        }
    }
}

#[test]
fn parts_with_crossed_round_walls_stay_symmetric_and_whole() {
    assert_crossed_parts_stay_symmetric_and_whole(0);
}

#[test]
fn more_parts_with_crossed_round_walls_stay_symmetric_and_whole() {
    assert_crossed_parts_stay_symmetric_and_whole(1);
}

#[test]
fn other_parts_with_crossed_round_walls_stay_symmetric_and_whole() {
    assert_crossed_parts_stay_symmetric_and_whole(2);
}

#[test]
fn the_last_parts_with_crossed_round_walls_stay_symmetric_and_whole() {
    assert_crossed_parts_stay_symmetric_and_whole(3);
}

/// Away from the edges a round wall stays where it was: between the circle and the polygon with 32 sides in it.
#[test]
fn a_crossed_round_wall_keeps_its_radius() {
    let least = (std::f64::consts::PI / 32.0).cos();
    let mesh = part(&format!("cyl(1, 4) | cut({}) | subsurf(2)", lying(0.5, 4.0))).expect("a drilled bar");
    for i in 0..40 {
        let (across, along) = (f64::from(i) * 0.157 + 0.01).sin_cos();
        // From outside to the middle of the bar, above the hole and below it, and from the middle of the hole.
        for (from, way, radius) in [
            (Vec3::new(3.0 * across, 3.0 * along, 1.2), Vec3::new(-across, -along, 0.0), 1.0),
            (Vec3::new(3.0 * across, 3.0 * along, -1.2), Vec3::new(-across, -along, 0.0), 1.0),
            (Vec3::new(0.0, 0.03, 0.0), Vec3::new(across, 0.0, along), 0.5),
        ] {
            let first = meets(&mesh, from, way).into_iter().find(|there| *there > 0.0).expect("a wall");
            let at = from + way * first;
            let far = if radius < 1.0 { at.x.hypot(at.z) } else { at.x.hypot(at.y) };
            assert!(far > radius * least - 1e-6 && far < radius + 1e-6, "{at:?} is {far:.5} from the middle, and the radius is {radius}");
        }
    }
}

/// How far an edge is from the surface after it was rounded.
fn rounded(mesh: &PolyMesh, edge: Vec3) -> f64 {
    triangles(mesh).iter().map(|t| distance_to_triangle(edge, *t)).fold(f64::MAX, f64::min)
}

/// Where two faces meet at a right angle, the edge goes as far in at the end of a bar as at a hole, a seam or a corner
/// of another part.
#[test]
fn edges_beside_crossed_round_walls_are_rounded_alike() {
    for (script, edges) in [
        (format!("cyl(1, 3) | cut({})", lying(0.4, 4.0)), vec![Vec3::new(1.0, 0.0, 1.5), Vec3::new(0.0, 1.0, -1.5), Vec3::new(0.0, 1.0, 0.4), Vec3::new(0.0, -1.0, -0.4)]),
        (format!("cyl(1, 4) | add({})", lying(0.6, 4.0)), vec![Vec3::new(1.0, 0.0, 2.0), Vec3::new(0.0, -2.0, 0.6), Vec3::new(0.6, 2.0, 0.0), Vec3::new(0.0, 1.0, 0.6)]),
        (format!("box(2, 2, 2) | cut(cyl(0.6, 3)) | cut({})", lying(0.3, 3.0)), vec![Vec3::new(1.0, 1.0, 0.0), Vec3::new(0.6, 0.0, 1.0), Vec3::new(0.0, 1.0, 0.3), Vec3::new(0.0, 0.6, 0.3)]),
    ] {
        for levels in [1, 2] {
            let mesh = part(&format!("{script} | subsurf({levels})")).expect("a closed part");
            let far: Vec<f64> = edges.iter().map(|edge| rounded(&mesh, *edge)).collect();
            let (low, high) = far.iter().fold((f64::MAX, 0.0_f64), |(low, high), far| (low.min(*far), high.max(*far)));
            assert!(low > 0.005 && high < 1.4 * low, "{script} | subsurf({levels}): edges go in by {far:.4?}");
        }
    }
}

/// Where a seam nearly touches the end of a bar there is little room. That makes the edges there finer, and the end on
/// the other side keeps a rounding that one can see.
#[test]
fn a_tight_place_does_not_make_the_whole_part_sharp() {
    let far = |up: f64| {
        let mesh = part(&format!("cyl(1, 4) | add({} | move(0, 0, {up})) | subsurf(2)", lying(0.5, 4.0))).expect("a closed part");
        rounded(&mesh, Vec3::new(1.0, 0.0, -2.0))
    };
    let free = far(0.0);
    for up in [1.3, 1.45, 1.49, 1.499] {
        assert!(far(up) > 0.2 * free, "a bar at {up}: the other end goes in by {:.4}, and {free:.4} without a tight place", far(up));
    }
}

/// Bars and holes of any size, angle and number of sides, turned and moved.
#[test]
fn any_crossed_round_wall_stays_whole() {
    const SEED: u64 = 5;
    let mut state = SEED;
    let mut between = |low: f64, high: f64| {
        state = (state * 1_103_515_245 + 12_345) % (1 << 31);
        low + (high - low) * state as f64 / f64::from(1u32 << 31)
    };
    for i in 0..60 {
        let (radius, thin) = (between(0.5, 2.0), between(0.15, 0.9));
        let sides = [16, 24, 32, 48];
        let [one, other] = [between(0.0, 3.99), between(0.0, 3.99)].map(|at| sides[at as usize]);
        let (angle, beside) = (between(55.0, 90.0), between(-0.8, 0.8) * radius * (1.0 - thin));
        let bar = format!("(cyl({}, {}, segs={other}) | rot({angle}, 0, 0) | move({beside}, 0, 0))", thin * radius, 5.0 * radius);
        let made = match i % 3 {
            0 => format!("cyl({radius}, {}, segs={one}) | cut({bar})", 4.0 * radius),
            1 => format!("cyl({radius}, {}, segs={one}) | add({bar})", 4.0 * radius),
            _ => format!("box(2, 2, 2) | cut(cyl({}, 3, segs={one}, at=({}, 0, 0))) | cut(cyl({}, 3, segs={other}) | rot(90, 0, 0))", between(0.15, 0.4), between(-0.4, 0.4), between(0.15, 0.4)),
        };
        let script = format!("{made} | rot({}, {}, {}) | move({i}, 20, -5) | subsurf({})", between(0.0, 360.0), between(0.0, 360.0), between(0.0, 360.0), 1 + i % 2);
        let mesh = part(&script).unwrap_or_else(|error| panic!("seed {SEED}, part {i}: {error}"));
        assert_eq!(crossings(&mesh), 0, "seed {SEED}, part {i}: {script}");
    }
}

#[test]
fn smoothing_a_drilled_bar_keeps_what_its_faces_are() {
    let mut before = part(&format!("cyl(1, 4) | cut({}) | mat(\"steel\", color=(0.5, 0.6, 0.8))", lying(0.5, 4.0))).expect("a drilled bar");
    // Red goes from 0 at the lower end to 1 at the upper one.
    for face in &mut before.faces {
        face.colors = face.verts.iter().map(|&v| [(before.verts[v].z / 4.0 + 0.5) as f32, 0.0, 0.0, 1.0]).collect();
    }
    let after = alchemesh_core::ops::subsurf_catmull_clark(&before, 2, 9);
    let names = |mesh: &PolyMesh| {
        let mut names: Vec<String> = mesh.faces.iter().flat_map(|f| f.tags.iter().map(|t| t.as_str().to_owned())).collect();
        names.sort();
        names.dedup();
        names
    };
    assert_eq!(names(&before), names(&after));
    for (fi, face) in after.faces.iter().enumerate() {
        assert_eq!(face.mat_id, before.faces[0].mat_id, "face {fi}");
        assert_eq!(face.colors.len(), face.verts.len(), "face {fi}");
        for (&v, color) in face.verts.iter().zip(&face.colors) {
            let height = after.verts[v].z / 4.0 + 0.5;
            // Rounding an edge moves a point by less than the strip is wide, which is a tenth of the height.
            assert!((f64::from(color[0]) - height).abs() < 0.1, "face {fi}: red {} at a height of {height:.3}", color[0]);
        }
    }
}

/// When making the flat faces again gives a surface that crosses itself, the part is smoothed as it was, and that may
/// crumple it. Then it says so, also when no edge of the part turns inward. This half of a bar is such a part.
#[test]
fn a_part_that_is_smoothed_as_it_was_says_that_it_wrinkles() {
    let error = part("cyl(1, 2) | cut(box(5, 5, 5, at=(2.5, 0, 0))) | subsurf(1)").expect_err("a warning");
    assert!(error.contains("creased/wrinkled"), "{error}");
}

/// The largest angle, in degrees, between the stored direction of the light and that of a circle, over the corners on the
/// middle part of a round wall: up to `reach` along `axis` from the middle of the part, and at least 0.3 from any other
/// wall that crosses it. How many corners there are comes with it.
fn off_the_circle(mesh: &PolyMesh, axis: Vec3, radius: f64, least: f64, reach: f64) -> (usize, f64) {
    let (mut count, mut worst) = (0, 0.0_f64);
    for (fi, lights) in mesh.compute_corner_normals().into_iter().enumerate() {
        for (&v, light) in mesh.faces[fi].verts.iter().zip(lights) {
            let (p, along) = (mesh.verts[v], mesh.verts[v].dot(axis));
            let out = p - axis * along;
            if along.abs() < least || along.abs() > reach || out.len() > radius + 1e-6 || out.len() < radius * 0.98 {
                continue;
            }
            // A later cut leaves flat faces beside the wall.
            if out.normalized().dot(mesh.face_normal(fi)).abs() < 0.9 {
                continue;
            }
            count += 1;
            worst = worst.max((out.normalized().dot(light).abs()).min(1.0).acos().to_degrees());
        }
    }
    (count, worst)
}

/// A facet between two folds of a wall with 32 sides is up to 360 / 64 = 5.6 degrees away from the circle.
#[test]
fn light_falls_on_a_smoothed_round_wall_as_on_a_circle() {
    let drilled = format!("cyl(1, 3) | cut({})", lying(0.4, 4.0));
    let (up, across) = (Vec3::Z, Vec3::Y);
    for (script, axis, radius, least, reach) in [
        (format!("{drilled} | subsurf(1)"), up, 1.0, 0.7, 1.0),
        (format!("{drilled} | subsurf(2)"), up, 1.0, 0.7, 1.0),
        (format!("{drilled} | subsurf(2)"), across, 0.4, 0.0, 0.6),
        (format!("{drilled} | subsurf(1) | subsurf(1)"), up, 1.0, 0.7, 1.0),
        (format!("cyl(1, 4) | add({}) | subsurf(2)", lying(0.6, 4.0)), up, 1.0, 0.9, 1.5),
        (format!("cyl(1, 4) | add({}) | subsurf(2)", lying(0.6, 4.0)), across, 0.6, 1.3, 1.7),
        (format!("box(2, 2, 2) | cut(cyl(0.6, 3)) | cut({}) | subsurf(2)", lying(0.3, 3.0)), up, 0.6, 0.6, 0.8),
        // What comes after smoothing takes the light along.
        (format!("{drilled} | subsurf(2) | rot(0, 90, 0) | rot(0, -90, 0) | scale(2)"), up, 2.0, 1.4, 2.0),
        (format!("{drilled} | subsurf(2) | cut(box(4, 4, 4, at=(0, 2.3, 0)))"), up, 1.0, 0.7, 1.0),
        // A tube has no such facets, and was right before.
        ("cyl(1, 3) | cut(cyl(0.7, 4)) | subsurf(2)".to_owned(), up, 1.0, 0.0, 1.0),
    ] {
        let (count, off) = off_the_circle(&part(&script).expect("a closed part"), axis, radius, least, reach);
        assert!(count > 100 && off < 0.1, "{script}: the light is up to {off:.2} degrees off at {count} corners");
    }
}

/// `flat()` shows the facets, whatever the wall was.
#[test]
fn a_smoothed_round_wall_still_shows_its_facets_when_asked() {
    let mesh = part(&format!("cyl(1, 3) | cut({}) | subsurf(2) | flat()", lying(0.4, 4.0))).expect("a closed part");
    for (fi, lights) in mesh.compute_corner_normals().iter().enumerate() {
        assert!(lights.iter().all(|light| light.dot(mesh.face_normal(fi)) > 1.0 - 1e-9), "face {fi}");
    }
}

/// A bar has flat ends and a round wall, so that is what it keeps. Between two folds a wall is closer to its axis by the
/// cosine of half a side, and more than that is a rib.
#[test]
fn a_plain_bar_becomes_a_bar_with_round_rims() {
    for (script, segs, height, widths) in [
        ("cyl(1, 3)", 32.0, 3.0, [1.0, 1.0]),
        ("cyl(1, 0.2)", 32.0, 0.2, [1.0, 1.0]),
        ("cyl(0.5, 2, segs=16)", 16.0, 2.0, [0.5, 0.5]),
        ("cone(1, 0.5, 2)", 32.0, 2.0, [1.0, 0.5]),
        // The same on a lathe, which closes each end with triangles around its middle.
        ("revolve([(0, 0), (1, 0), (1, 3), (0, 3)])", 32.0, 3.0, [1.0, 1.0]),
        ("revolve([(0, 0), (0.5, 0), (0.5, 2), (0, 2)], segs=16)", 16.0, 2.0, [0.5, 0.5]),
        ("revolve([(0, 0), (1, 0), (0.5, 2), (0, 2)]) | mat(\"steel\", color=(0.5, 0.6, 0.8))", 32.0, 2.0, [1.0, 0.5]),
    ] {
        let sharp = part(script).expect("a part");
        for levels in [1, 2, 3] {
            let script = format!("{script} | subsurf({levels})");
            let mesh = part(&script).expect("a closed part without warnings");
            let (low, high) = (mesh.aabb().min.z, mesh.aabb().max.z);
            assert!((high - low - height).abs() < 1e-9, "{script}: {} high", high - low);
            for share in [0.3, 0.5, 0.7] {
                let expected = widths[0] + (widths[1] - widths[0]) * share;
                for i in 0..60 {
                    let (across, along) = (f64::from(i) * 0.105 + 0.01).sin_cos();
                    let from = Vec3::new(3.0 * across, 3.0 * along, low + share * height);
                    let first = meets(&mesh, from, Vec3::new(-across, -along, 0.0)).into_iter().fold(f64::MAX, f64::min);
                    let part = (3.0 - first) / expected;
                    let least = (std::f64::consts::PI / segs).cos();
                    // Rounding a polygon takes it in by at most as much again.
                    assert!(part > least * least - 0.001 && part < 1.0 + 1e-6, "{script}: {part:.4} of the radius at {share}");
                }
            }
            let kept = mesh.signed_volume() / sharp.signed_volume();
            assert!(kept > 0.93 && kept < 1.0, "{script}: {kept:.4} of the volume");
            assert_eq!(crossings(&mesh), 0, "{script}");
        }
    }
}

/// What comes from a lathe is round. Between two folds of 32 sides a wall is closer to its axis by the cosine of half a
/// side, and rounding takes at most as much again. More than that is a rib, or a tear.
#[test]
fn a_turned_part_stays_round() {
    let least = (std::f64::consts::PI / 32.0).cos().powi(2) - 0.001;
    for (profile, heights, rings) in [
        // A cup, with a round end below and one inside.
        ("(0, 0), (1, 0), (1.2, 2), (1.1, 2), (0.9, 0.1), (0, 0.1)", vec![0.3, 1.0, 1.8], vec![0.3, 0.6]),
        // A ring that somebody put on one end, and none on the other.
        ("(0, 0), (0.5, 0), (1, 0), (1, 2), (0, 2)", vec![0.4, 1.0, 1.6], vec![0.3, 0.6, 0.8]),
        ("(0, 0), (0.6, 0), (0.4, 1), (0.9, 2), (0, 2)", vec![0.3, 1.0, 1.7], vec![0.2, 0.5]),
        ("(0, 0), (1, 0), (0, 2)", vec![0.3, 1.0], vec![0.3, 0.6]),
    ] {
        for levels in [1, 2] {
            let script = format!("revolve([{profile}]) | subsurf({levels})");
            let mesh = part(&script).expect("a closed part without warnings");
            let around: Vec<Vec3> = (0..60).map(|i| f64::from(i) * 0.105 + 0.01).map(|a| Vec3::new(a.cos(), a.sin(), 0.0)).collect();
            for &height in &heights {
                let out = |way: &Vec3| 3.0 - meets(&mesh, *way * 3.0 + Vec3::Z * height, -*way).first().expect("the wall is there");
                let (low, high) = around.iter().map(out).fold((f64::MAX, 0.0_f64), |(low, high), r| (low.min(r), high.max(r)));
                assert!(low > least * high, "{script}: from {low:.4} to {high:.4} wide at {height}");
            }
            for &ring in &rings {
                for way in [Vec3::Z, -Vec3::Z] {
                    let far = |at: &Vec3| *meets(&mesh, *at * ring - way * 9.0, way).first().expect("the end is there");
                    let (low, high) = around.iter().map(far).fold((f64::MAX, 0.0_f64), |(low, high), z| (low.min(z), high.max(z)));
                    assert!(high - low < 0.02, "{script}: the end seen along {way:?} goes up and down by {:.4} at {ring}", high - low);
                }
            }
        }
    }
}

/// Smoothing a pipe is how one gets a soft bend. Its ends are round lids, and what keeps those flat leaves the bend alone.
#[test]
fn a_pipe_with_flat_ends_keeps_a_soft_bend() {
    let corner = Vec3::new(0.0, 0.0, 1.0);
    for way in [Vec3::new(1.0, 0.0, 1.0), Vec3::new(1.0, 0.0, 0.0)] {
        let to = corner + way;
        let script = format!("tube([(0, 0, 0), (0, 0, 1), ({}, 0, {})], r=0.2, segs=16) | subsurf(2)", to.x, to.z);
        let mesh = part(&script).expect("a closed pipe without warnings");
        let end = mesh.verts.iter().filter(|p| p.z.abs() < 1e-9).map(|p| p.x.hypot(p.y)).fold(0.0, f64::max);
        assert!(end > 0.12, "{script}: the end is flat only {end:.3} far from its middle");
        // Out of the bend, between its two arms. A sharp one is as far there as two cylinders that meet: more than the radius.
        let out = (Vec3::Z - way.normalized()).normalized();
        let far = meets(&mesh, corner, out).into_iter().fold(f64::NEG_INFINITY, f64::max);
        assert!(far < 0.15, "{script}: the bend is {far:.3} away from its corner, as if it were sharp");
    }
}
