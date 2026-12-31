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
fn ambiguous_side_pulls_leave_the_shape_alone_and_suggest_a_flat_face() {
    for input in [
        "p=cyl(2,3,32) | bevel(top_rim,0.2,3)",
        "p=cyl(2,3,32) | bevel(bottom_rim,0.2,3)",
        "p=cone(0.5,0,3,32)",
        "p=extrude2d([(0,0),(1,0),(0.5,3)],z0=0,z1=4) | rot(90,0,0)",
    ] {
        let mut scene = Scene::new();
        let before = eval_script(&mut scene, Dialect::Pipe, input).expect(input);
        let err = eval_script(&mut scene, Dialect::Pipe, "p=p|extrude(sides,0.4)").expect_err("ambiguous wall");
        assert!(err.contains("flat face") && !err.contains("cyl("), "{err}");
        assert_eq!(scene.get_invariants("p").unwrap().volume, before.parts["p"].volume);
    }
}
