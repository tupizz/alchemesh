//! A full turn of side faces has no single direction in which to move or project.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use std::f64::consts::TAU;

#[test]
fn moving_the_whole_wall_changes_the_radius_and_keeps_both_ends() {
    for (n, distance) in [(32, 0.4), (96, -0.3), (17, 0.1)] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let script = format!("p = cyl(1.5,3,{n}) | move(4,-2,1) | extrude(sides,{distance})");
        eval_script(&mut scene, Dialect::Pipe, &script).expect(&script);
        let body = scene.get_invariants("p").expect("cylinder");
        let radius = 1.5 + distance;
        // n isosceles triangles swept over a height of 3.
        let volume = 3.0 * 0.5 * f64::from(n) * radius * radius * (TAU / f64::from(n)).sin();
        assert!((body.volume - volume).abs() < 1e-9, "{script}: {body:?}");
        assert!(body.watertight && body.boundary_edges == 0 && body.genus == 0);
        let mesh = scene.get_part("p").expect("cylinder");
        for v in &mesh.verts {
            assert!(((v.x - 4.0).hypot(v.y + 2.0) - radius).abs() < 1e-9, "{script}: {v:?}");
            assert!(((v.z - 1.0).abs() - 1.5).abs() < 1e-9, "{script}: {v:?}");
        }
        for face in mesh.faces.iter().filter(|f| f.has_tag("side")) {
            let wall = mesh.surface_of(face).expect("exact wall");
            for &i in &face.verts {
                assert!(wall.signed_distance(mesh.verts[i]).abs() < 1e-9);
            }
        }
    }
}

#[test]
fn a_wall_cannot_move_through_its_axis() {
    let mut scene = Scene::new();
    let error = eval_script(&mut scene, Dialect::Pipe, "p = cyl(2,3) | extrude(sides,-2)").expect_err("no radius left");
    assert!(error.contains("radius"), "{error}");
}

#[test]
fn an_imprint_that_would_wrap_suggests_a_flat_face_and_changes_nothing() {
    let mut scene = Scene::new();
    let run = |scene: &mut Scene, code: &str| eval_script(scene, Dialect::Pipe, code);
    let before = run(&mut scene, "p = cyl(15,20,96)").expect("cylinder");
    let error = run(&mut scene, r#"p = p | imprint(text3d("BOX",7,1),faces=sides)"#).expect_err("cannot wrap text");
    assert!(error.contains("imprint") && error.contains("flat") && error.contains("faces=top"), "{error}");
    assert_eq!(scene.get_invariants("p").expect("original").faces, before.parts["p"].faces);

    scene.strict_manifold = true;
    let after = run(&mut scene, r#"p = p | imprint(text3d("BOX",7,1),faces=top)"#).expect("the suggested fix");
    assert!(after.parts["p"].watertight && after.parts["p"].tags.contains_key("imprint"));
    assert!((after.parts["p"].volume - before.parts["p"].volume).abs() < 1e-8);
}

#[test]
fn a_rounded_rim_does_not_turn_a_radial_pull_into_a_cup() {
    for rim in ["top_rim", "bottom_rim"] {
        let mut scene = Scene::new();
        let input = format!("p=cyl(2,3,32) | bevel({rim},0.2,3)");
        let before = eval_script(&mut scene, Dialect::Pipe, &input).expect(&input);
        let err = eval_script(&mut scene, Dialect::Pipe, "p=p|extrude(sides,0.4)").expect_err("ambiguous wall");
        assert!(err.contains("radius") && err.contains("flat face"), "{err}");
        assert_eq!(scene.get_invariants("p").unwrap().volume, before.parts["p"].volume);
    }
}
