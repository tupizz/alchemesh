//! A drawing shows what is behind a face as dashed lines, however many faces the part has.

use alchemesh_core::math::Vec3;
use alchemesh_core::primitives::make_box;
use alchemesh_core::render::render_blueprint_svg_string;
use alchemesh_core::PolyMesh;

/// A closed cube of side 2 around the origin, with `n` x `n` squares on each side.
fn divided_cube(n: usize) -> PolyMesh {
    let mut cube = PolyMesh::new();
    let step = |i: usize| 2.0 * i as f64 / n as f64 - 1.0;
    let mut corners = std::collections::HashMap::new();
    for axis in 0..3 {
        for side in [0, n] {
            for (i, j) in (0..n).flat_map(|i| (0..n).map(move |j| (i, j))) {
                let mut square = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)].map(|(u, v)| {
                    let mut at = [side; 3];
                    (at[(axis + 1) % 3], at[(axis + 2) % 3]) = (u, v);
                    *corners.entry(at).or_insert_with(|| cube.add_vert(Vec3::new(step(at[0]), step(at[1]), step(at[2]))))
                });
                if side == 0 {
                    square.reverse();
                }
                cube.add_face(square, 0, None);
            }
        }
    }
    cube
}

/// The total length of the lines of the part in a drawing: solid, and then dashed.
fn drawn_lengths(part: &PolyMesh) -> [f64; 2] {
    let svg = render_blueprint_svg_string(part, "part").expect("a drawing");
    let length = |dashed: bool| {
        svg.split("<g ")
            .filter(|group| {
                let style = group.split('>').next().unwrap_or_default();
                style.contains("stroke-linecap=\"round\"") && style.contains("dasharray") == dashed
            })
            .flat_map(|group| group.split("</g>").next().unwrap_or_default().split("<line ").skip(1))
            .map(|line| {
                let mut ends = line.split('"').skip(1).step_by(2).filter_map(|value| value.parse::<f64>().ok());
                let mut next = || ends.next().unwrap_or(f64::NAN);
                let (x1, y1, x2, y2) = (next(), next(), next(), next());
                (x2 - x1).hypot(y2 - y1)
            })
            .sum()
    };
    [length(false), length(true)]
}

#[test]
fn a_box_inside_another_is_dashed_however_many_faces_hide_it() {
    let inside = |mut outer: PolyMesh| {
        outer.append_mesh(&make_box(1.0, 1.0, 1.0, 1));
        outer
    };
    let coarse = inside(divided_cube(1));
    let fine = inside(divided_cube(130));
    assert!(fine.faces.len() > 100_000);

    let [solid, dashed] = drawn_lengths(&fine);

    // Dividing a flat face changes nothing that a reader of the drawing sees.
    let [expected_solid, expected_dashed] = drawn_lengths(&coarse);
    assert!(expected_dashed > 0.0);
    let near = |a: f64, b: f64| (a - b).abs() < 0.01 * b;
    assert!(
        near(solid, expected_solid) && near(dashed, expected_dashed),
        "solid {solid:.0} and dashed {dashed:.0}, not {expected_solid:.0} and {expected_dashed:.0}"
    );
}
