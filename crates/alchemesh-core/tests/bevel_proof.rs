//! A round bevel proves that its solid does not pass through itself, and the scene does not ask again.

use alchemesh_core::boolean::{check_self_intersections, OverlapCheck, SELF_INTERSECTION_BUDGET};
use alchemesh_core::math::Vec3;
use alchemesh_core::mesh::PolyMesh;
use alchemesh_core::ops::bevel_edges;
use alchemesh_core::primitives::make_box;
use alchemesh_core::selector::EdgeSelector;
use alchemesh_core::Scene;

fn strict_scene() -> Scene {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    scene
}

#[test]
fn a_round_bevel_carries_its_proof() {
    let out = bevel_edges(&make_box(60.0, 40.0, 6.0, 1), &EdgeSelector::All, 1.0, 3, 2).expect("bevel");
    assert!(out.self_intersection_certified());
    let mut without_proof = PolyMesh::new();
    without_proof.append_mesh(&out);
    assert!(!without_proof.self_intersection_certified());
    assert_eq!(check_self_intersections(&without_proof, SELF_INTERSECTION_BUDGET), OverlapCheck::Clear);
    strict_scene().set_part("part", out).expect("a valid solid");
}

#[test]
fn an_edit_after_the_bevel_loses_the_proof() {
    let mut out = bevel_edges(&make_box(60.0, 40.0, 6.0, 1), &EdgeSelector::All, 1.0, 3, 2).expect("bevel");
    let top = (0..out.verts.len()).max_by(|&a, &b| out.verts[a].z.total_cmp(&out.verts[b].z)).expect("a vertex");
    out.verts[top].z -= 30.0;
    assert!(!out.self_intersection_certified());
    assert!(strict_scene().set_part("part", out).is_err());
}

#[test]
fn a_bevel_of_crossed_boxes_has_no_proof() {
    let mut crossed = make_box(20.0, 20.0, 20.0, 1);
    let mut other = make_box(20.0, 20.0, 20.0, 1);
    for v in &mut other.verts {
        *v += Vec3::new(7.0, 5.0, 3.0);
    }
    crossed.append_mesh(&other);
    let out = bevel_edges(&crossed, &EdgeSelector::All, 1.0, 3, 2).expect("bevel");
    assert!(!out.self_intersection_certified());
    assert!(strict_scene().set_part("part", out).is_err());
}
