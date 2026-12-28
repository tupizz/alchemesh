//! What a player sees of a file with a skin, compared with numbers from the glTF rules.

mod common;

use alchemesh_character::Model;
use common::arm;
use serde_json::{json, Value};

fn assert_near(found: [f64; 3], expected: [f64; 3]) {
    let far = found.iter().zip(expected).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
    assert!(far < 1e-6, "{found:?} is not {expected:?}");
}

#[test]
fn the_skin_bends_with_the_weights_of_its_points() {
    let model = Model::open(&arm(|_| ())).expect("a file");
    let pose = model.pose("bend", 1.0).expect("a clip");

    let skin = model.surface("body", &pose).expect("a mesh");

    // The elbow turns (0, 0.2) to (-0.2, 0). The point is halfway between staying and turning.
    assert_near(skin[0], [2.9, 0.1, 0.0]);
    // The forearm of 4 points up, and the palm is 0.5 to the side of it, with the face shape out by 1.
    assert_near(skin[1], [3.0, 4.0, 0.0]);
    assert_near(skin[2], [3.5, 4.0, 1.0]);
}

#[test]
fn between_two_keys_a_joint_goes_the_short_way_at_an_even_speed() {
    let model = Model::open(&arm(|_| ())).expect("a file");
    let pose = model.pose("bend", 1.0 / 3.0).expect("a clip");

    // A third of 90 degrees.
    let wrist = model.place("wrist", &pose).expect("a node").at;
    assert_near(wrist, [3.0 + 4.0 * 0.75_f64.sqrt(), 2.0, 0.0]);
}

#[test]
fn a_step_waits_for_its_key_and_a_spline_follows_its_formula() {
    let model = Model::open(&arm(|_| ())).expect("a file");
    let pose = model.pose("steps", 0.25).expect("a clip");

    assert_near(model.place("shoulder", &pose).expect("a node").at, [0.0; 3]);
    // 3 t^2 - 2 t^3 at a quarter is 0.15625. The spline replaces the 0.5 of the watch.
    assert_near(model.place("watch", &pose).expect("a node").at, [7.15625, 0.0, 0.0]);
}

#[test]
fn before_and_after_a_clip_its_ends_stay() {
    let model = Model::open(&arm(|_| ())).expect("a file");
    let last = model.pose("steps", 1.0).expect("a clip");

    let after = model.pose("steps", 9.0).expect("a clip");

    assert_eq!(model.place("shoulder", &after), model.place("shoulder", &last));
    assert_eq!(model.seconds("steps"), Some(1.0));
}

#[test]
fn a_file_that_nobody_changed_is_saved_byte_by_byte() {
    let file = arm(|_| ());

    assert_eq!(Model::open(&file).expect("a file").save(), file);
}

#[test]
fn a_file_that_cannot_be_read_right_is_refused_with_its_reason() {
    let reason = |file: Vec<u8>| Model::open(&file).map(|_| ()).expect_err("a refusal");

    assert!(reason(b"solid cube".to_vec()).contains("GLB"));
    let whole = arm(|_| ());
    assert!(reason(whole[..whole.len() - 8].to_vec()).contains("cut"));
    assert!(reason(arm(|j| j["accessors"][0]["count"] = json!(900))).contains("accessor 0"));
    assert!(reason(arm(|j| j["accessors"][6]["sparse"] = json!({"count": 1}))).contains("sparse"));
    assert!(reason(arm(|j| j["nodes"][2]["children"] = json!([0]))).contains("shoulder"));
    let unknown = Model::open(&whole).expect("a file").pose("dance", 0.0).expect_err("a refusal");
    assert!(unknown.contains("dance") && unknown.contains("bend"), "{unknown}");
}

/// In the clip "steps", the first track now sets the scale of a node, with the keys of an accessor.
fn scaled_by_a_clip(node: usize, keys: impl Fn(&Value) -> usize) -> Vec<u8> {
    arm(|gltf| {
        let keys = keys(gltf);
        let clip = &mut gltf["animations"][1];
        clip["samplers"][0]["output"] = json!(keys);
        clip["channels"][0]["target"] = json!({"node": node, "path": "scale"});
    })
}

#[test]
fn an_uneven_scale_of_a_node_with_children_is_refused_by_its_name() {
    let refused = Model::open(&arm(|gltf| gltf["nodes"][1]["scale"] = json!([1, 2, 1]))).err().expect("a sheared forearm");

    assert!(refused.contains("'elbow'") && refused.contains("scale"), "{refused}");
}

#[test]
fn an_uneven_scale_that_only_a_clip_has_is_refused_by_the_node_and_the_clip() {
    // The keys are (0, 0, 0) and (5, 0, 0).
    let slide = |gltf: &Value| gltf["animations"][1]["samplers"][0]["output"].as_u64().expect("an accessor") as usize;

    let refused = Model::open(&scaled_by_a_clip(0, slide)).err().expect("a sheared arm");

    assert!(refused.contains("'shoulder'") && refused.contains("'steps'"), "{refused}");
    Model::open(&scaled_by_a_clip(5, slide)).expect("nothing hangs from the knob");
}

#[test]
fn an_even_scale_makes_the_whole_arm_larger_at_rest_and_in_a_clip() {
    // The second one has the last digit that a file of 32 bits can be off by.
    for scale in [json!([2, 2, 2]), json!([2, 2.000_000_2, 2])] {
        let model = Model::open(&arm(|gltf| gltf["nodes"][1]["scale"] = scale)).expect("an even scale");
        let pose = model.pose("bend", 1.0).expect("a clip");
        let wrist = model.place("wrist", &pose).expect("a node").at;
        // The forearm of 4 points up, twice as long.
        assert_near(wrist, [3.0, 8.0, 0.0]);
    }

    let last = |gltf: &Value| gltf["accessors"].as_array().expect("accessors").len() - 1;
    let model = Model::open(&scaled_by_a_clip(0, last)).expect("an even scale");
    let pose = model.pose("steps", 1.0).expect("a clip");
    assert_near(model.place("wrist", &pose).expect("a node").at, [14.0, 0.0, 0.0]);
}

#[test]
fn an_uneven_scale_of_a_node_without_children_stays() {
    let model = Model::open(&arm(|gltf| gltf["nodes"][5]["scale"] = json!([1, 2, 3]))).expect("a long knob");
    let pose = model.pose("open", 0.0).expect("a clip");

    assert_near(model.place("knob", &pose).expect("a node").at, [4.0, 1.0, 0.0]);
}
