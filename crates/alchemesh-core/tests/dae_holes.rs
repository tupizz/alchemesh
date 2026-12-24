//! `<polygons>` of a `.dae` can have holes: `<ph>` has the outline in `<p>` and each hole in an `<h>`.

use alchemesh_core::import::import_mesh_bytes;
use alchemesh_core::invariants::MeshInvariants;

/// Corners of a rectangle in the plane, counterclockwise.
type Rectangle = [[i32; 2]; 4];

const fn rectangle(x0: i32, y0: i32, x1: i32, y1: i32) -> Rectangle {
    [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
}

/// A plate from z = 0 to z = 1. Its top and bottom are polygons with holes, and its walls are plain ones.
/// Each corner of a polygon has a vertex and a normal, as exporters write it. `turned` writes the
/// holes in the direction of the outline, and exporters do both.
fn plate(outline: Rectangle, holes: &[Rectangle], turned: bool) -> String {
    let loops: Vec<Rectangle> = std::iter::once(outline).chain(holes.iter().copied()).collect();
    let places: Vec<String> = loops
        .iter()
        .flatten()
        .flat_map(|[x, y]| [format!("{x} {y} 0"), format!("{x} {y} 1")])
        .collect();
    let ring = |corners: [usize; 4]| corners.map(|c| format!("{c} 0")).join(" ");
    // Corner `c` of loop `l` is vertex 8 l + 2 c at the bottom, and the next one at the top.
    let mut top = format!("<p>{}</p>", ring([1, 3, 5, 7]));
    let mut bottom = format!("<p>{}</p>", ring([6, 4, 2, 0]));
    let mut walls = String::new();
    for l in 0..loops.len() {
        let at = 8 * l;
        if l > 0 {
            let (up, down) = ([at + 1, at + 3, at + 5, at + 7], [at + 6, at + 4, at + 2, at]);
            let (above, below) = if turned { (up, down) } else { (down.map(|c| c + 1), up.map(|c| c - 1)) };
            top += &format!("<h>{}</h>", ring(above));
            bottom += &format!("<h>{}</h>", ring(below));
        }
        for c in 0..4 {
            let (here, next) = (at + 2 * c, at + 2 * ((c + 1) % 4));
            let wall = if l == 0 { [here, next, next + 1, here + 1] } else { [next, here, here + 1, next + 1] };
            walls += &format!("<p>{}</p>", ring(wall));
        }
    }
    format!(
        r##"<?xml version="1.0"?><COLLADA version="1.4.1"><asset><up_axis>Z_UP</up_axis></asset>
<library_geometries><geometry id="plate-mesh" name="plate"><mesh>
<source id="corners"><float_array id="ca" count="{}">{}</float_array></source>
<source id="normals"><float_array id="na" count="3">0 0 1</float_array></source>
<vertices id="v"><input semantic="POSITION" source="#corners"/></vertices>
<polygons count="{}"><input semantic="VERTEX" source="#v" offset="0"/><input semantic="NORMAL" source="#normals" offset="1"/>
<ph>{top}</ph>{walls}<ph>{bottom}</ph></polygons>
</mesh></geometry></library_geometries></COLLADA>"##,
        3 * places.len(),
        places.join(" "),
        2 + 4 * loops.len(),
    )
}

#[test]
fn a_polygon_keeps_its_holes() {
    let holes = [rectangle(1, 1, 3, 3), rectangle(4, 2, 5, 5), rectangle(7, 1, 9, 2)];
    // 10 x 6 less 2 x 2, 1 x 3 and 2 x 1.
    for (count, volume) in [(0, 60.0), (1, 56.0), (2, 53.0), (3, 51.0)] {
        for turned in [false, true] {
            let file = plate(rectangle(0, 0, 10, 6), &holes[..count], turned);

            let mesh = import_mesh_bytes(file.as_bytes(), "dae").expect("a plate");

            let seen = MeshInvariants::compute(&mesh);
            assert!(seen.watertight && seen.consistent_winding, "{count} holes, turned {turned}: {seen:?}");
            assert_eq!(seen.genus, count as i64, "{count} holes, turned {turned}");
            assert!((seen.volume - volume).abs() < 1e-9, "{count} holes, turned {turned}: {}", seen.volume);
        }
    }
}

#[test]
fn a_hole_that_leaves_its_polygon_is_refused_with_the_name_of_the_geometry() {
    for hole in [rectangle(8, 1, 12, 3), rectangle(20, 20, 21, 21)] {
        let file = plate(rectangle(0, 0, 10, 6), &[hole], false);

        let seen = import_mesh_bytes(file.as_bytes(), "dae").map(|mesh| MeshInvariants::compute(&mesh).volume);

        let error = seen.expect_err("a hole outside");
        assert!(error.contains("'plate-mesh'") && error.contains("hole"), "{error}");
    }
}

#[test]
fn a_polygon_with_too_many_corners_is_refused_quickly() {
    // 1,000 holes take minutes.
    let holes: Vec<Rectangle> =
        (0..1000).map(|i| (3 * (i % 40), 3 * (i / 40))).map(|(x, y)| rectangle(x + 1, y + 1, x + 2, y + 2)).collect();
    let file = plate(rectangle(0, 0, 200, 200), &holes, false);

    let error = import_mesh_bytes(file.as_bytes(), "dae").map(|mesh| mesh.faces.len()).expect_err("too many corners");

    assert!(error.contains("'plate-mesh'") && error.contains("triangles"), "{error}");
}
