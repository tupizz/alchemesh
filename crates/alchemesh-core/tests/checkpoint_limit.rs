use alchemesh_core::Scene;

#[test]
fn saving_a_tag_again_changes_which_of_64_checkpoints_leaves() {
    let mut scene = Scene::new();
    for i in 0..64 {
        scene.checkpoint(&format!("t{i}"));
    }
    scene.checkpoint("t0");
    scene.rollback("t1").expect("saving t0 again keeps all 64 checkpoints");

    scene.checkpoint("one more");

    let error = scene.rollback("t1").expect_err("t1 was the oldest checkpoint").to_string();
    assert!(error.contains("t0, t10") && !error.contains("t1,"), "{error}");
    scene.rollback("t0").expect("t0 was saved again");
    assert_eq!(scene.rollback_latest().expect("the last checkpoint"), "one more");
}
