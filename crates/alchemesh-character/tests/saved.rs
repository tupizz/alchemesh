//! What a saved character still says: which file it came from, and whether its hands are where they hold on.

mod common;

use alchemesh_character::{Hold, Key, Model, Roll, Take};
use common::{arm, holding};
use serde_json::json;

/// With a shoulder twice as large, everything in the hand is too: the ball is 2 from the wrist and not 1.
#[test]
fn a_foot_rolls_over_its_ball_in_a_scaled_skeleton_too() {
    let mut motion = holding();
    let foot = &mut motion.clips[0].contacts[0];
    let ground = Hold { on: None, at: [4.0, -4.0, 0.0], turn: Some([0.0, 0.0, 0.0, 1.0]) };
    foot.keys = vec![Key { time: 0.0, hold: Some(ground), lift: None }];
    foot.roll = Some(Roll { toe: None, ball: [1.0, 0.0, 0.0], heel: [-1.0, 0.0, 0.0], across: [0.0, 0.0, -1.0], keys: vec![[0.0, 0.0], [2.0, 40.0]] });
    let take = Take::open(arm(|gltf| gltf["nodes"][0]["scale"] = json!([2, 2, 2])), motion).expect("it opens");

    let saved = take.save_glb();
    let model = Model::open(&saved).expect("opens");
    for time in [0.0, 0.77, 1.31, 2.0, 3.9] {
        let foot = model.place("wrist", &model.pose("open", time).expect("a pose")).expect("a wrist");
        let [x, y, z, w] = foot.turn;
        // The X axis of the foot, turned, and twice as long
        let ball = [foot.at[0] + 2.0 * (1.0 - 2.0 * (y * y + z * z)), foot.at[1] + 4.0 * (x * y + w * z)];
        assert!((ball[0] - 6.0).abs() < 0.005 && (ball[1] + 4.0).abs() < 0.005, "at {time}: {ball:?}");
    }
}
