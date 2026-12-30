//! `features()` on a plate that was drilled and then smoothed. Around each hole are many small faces that
//! all touch the large flat one, and the search for round faces starts from each of them.

use alchemesh_core::features::{extract_features, faces_looked_at, MeshFeatures};
use alchemesh_core::math::Vec3;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// A plate with rows of ten holes, one cut after another.
fn plate(holes: usize, levels: usize) -> String {
    let mut script = "p = box(24, 24, 1)".to_owned();
    for i in 0..holes {
        script.push_str(&format!(" | cut(cyl(0.3, 2, at=({}, {}, 0)))", 2 * (i % 10) as i32 - 9, 2 * (i / 10) as i32 - 9));
    }
    script.push_str(&format!(" | subsurf({levels})"));
    script
}

/// How many faces the search looks at for each face of the plate. This counts work, because a time depends
/// on the machine.
fn work_for_each_face(holes: usize, levels: usize, turn: &str) -> f64 {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("{}{turn}", plate(holes, levels))).expect("a plate");
    let mesh = scene.get_part("p").expect("a plate");
    let start = faces_looked_at();
    let found = extract_features(mesh);
    assert!(!found.cylinders.is_empty() && found.cylinders.iter().all(|c| c.kind == "bore"), "{holes} holes");
    (faces_looked_at() - start) as f64 / mesh.faces.len() as f64
}

/// A plate with more holes has more faces, and the work grows with them and not with their square.
#[test]
fn the_search_for_round_faces_does_not_start_over_at_each_face() {
    // The box around a turned plate is much larger than the plate.
    let turns = ["", " | rot(0, 0, 30)", " | rot(17, 33, 51)"];
    for (few, many, levels, turns) in [(5, 20, 2, &turns[..]), (5, 100, 1, &turns[..1])] {
        let small = work_for_each_face(few, levels, "");
        for turn in turns {
            let large = work_for_each_face(many, levels, turn);
            assert!(large < 1.5 * small, "subsurf({levels}){turn}: {small:.0} for each face with {few} holes, {large:.0} with {many}");
        }
    }
}

fn features_of(script: &str) -> MeshFeatures {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|error| panic!("{script}: {error}"));
    extract_features(scene.get_part("p").expect("the part"))
}

/// Smoothing rounds the two ends of a hole. The wall between them stays round about the axis of the tool.
#[test]
fn every_hole_of_a_smoothed_plate_is_found_where_it_was_drilled() {
    let rows = |x: usize, y: usize| -> Vec<(f64, f64)> {
        (0..x * y).map(|i| ((i % x) as f64 * 9.0 / x as f64 - 4.0, (i / x) as f64 * 4.0 - 2.0)).collect()
    };
    // How the plate is turned before it is smoothed, and after it.
    let straight = ("", "", Vec3::Z);
    let lying = (" | rot(90, 0, 0)", "", Vec3::Y);
    let turned = (" | rot(0, 0, 30)", "", Vec3::Z);
    // The third column of the turn about x, then y, then z.
    let (x, y, z) = (17_f64.to_radians(), 33_f64.to_radians(), 51_f64.to_radians());
    let leaning = Vec3::new(
        z.cos() * y.sin() * x.cos() + z.sin() * x.sin(),
        z.sin() * y.sin() * x.cos() - z.cos() * x.sin(),
        y.cos() * x.cos(),
    );
    let anyhow = ("", " | rot(17, 33, 51)", leaning);
    for (columns, radius, levels, turns) in [
        (10, 0.2, 2, &[straight][..]),
        (3, 0.2, 2, &[straight, lying, turned, anyhow]),
        (2, 0.6, 2, &[straight, turned]),
        (5, 0.3, 1, &[straight, lying, turned, anyhow]),
    ] {
        for &(before, after, axis) in turns {
            let holes = rows(columns, 2);
            let cuts: String = holes.iter().map(|(x, y)| format!(" | cut(cyl({radius}, 2, at=({x}, {y}, 0)))")).collect();
            let script = format!("p = box(12, 8, 1){cuts}{before} | subsurf({levels}){after}");
            let found = features_of(&script).cylinders;

            assert_eq!(found.len(), holes.len(), "{script}");
            for hole in &found {
                assert_eq!(hole.kind, "bore", "{script}");
                let leans = Vec3::from_array(hole.axis).cross(axis).len().asin().to_degrees();
                assert!(leans < 0.1, "{leans} degrees from the axis of the tool: {script}");
                assert!((hole.radius / radius - 1.0).abs() < 0.03, "radius {}: {script}", hole.radius);
                assert!((hole.radius - found[0].radius).abs() < 1e-3 * radius, "two sizes, {} and {}: {script}", hole.radius, found[0].radius);
                assert!(hole.height > 0.6 && hole.height <= 1.0, "height {}: {script}", hole.height);
            }
            // Each tool has its hole. The turns keep the distance from the middle of the plate.
            let mut there: Vec<f64> = found.iter().map(|hole| Vec3::from_array(hole.center).len()).collect();
            let mut drilled: Vec<f64> = holes.iter().map(|(x, y)| x.hypot(*y)).collect();
            there.sort_by(f64::total_cmp);
            drilled.sort_by(f64::total_cmp);
            assert!(there.iter().zip(&drilled).all(|(a, b)| (a - b).abs() < 0.01), "{there:?} is not {drilled:?}: {script}");
        }
    }
}

/// What is smooth and has no round hole, also where its corners bend like one, or where a band that leans
/// winds around the inside of a ring.
#[test]
fn a_smoothed_part_without_a_round_hole_has_none() {
    for shape in [
        "box(12, 8, 1) | subsurf(2)",
        "box(12, 8, 1) | cut(box(2, 2, 2)) | subsurf(2)",
        "box(12, 8, 1) | cut(box(2, 2, 2), at=[(-3, 0, 0), (3, 0, 0)]) | subsurf(2)",
        "box(3, 2, 1) | shell(0.1) | subsurf(2)",
        "box(4, 4, 4) | cut(sphere(1.5, at=(0, 0, 2))) | subsurf(1)",
        "sphere(2) | cut(box(1, 1, 9)) | subsurf(1)",
        "torus(3, 1) | subsurf(1)",
        "torus(20, 2, segs=40, rings=20) | subsurf(2)",
        "torus(20, 5, segs=80, rings=40) | subsurf(1)",
        "cone(2, 0.5, 3) | cut(cone(1.5, 0.2, 3, at=(0, 0, 0.5))) | subsurf(1)",
    ] {
        for turn in ["", " | rot(17, 33, 51)"] {
            let script = format!("p = {shape}{turn}");
            let found = features_of(&script).cylinders;
            assert!(found.iter().all(|one| one.kind != "bore"), "{script}: {found:?}");
        }
    }
}
