//! What a saved character still says: which file it came from, and whether its hands are where they hold on.

mod common;

use alchemesh_character::{Edit, Hold, Key, Model, Roll, Take};
use common::{arm, holding};
use serde_json::json;

fn raised() -> Take {
    let mut take = Take::open(arm(|_| ()), holding()).expect("the arm opens");
    take.edit(Edit::Move { node: "knob".into(), by: [0.0, 0.5, 0.0] }).expect("the hand gets there");
    take
}

#[test]
fn a_saved_file_names_its_original_and_is_not_edited_again() {
    let take = raised();
    let saved = take.save_glb();

    let model = Model::open(&saved).expect("any player opens it");
    assert_eq!(model.json()["asset"]["extras"]["alchemesh"]["edited_from"], take.sha256());
    // Edited once more, the way to the knob would be calculated twice and come out in another place.
    let why = Take::open(saved, holding()).err().expect("refused").to_string();
    assert!(why.contains(take.sha256()), "{why}");
}

#[test]
fn what_the_file_already_says_about_itself_stays() {
    let source = arm(|gltf| gltf["asset"]["extras"] = json!({"author": "somebody"}));
    let saved = Take::open(source, holding()).expect("it opens").save_glb();
    assert_eq!(Model::open(&saved).expect("opens").json()["asset"]["extras"]["author"], "somebody");

    let source = arm(|gltf| gltf["asset"]["extras"] = json!("a note"));
    let why = Take::open(source, holding()).err().expect("no place for the mark").to_string();
    assert!(why.contains("asset.extras"), "{why}");
}

#[test]
fn a_field_with_another_name_is_refused_and_named() {
    let clips = json!({"clips": [{"clip": "open"}]});
    for (project, wrong) in [
        (json!({"motion": clips, "edit": []}), "edit"),
        (json!({"motion": {"clips": [{"clip": "open", "contact": []}]}}), "contact"),
        (json!({"motion": clips, "edits": [{"move": {"node": "knob", "by": [0, 0, 0], "unit": "mm"}}]}), "unit"),
    ] {
        let why = Take::reopen(arm(|_| ()), &project.to_string()).err().expect("refused").to_string();
        assert!(why.contains(&format!("`{wrong}`")), "{why}");
    }
}

#[test]
fn the_slip_is_measured_in_the_file_itself() {
    let take = Take::open(arm(|_| ()), holding()).expect("the arm opens");

    let held = take.slips(&take.save_glb()).expect("it measures");
    assert_eq!(held.len(), 1);
    assert_eq!((&*held[0].clip, &*held[0].contact), ("open", "hand on the knob"));
    assert!(held[0].missing < 0.005, "{held:?}");

    // In the clip as it came, the wrist waits at (7, 0, 0) and the knob is at (4, 1, 0) when the hold starts.
    let loose = take.slips(&arm(|_| ())).expect("it measures");
    assert!((loose[0].missing - 10.0_f64.sqrt()).abs() < 1e-6, "{loose:?}");
    assert!((loose[0].time - 1.0).abs() < 1e-9, "{loose:?}");
}

/// The door opens by 30 degrees in a tenth of a second. Three keys on the way are too few for a knob that
/// goes around the hinge, because a player goes straight from one turn of each bone to the next.
#[test]
fn a_fast_hold_gets_the_keys_that_it_needs_and_a_slow_one_no_more() {
    let keys = |take: &Take| {
        let json = Model::open(&take.save_glb()).expect("opens").json().clone();
        let sampler = json["animations"][2]["channels"].as_array().and_then(|all| all.last()?["sampler"].as_u64()).expect("a sampler");
        let input = json["animations"][2]["samplers"][sampler as usize]["input"].as_u64().expect("times");
        json["accessors"][input as usize]["count"].as_u64().expect("a count")
    };
    let mut take = Take::open(arm(|_| ()), holding()).expect("the arm opens");
    let slow = keys(&take);
    take.edit(Edit::Stretch { clip: "open".into(), from: 1.0, to: 2.0, seconds: 0.1 }).expect("a faster door");

    let slips = take.slips(&take.save_glb()).expect("it measures");

    assert!(slips[0].missing < 0.0005, "{slips:?}");
    // The clip is 3.1 s long now. Sixteen times the keys everywhere would be 1488.
    let fast = keys(&take);
    assert!(fast < slow + 60, "{fast} keys, and {slow} before");
}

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
    let slips = take.slips(&saved).expect("it measures");
    assert!(slips[0].missing < 0.005, "{slips:?}");
}
