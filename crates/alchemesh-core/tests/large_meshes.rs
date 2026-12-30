//! What a mesh of three million triangles needs that a small one does not.

use alchemesh_core::boolean::OverlapCheck;
use alchemesh_core::ops::subsurf_catmull_clark;
use alchemesh_core::primitives::make_box;
use alchemesh_core::Scene;

/// A cube divided nine times: 6 * 4^9 squares.
#[test]
fn a_cube_divided_nine_times_is_looked_at_to_the_end() {
    let cube = make_box(2.0, 2.0, 2.0, 1);
    let mut mesh = subsurf_catmull_clark(&subsurf_catmull_clark(&subsurf_catmull_clark(&cube, 4, 2), 4, 2), 1, 2);
    assert_eq!(mesh.faces.len(), 1_572_864);
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    scene.set_part("whole", mesh.clone()).expect("a closed solid whose faces do not cross");
    let (_, checks) = (scene.get_part("whole").expect("the part"), scene.part_checks_for_arc("whole", scene.get_part("whole").expect("the part")));
    assert_eq!(checks.and_then(|(_, crossing)| crossing), Some(OverlapCheck::Clear));

    // The first corner goes out through the other side.
    mesh.verts[0] = mesh.verts[0] * -2.0;
    let error = scene.set_part("spiked", mesh).expect_err("the spike crosses the surface").to_string();
    assert!(error.contains("pass through each other"), "{error}");
}
