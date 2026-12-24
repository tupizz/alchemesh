//! A part gives the same facts when it is a million times smaller or a thousand times larger.

use alchemesh_core::features::{extract_features, MeshFeatures};
use alchemesh_core::primitives::{make_box, make_pipe};
use alchemesh_core::render::{render_blueprint_svg_string_with_options, BlueprintOptions};
use alchemesh_core::spatial::{classify_contact, clearance, clearance_analytic};
use alchemesh_core::{math::Vec3, PolyMesh, Unit};

/// From nanometres to kilometres, for a part that is some units wide.
const SCALES: [f64; 4] = [1e-6, 1e-3, 1.0 / 25.4, 1e3];

fn resized(mesh: &PolyMesh, k: f64) -> PolyMesh {
    let mut mesh = mesh.clone();
    mesh.scale(Vec3::new(k, k, k));
    mesh
}

/// A pipe without its exact surfaces, as a file of triangles brings it.
fn measured_pipe() -> PolyMesh {
    let mut pipe = make_pipe(5.0, 3.0, 12.0, 32, 1).unwrap_or_default();
    pipe.surfaces.clear();
    for face in &mut pipe.faces {
        face.surface = None;
    }
    pipe
}

fn lengths(f: &MeshFeatures) -> Vec<f64> {
    let wall = f.wall_thickness.as_ref().map_or([0.0; 2], |w| [w.min, w.p01]);
    let holes = f.cylinders.iter().flat_map(|c| [c.diameter, c.height]);
    let planes = f.planes.iter().flat_map(|p| [p.offset, p.area.sqrt()]);
    wall.into_iter().chain(holes).chain(planes).collect()
}

fn assert_same(at_size_1: &[f64], here: &[f64], k: f64) {
    assert_eq!(at_size_1.len(), here.len(), "scale {k}: {at_size_1:?} and {here:?}");
    for (a, b) in at_size_1.iter().zip(here) {
        assert!((a - b / k).abs() < 1e-6, "scale {k}: {} instead of {a}", b / k);
    }
}

#[test]
fn features_do_not_depend_on_the_size_of_the_part() {
    let pipe = measured_pipe();
    let facts = extract_features(&pipe);
    // A pipe of 10 mm outside and 6 mm inside has a wall of 2 mm, less the sagitta of 32 sides.
    let diameters: Vec<f64> = facts.cylinders.iter().map(|c| (c.diameter * 1e6).round() / 1e6).collect();
    assert_eq!(diameters, [6.0, 10.0]);
    assert!(facts.wall_thickness.as_ref().is_some_and(|w| (w.min - 2.0).abs() < 0.03));

    for k in SCALES {
        let here = extract_features(&resized(&pipe, k));

        assert_same(&lengths(&facts), &lengths(&here), k);
        assert_eq!(facts.symmetry, here.symmetry, "scale {k}");
    }
}

#[test]
fn a_drawing_does_not_depend_on_the_size_of_the_part() {
    let options = BlueprintOptions { feature_callouts: true, fit_callouts: Vec::new() };
    let lines = |mesh: &PolyMesh| -> Vec<String> {
        let svg = render_blueprint_svg_string_with_options(mesh, "pipe", Unit::Millimeter, &options)
            .expect("a drawing");
        svg.split("<line ").skip(1).map(|l| l.split('>').next().unwrap_or_default().to_string()).collect()
    };
    let pipe = measured_pipe();
    let drawn = lines(&pipe);

    for k in SCALES {
        let here = lines(&resized(&pipe, k));

        assert_eq!(drawn.len(), here.len(), "scale {k}");
        let other = drawn.iter().zip(&here).filter(|(a, b)| a != b).count();
        // The last digit of a coordinate can round to the other side.
        assert!(other * 50 < drawn.len(), "scale {k}: {other} of {} lines moved", drawn.len());
    }
}

/// Two thin bars that cross without touching: the nearest points are inside two edges.
fn crossing_bars() -> [PolyMesh; 2] {
    let turned = |z: f64, turn: f64| {
        let mut bar = make_box(10.0, 0.5, 0.5, 1);
        // On its edge, so that one edge looks at the other bar.
        for p in &mut bar.verts {
            let (s, c) = 45.0_f64.to_radians().sin_cos();
            *p = Vec3::new(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
            let (s, c) = turn.to_radians().sin_cos();
            *p = Vec3::new(c * p.x - s * p.y, s * p.x + c * p.y, p.z + z);
        }
        bar
    };
    [turned(0.0, 0.0), turned(1.0, 60.0)]
}

#[test]
fn a_clearance_does_not_depend_on_the_size_of_the_parts() {
    let [a, b] = crossing_bars();
    // Centres 1 apart, less half the diagonal of each square section of side 0.5.
    let expected = 1.0 - 0.5 * std::f64::consts::SQRT_2;

    for k in SCALES {
        let gap = clearance(&resized(&a, k), &resized(&b, k));

        assert!(!gap.intersecting && !gap.flush_contact, "scale {k}");
        assert!((gap.min_distance / k - expected).abs() < 1e-9, "scale {k}: {} instead of {expected}", gap.min_distance / k);
    }
}

#[test]
fn an_exact_clearance_sees_the_sleeve_between_two_parts_at_any_size() {
    // A shaft in a housing with a sleeve between them: the housing does not face the shaft.
    let shaft = make_pipe(2.0, 1.0, 10.0, 32, 1).expect("a pipe");
    let mut housing = make_pipe(8.0, 6.0, 10.0, 32, 1).expect("a pipe");
    housing.append_mesh(&make_pipe(4.0, 3.0, 10.0, 32, 2).expect("a pipe"));
    let at_size_1 = clearance_analytic(&housing, &shaft);
    assert!((at_size_1.min_distance - 1.0).abs() < 1e-9, "{at_size_1:?}");

    for k in SCALES {
        let here = clearance_analytic(&resized(&housing, k), &resized(&shaft, k));

        assert!((here.min_distance / k - 1.0).abs() < 1e-9, "scale {k}: {here:?}");
    }
}

#[test]
fn the_kind_of_contact_does_not_depend_on_the_size_of_the_parts() {
    // Two cubes of side 10, apart by one part in a hundred thousand.
    let a = make_box(10.0, 10.0, 10.0, 1);
    let mut b = a.clone();
    b.translate(Vec3::new(10.0001, 0.0, 0.0));
    let kind = classify_contact(&a, &b, 1e-3, None).0;

    for k in SCALES {
        assert_eq!(classify_contact(&resized(&a, k), &resized(&b, k), 1e-3, None).0, kind, "scale {k}");
    }
}
