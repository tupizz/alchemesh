//! The unwrap policy, on whole shapes.

use alchemesh_core::primitives;
use alchemesh_core::uv_policy::{predict_policy_arm, UV_NUM_ARMS};

#[test]
fn int4_policy_is_deterministic_and_routes_distinct_shapes() {
    let b = primitives::make_box(2.0, 1.5, 1.0, 1);
    let s = primitives::make_sphere(1.0, 24, 16, 2);
    let a_box_1 = predict_policy_arm(&b, 45.0, 0.01);
    let a_box_2 = predict_policy_arm(&b, 45.0, 0.01);
    let a_sph = predict_policy_arm(&s, 45.0, 0.01);
    assert_eq!(a_box_1, a_box_2);
    assert!(a_box_1 < UV_NUM_ARMS);
    assert!(a_sph < UV_NUM_ARMS);
    assert_ne!(a_box_1, a_sph, "box and sphere should route to distinct UV strategies");
}
