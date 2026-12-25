//! Pushing a face in keeps its name and its paint, as pulling it out does.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

const WALL: &str = r#"box(4,0.3,3) | mat("wall", color=(1,1,1)) | imprint(rect2d(1,1.4), faces=front, tag="win")"#;
const GLASS: &str = r#"mat("glass", color=(0,0,1), faces="win")"#;

/// The area of the faces that `keep` accepts, by the Y of their middle.
fn area_at(script: &str, keep: impl Fn(&str, &[&str]) -> bool) -> Vec<(f64, f64)> {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|e| panic!("{script}: {e}"));
    let mesh = scene.get_part("p").unwrap_or_else(|e| panic!("{script}: {e}"));
    let mut found: Vec<(f64, f64)> = Vec::new();
    for (fi, face) in mesh.faces.iter().enumerate() {
        let tags: Vec<&str> = face.tags.iter().map(|t| t.as_str()).collect();
        if !keep(&mesh.materials[face.mat_id as usize].name, &tags) {
            continue;
        }
        let y = (mesh.face_centroid(fi).y * 1e6).round() / 1e6;
        match found.iter_mut().find(|(at, _)| *at == y) {
            Some((_, area)) => *area += mesh.face_area(fi),
            None => found.push((y, mesh.face_area(fi))),
        }
    }
    found
}

/// All of the window, 1 x 1.4, and nothing else, `y` deep.
fn assert_is_the_window(script: &str, found: &[(f64, f64)], y: f64) {
    let [(at, area)] = found else {
        panic!("{script}: expected one flat area, got {found:?}");
    };
    assert!((at - y).abs() < 1e-6 && (area - 1.4).abs() < 1e-9, "{script}: {found:?}");
}

#[test]
fn glass_stays_on_a_window_that_moves_either_way() {
    // The front of the wall is at y = -0.15.
    for (distance, y) in [("-0.12", -0.03), ("0.12", -0.27)] {
        let moved = format!(r#"extrude("win", {distance})"#);
        for steps in [format!("{GLASS} | {moved}"), format!("{moved} | {GLASS}")] {
            let script = format!("p = {WALL} | {steps}");
            assert_is_the_window(&script, &area_at(&script, |material, _| material == "glass"), y);
            assert_is_the_window(&script, &area_at(&script, |_, tags| tags.contains(&"win")), y);
        }
    }
}

#[test]
fn a_window_that_went_in_can_move_again_by_its_name() {
    let script = format!(r#"p = {WALL} | {GLASS} | extrude("win", -0.12) | extrude("win", 0.05)"#);
    assert_is_the_window(&script, &area_at(&script, |material, _| material == "glass"), -0.08);
}

#[test]
fn colours_at_the_corners_go_in_with_the_face() {
    let script = format!(
        r#"p = {WALL} | vcolor(fn=(p, n) -> (0.5 + p[0], 0, 0), faces="win") | extrude("win", -0.12)"#
    );
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &script).expect("valid script");
    let mesh = scene.get_part("p").expect("a part");
    let mut corners = 0;
    for face in mesh.faces.iter().filter(|f| f.has_tag("win")) {
        assert_eq!(face.colors.len(), face.verts.len(), "every corner has a colour");
        for (&v, colour) in face.verts.iter().zip(&face.colors) {
            let expected = 0.5 + mesh.verts[v].x as f32;
            assert!((colour[0] - expected).abs() < 1e-5, "{colour:?} at x = {}", mesh.verts[v].x);
            corners += 1;
        }
    }
    assert!(corners >= 4, "the window has its corners");
}
