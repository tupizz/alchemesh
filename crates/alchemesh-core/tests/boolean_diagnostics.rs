//! What a person reads when a part is open, folded or cut exactly along a face.

use alchemesh_core::boolean::{
    check_self_intersections_with_witness, diagnose_bad_edges, diagnose_boolean_pair, BoolOp, OverlapCheck,
    SELF_INTERSECTION_BUDGET,
};

#[test]
fn actionable_bad_edge_pair_and_self_intersection_diagnostics() {
    // 1. Open box missing top face at z = +0.5 -> pinpoints centroid & coplanar plane
    let mut open_box = alchemesh_core::primitives::make_box(2.0, 2.0, 1.0, 1);
    open_box.faces.retain(|f| !f.tags.iter().any(|t| t == "top"));
    let bad_diag = diagnose_bad_edges(&open_box).expect("open box must report bad edges");
    assert!(bad_diag.contains("at (0.000, 0.000, 0.500)"), "{bad_diag}");
    assert!(bad_diag.contains("coplanar at z=0.500"), "{bad_diag}");
    assert!(bad_diag.contains("extend cutter/overlap past z=0.500"), "{bad_diag}");

    // Scene::set_part surfaces the diagnostic in InvariantViolation
    let mut scene = alchemesh_core::Scene::new();
    scene.strict_manifold = true;
    let err = scene.set_part("open", open_box).unwrap_err().to_string();
    assert!(err.contains("invariant violation on 'open'"), "{err}");
    assert!(err.contains("coplanar at z=0.500"), "{err}");

    // 2. Coplanar boolean pair detection
    let plate = alchemesh_core::primitives::make_box(4.0, 2.0, 0.4, 1);
    let cutter = alchemesh_core::primitives::make_cylinder(0.5, 0.4, 24, 2);
    let pair_diag = diagnose_boolean_pair(&plate, &cutter, BoolOp::Difference)
        .expect("coplanar caps must be diagnosed");
    assert!(pair_diag.contains("z=-0.200 (min)") && pair_diag.contains("z=0.200 (max)"), "{pair_diag}");
    assert!(pair_diag.contains("extend cutter past coplanar face"), "{pair_diag}");

    // 3. Self-intersecting mesh witness coordinates in Scene::set_part (folded 3-ring loft passes through bottom)
    let sq = vec![(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)];
    let mut pinched = alchemesh_core::primitives::make_loft(&[(0.0, sq.clone()), (1.0, sq.clone()), (2.0, sq)], 4, 2)
        .expect("loft builds 3-ring box");
    for v in &mut pinched.verts {
        if v.z > 1.5 {
            v.z = -0.5;
        }
    }
    let (ov, witness) = check_self_intersections_with_witness(&pinched, SELF_INTERSECTION_BUDGET);
    assert_eq!(ov, OverlapCheck::Overlap);
    let pt = witness.expect("expected self-intersection witness point");
    assert!(pt.is_finite() && pt.len() < 2.0, "unexpected witness {pt:?}");
    let err2 = scene.set_part("pinched", pinched).unwrap_err().to_string();
    assert!(err2.contains("self-intersecting surface") && err2.contains("near ("), "{err2}");
}

#[test]
fn open_imported_surface_gets_a_solidify_hint_not_a_cutter_hint() {
    // A one-triangle OBJ: three boundary edges that came from the file, not from a boolean.
    let tri = alchemesh_core::import::read_obj_bytes(b"v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n").unwrap();
    let diag = diagnose_bad_edges(&tri).expect("an open triangle has bad edges");
    assert!(diag.contains("at (0.333, 0.333, 0.000) [3 bad edges, coplanar at z=0.000"), "{diag}");
    assert!(diag.contains("| solidify(t)") && !diag.contains("cutter"), "{diag}");
    let mut scene = alchemesh_core::Scene::new();
    scene.strict_manifold = true;
    let err = scene.set_part("p", tri).unwrap_err().to_string();
    assert!(err.contains("| solidify(t)") && !err.contains("cutter"), "{err}");

    // An imported box with no top: the same hint, with the plane still named.
    let open_box = alchemesh_core::import::read_obj_bytes(
        b"v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\n\
          f 1 4 3 2\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n",
    )
    .unwrap();
    let diag = diagnose_bad_edges(&open_box).expect("an open box has bad edges");
    assert!(diag.contains("coplanar at z=1.000") && diag.contains("| solidify(t)") && !diag.contains("cutter"), "{diag}");

    // Bad edges that touch a face Alchemesh made (a boolean seam) keep the cutter hint.
    let mut mixed = open_box;
    let seam = mixed.faces.iter().position(|f| f.verts.iter().any(|&v| mixed.verts[v].z > 0.5)).unwrap();
    mixed.faces[seam].tags.clear();
    let diag = diagnose_bad_edges(&mixed).expect("still open");
    assert!(diag.contains("extend cutter/overlap past z=1.000"), "{diag}");

    // Three imported triangles on one edge: non-manifold, not open, so solidify is not the answer.
    let fin = alchemesh_core::import::read_obj_bytes(b"v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 -1 0\nv 0 0 1\nf 1 2 3\nf 2 1 4\nf 1 2 5\n").unwrap();
    let diag = diagnose_bad_edges(&fin).expect("a fin of three triangles has bad edges");
    assert!(diag.contains("more than two faces") && !diag.contains("solidify"), "{diag}");

    let flipped = alchemesh_core::import::read_obj_bytes(
        b"v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 4 3\n",
    ).unwrap();
    let diag = diagnose_bad_edges(&flipped).unwrap();
    assert!(diag.contains("face winding") && !diag.contains("cutter") && !diag.contains("solidify"), "{diag}");
}
