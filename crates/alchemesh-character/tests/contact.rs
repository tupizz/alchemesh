//! A hand on a knob, before and after somebody moves the knob.

mod common;

use alchemesh_character::{Edit, Model, Problem, Take};
use common::{arm, holding, yaw};
use serde_json::{json, Value};

fn take() -> Take {
    Take::open(arm(|_| ()), holding()).expect("an arm that reaches the knob")
}

/// How far the wrist is from the knob, as any player reads the saved file.
fn gap(file: &[u8], time: f64) -> f64 {
    let model = Model::open(file).expect("the saved file");
    let pose = model.pose("open", time).expect("the clip");
    let [wrist, knob] = ["wrist", "knob"].map(|name| model.place(name, &pose).expect("a node").at);
    wrist.iter().zip(knob).map(|(a, b)| (a - b).powi(2)).sum::<f64>().sqrt()
}

fn worst_gap(file: &[u8]) -> f64 {
    (0..=970).map(|step| gap(file, 1.0 + f64::from(step) / 970.0)).fold(0.0, f64::max)
}

fn up(by: f64) -> Edit {
    Edit::Move { node: "knob".into(), by: [0.0, by, 0.0] }
}

#[test]
fn the_hand_stays_on_the_knob_between_the_keys_too() {
    // The knob goes around an arc of 4.5 in 30 frames. In a thirtieth of a second it turns 1 degree, and
    // the arc is 4.5 * (1 - cos 0.5°) = 0.0002 from its chord. The links add their own, of the same size.
    assert!(worst_gap(&take().save_glb()) < 0.001);
}

#[test]
fn a_higher_knob_takes_the_hand_with_it() {
    let mut take = take();

    take.edit(up(0.8)).expect("a knob that the arm reaches");

    let file = take.save_glb();
    assert!(worst_gap(&file) < 0.001);
    let model = Model::open(&file).expect("the saved file");
    let pose = model.pose("open", 1.0).expect("the clip");
    let wrist = model.place("wrist", &pose).expect("a node").at;
    assert!((wrist[1] - 1.8).abs() < 1e-6, "{wrist:?}");
}

#[test]
fn before_the_grip_and_after_it_the_arm_is_the_one_of_the_clip() {
    let file = take().save_glb();
    let (before, after) = (Model::open(&arm(|_| ())).expect("the source"), Model::open(&file).expect("the saved file"));

    let at = |model: &Model, time| model.place("wrist", &model.pose("open", time).expect("the clip"));

    assert_eq!(at(&after, 0.0), at(&before, 0.0));
    assert_eq!(at(&after, 3.0), at(&before, 3.0));
    assert_eq!(at(&after, 3.7), at(&before, 3.7));
}

#[test]
fn the_hand_neither_jumps_on_nor_off_the_knob() {
    let file = take().save_glb();
    let model = Model::open(&file).expect("the saved file");
    let wrist = |time: f64| model.place("wrist", &model.pose("open", time).expect("the clip")).expect("a node").at;

    // It travels less than 6 in a second at each end. With an ease that starts and stops, the fastest
    // moment is 1.875 times the mean, so a hundredth of a second is never more than 0.12.
    let far = (0..400).map(|step| {
        let [a, b] = [wrist(f64::from(step) / 100.0), wrist(f64::from(step + 1) / 100.0)];
        a.iter().zip(b).map(|(a, b)| (a - b).powi(2)).sum::<f64>().sqrt()
    });
    assert!(far.fold(0.0, f64::max) < 0.12);
}

#[test]
fn the_elbow_stays_below_the_line_of_the_arm() {
    let file = take().save_glb();
    let model = Model::open(&file).expect("the saved file");

    let above = (100..=200).filter(|step| {
        let pose = model.pose("open", f64::from(*step) / 100.0).expect("the clip");
        let [elbow, wrist] = ["elbow", "wrist"].map(|name| model.place(name, &pose).expect("a node").at);
        elbow[1] > wrist[1] * 0.5
    });
    assert_eq!(above.count(), 0);
}

/// The wrist starts `degrees` to one side of a straight arm, and the elbow turns by 30 with the door, from second 1 to
/// second 2, while the hand is on the knob.
fn bending(degrees: f64) -> impl FnOnce(&mut Value) {
    let (sin, cos) = degrees.to_radians().sin_cos();
    move |gltf| {
        gltf["nodes"][2]["translation"] = json!([4.0 * cos, 0, 4.0 * sin]);
        gltf["animations"][2]["channels"].as_array_mut().expect("channels").push(json!({"sampler": 0, "target": {"node": 1, "path": "rotation"}}));
    }
}

#[test]
fn a_clip_that_bends_the_elbow_during_the_hold_does_not_take_the_hand_off() {
    // From 60 to 30 degrees, always to the same side.
    let take = Take::open(arm(bending(60.0)), holding()).expect("an arm that reaches the knob");

    assert!(worst_gap(&take.save_glb()) < 0.001);
}

/// From 15 degrees on one side to 15 on the other. In the frame where the arm of the clip is straight, the solver takes
/// the new side of the elbow for the one to turn from, so both bones turn over between two keys, and the wrist is 0.109
/// from the knob on the way.
#[test]
fn an_elbow_that_goes_through_a_straight_arm_during_the_hold_does_not_take_the_hand_off() {
    let take = Take::open(arm(bending(15.0)), holding()).expect("an arm that reaches the knob");

    assert!(worst_gap(&take.save_glb()) < 0.001);
}

#[test]
fn a_hold_keeps_its_bend_and_orientation_on_both_sides_of_extension() {
    // A crossing at a key, one between keys, and a control from 60 to 30 degrees.
    for angle in [15.0, 15.5, 60.0] {
        let source = arm(bending(angle));
        let reference = Model::open(&source).expect("the incoming pose");
        let take = Take::open(source, holding()).expect("the same hold");
        let saved = Model::open(&take.save_glb()).expect("the recording");
        let incoming = |time| {
            let pose = reference.pose("open", time).expect("the source clip");
            reference.place("wrist", &pose).expect("wrist").at[2]
        };
        assert!(incoming(1.0) > 0.0);
        assert_eq!(incoming(2.0) < 0.0, angle < 30.0);
        if angle == 15.0 {
            assert!(incoming(1.5).abs() < 1e-6);
        }
        let mut last: [Option<[[f64; 4]; 2]>; 2] = [None; 2];
        for i in 0..=970 {
            let time = 1.0 + f64::from(i) / 970.0;
            let original = reference.pose("open", time).expect("reference");
            let target = reference.place("knob", &original).expect("original target").at;
            let preview = take.at("open", time, &[]).expect("live pose");
            let recorded = saved.pose("open", time).expect("recorded pose");
            for ((model, pose), previous) in [(take.model(), &preview), (&saved, &recorded)].into_iter().zip(&mut last) {
                let [upper, lower, hand, knob] = ["shoulder", "elbow", "wrist", "knob"]
                    .map(|name| model.place(name, pose).expect("a joint or target"));
                assert_eq!(knob.at, target);
                let gap = hand.at.iter().zip(target).map(|(a, b)| (a - b).powi(2)).sum::<f64>().sqrt();
                assert!(gap < 0.001, "{angle} degrees at {time} s, gap {gap}");
                assert!(lower.at[1] < 0.0, "elbow switched sides at {time}");
                for joint in [upper, lower, hand] {
                    assert!(joint.at.iter().all(|v| v.is_finite()));
                    assert!((joint.turn.iter().map(|v| v * v).sum::<f64>() - 1.0).abs() < 1e-6);
                }
                let turns = [upper.turn, lower.turn];
                if let Some(before) = previous.replace(turns) {
                    for (a, b) in turns.into_iter().zip(before) {
                        let cos = a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>().abs();
                        // Less than 0.002 rad per sample, over three times the control's peak.
                        assert!(cos > 0.001_f64.cos(), "twist at {time} s in the {angle} degree arm");
                    }
                }
            }
        }
    }
}

#[test]
fn a_knob_out_of_reach_is_refused_and_the_last_good_version_stays() {
    let mut take = take();
    take.edit(up(0.8)).expect("a knob that the arm reaches");
    let good = take.save_glb();

    let refused = take.edit(up(9.2)).expect_err("a knob that nobody reaches");

    // The knob is then 11 high. At second 2 the door has turned it to (2 + 2 cos 30 + 4 sin 30, 11,
    // -4 - 2 sin 30 + 4 cos 30), which is 12.499 from the shoulder, and the arm is 7.
    let Problem::OutOfReach(places) = &refused else { panic!("{refused:?}") };
    let [found] = &places[..] else { panic!("one contact, and not {places:?}") };
    assert_eq!((&*found.contact, &*found.clip), ("hand on the knob", "open"));
    let knob: [f64; 3] = [2.0 + 2.0 * 0.75_f64.sqrt() + 2.0, 11.0, -5.0 + 4.0 * 0.75_f64.sqrt()];
    let needed = knob.iter().map(|v| v * v).sum::<f64>().sqrt() - 7.0;
    let closed = (16.0_f64 + 121.0).sqrt() - 7.0;
    assert!((found.missing - needed.max(closed)).abs() < 1e-3, "{found:?}, and not {needed} or {closed}");
    assert_eq!(take.save_glb(), good);

    take.edit(up(-0.4)).expect("a knob that the arm reaches again");
    assert!(worst_gap(&take.save_glb()) < 0.001);
}

/// The knob goes up by 9.2 and its door down by 8.8, so neither works alone and the knob ends 0.4 higher.
#[test]
fn moves_that_belong_together_are_one_edit() {
    let mut take = take();
    let first = take.save_glb();
    let door = Edit::Move { node: "door".into(), by: [0.0, -8.8, 0.0] };
    for alone in [up(9.2), door.clone()] {
        assert!(matches!(take.edit(alone), Err(Problem::OutOfReach(_))));
    }

    take.edit(Edit::All(vec![up(9.2), door])).expect("a knob that the arm reaches in the end");

    let edited = take.save_glb();
    assert!(worst_gap(&edited) < 0.001);
    assert_eq!(take.edits().len(), 1);
    // The saved project keeps what each of them was bound to.
    assert!(["knob", "door"].iter().all(|node| take.nodes().contains_key(*node)));
    assert_eq!(Take::reopen(arm(|_| ()), &take.save()).expect("the project").save_glb(), edited);
    assert!(take.undo());
    assert_eq!(take.save_glb(), first);
}

#[test]
fn undo_goes_back_to_the_same_bytes_and_redo_too() {
    let mut take = take();
    let first = take.save_glb();
    take.edit(up(0.8)).expect("an edit");
    let second = take.save_glb();

    assert!(take.undo());
    assert_eq!(take.save_glb(), first);
    assert!(take.redo());
    assert_eq!(take.save_glb(), second);
    assert!(!take.redo());
}

#[test]
fn a_project_opens_again_with_its_edits_and_can_still_undo_them() {
    let mut take = take();
    let first = take.save_glb();
    take.edit(up(0.8)).expect("an edit");
    take.edit(Edit::Swing { clip: "open".into(), node: "door".into(), times: 0.5 }).expect("an edit");

    let mut opened = Take::reopen(arm(|_| ()), &take.save()).expect("the project");

    assert_eq!(opened.save_glb(), take.save_glb());
    assert!(opened.undo() && opened.undo() && !opened.undo());
    assert_eq!(opened.save_glb(), first);
}

#[test]
fn half_of_the_swing_is_half_of_the_angle_and_the_hand_follows() {
    let mut take = take();

    take.edit(Edit::Swing { clip: "open".into(), node: "door".into(), times: 0.5 }).expect("an edit");

    let file = take.save_glb();
    let model = Model::open(&file).expect("the saved file");
    let door = model.place("door", &model.pose("open", 2.0).expect("the clip")).expect("a node").turn;
    assert!(door.iter().zip(yaw(15.0)).all(|(a, b)| (a - b).abs() < 1e-6), "{door:?}");
    assert!(worst_gap(&file) < 0.001);
}

#[test]
fn a_shorter_hold_ends_the_clip_sooner_and_lets_go_sooner() {
    let mut take = take();

    take.edit(Edit::Stretch { clip: "open".into(), from: 1.0, to: 2.0, seconds: 0.25 }).expect("an edit");

    let file = take.save_glb();
    let model = Model::open(&file).expect("the saved file");
    assert_eq!(model.seconds("open"), Some(3.25));
    assert_eq!(model.seconds("bend"), Some(1.0));
    // What was at second 2 is at 1.25, and the arm is free at 2.25 as it was at 3.
    assert!(gap(&file, 1.25) < 1e-6);
    let before = Model::open(&arm(|_| ())).expect("the source");
    let free = |model: &Model, time| model.place("wrist", &model.pose("open", time).expect("the clip"));
    assert_eq!(free(&model, 2.25), free(&before, 3.0));
}

#[test]
fn a_part_can_start_at_a_key_that_the_file_has_rounded() {
    let shorter = || Edit::Stretch { clip: "open".into(), from: 1.1, to: 1.9, seconds: 0.4 };
    let mut take = take();
    take.edit(shorter()).expect("an edit");
    // A file keeps 1.1 as 1.10000002, so the same second is already there and is not quite the same.
    // Without the name of its original, as another program would save it.
    let mut file = take.save_glb();
    let mark = file.windows(11).position(|part| part == b"edited_from").expect("the mark");
    file[mark..mark + 11].copy_from_slice(b"another_key");
    let mut again = Take::open(file, Default::default()).expect("the saved file");

    again.edit(Edit::Stretch { clip: "open".into(), from: 1.1, to: 1.5, seconds: 0.2 }).expect("an edit");

    let model = Model::open(&again.save_glb()).expect("the saved file");
    let long = model.seconds("open").expect("the clip");
    assert!((long - 3.4).abs() < 1e-6, "{long}");
}

#[test]
fn everything_that_the_edit_is_not_about_stays_in_the_file() {
    let source = arm(|_| ());
    let mut take = Take::open(source.clone(), holding()).expect("an arm");

    take.edit(up(0.8)).expect("an edit");

    let file = take.save_glb();
    let (before, after) = (Model::open(&source).expect("the source"), Model::open(&file).expect("the saved file"));
    for part in ["meshes", "materials", "skins", "scenes", "scene", "extras"] {
        assert_eq!(after.json()[part], before.json()[part], "{part}");
    }
    assert_eq!(after.json()["animations"][0], before.json()["animations"][0]);
    assert_eq!(after.json()["animations"][1], before.json()["animations"][1]);
    for step in 0..=20 {
        let time = f64::from(step) / 20.0;
        let [a, b] = [&before, &after].map(|model| model.surface("body", &model.pose("bend", time).expect("a clip")));
        assert_eq!(a, b);
    }
    // The watch is half a unit from the wrist, whatever the arm does.
    let pose = after.pose("open", 1.5).expect("the clip");
    let [wrist, watch] = ["wrist", "watch"].map(|name| after.place(name, &pose).expect("a node").at);
    let far = wrist.iter().zip(watch).map(|(a, b)| (a - b).powi(2)).sum::<f64>().sqrt();
    assert!((far - 0.5).abs() < 1e-6);
}

#[test]
fn a_drag_shows_what_the_edit_will_save_and_saves_nothing() {
    let mut take = take();
    let saved = take.save_glb();

    let dragged = take.at("open", 1.5, &[("knob", [0.0, 0.8, 0.0])]).expect("a pose");

    assert_eq!(take.save_glb(), saved);
    take.edit(up(0.8)).expect("an edit");
    let model = Model::open(&take.save_glb()).expect("the saved file");
    let kept = model.place("wrist", &model.pose("open", 1.5).expect("the clip")).expect("a node").at;
    let shown = take.model().place("wrist", &dragged).expect("a node").at;
    assert!(shown.iter().zip(kept).all(|(a, b)| (a - b).abs() < 1e-3), "{shown:?} and {kept:?}");
    assert!(matches!(take.at("open", 1.5, &[("knob", [0.0, 30.0, 0.0])]), Err(Problem::OutOfReach(_))));
}

#[test]
fn a_motion_that_cannot_work_is_refused_when_it_opens() {
    let refuse = |change: &dyn Fn(&mut alchemesh_character::Contact)| {
        let mut motion = holding();
        change(&mut motion.clips[0].contacts[0]);
        match Take::open(arm(|_| ()), motion) {
            Err(Problem::Other(reason)) => reason,
            other => panic!("a refusal, and not {:?}", other.map(|_| ())),
        }
    };

    assert!(refuse(&|contact| contact.joints[1] = "tail".into()).contains("tail"));
    assert!(refuse(&|contact| contact.joints[0] = "door".into()).contains("door"));
    assert!(refuse(&|contact| contact.keys.swap(0, 1)).contains("time"));
    let own = refuse(&|contact| contact.keys.iter_mut().filter_map(|key| key.hold.as_mut()).for_each(|hold| hold.on = Some("watch".into())));
    assert!(own.contains("watch"), "{own}");
}

/// A prepared bend plane belongs to the current source, edited clip and hold interval.
/// Seeking backwards, replacing a source at the same paths and rolling back edits must
/// all agree with a new take built for that state.
#[test]
fn seeking_and_replacing_the_clip_do_not_reuse_a_previous_holds_plane() {
    let stretch = || Edit::Stretch { clip: "open".into(), from: 1.0, to: 2.0, seconds: 0.6 };
    let compare = |take: &Take, degrees, shorter| {
        let mut fresh = Take::open(arm(bending(degrees)), holding()).expect("independent reference");
        if shorter {
            fresh.edit(stretch()).expect("retimed reference");
        }
        for fraction in [0.5, 0.99, 0.01, 0.4835, 0.5, 0.5165] {
            let t = 1.0 + fraction * if shorter { 0.6 } else { 1.0 };
            let expected = fresh.at("open", t, &[]).expect("reference");
            let actual = take.at("open", t, &[]).expect("seek");
            for name in ["shoulder", "elbow", "wrist", "knob"] {
                let reference = fresh.model().place(name, &expected).expect("reference joint");
                let observed = take.model().place(name, &actual).expect("joint in current revision");
                assert_eq!(observed, reference, "{name} at {t} s after changing the take");
            }
            let [hand, target] = ["wrist", "knob"].map(|n| take.model().place(n, &actual).expect("pose").at);
            assert!(hand.iter().zip(target).all(|(x, y)| (x - y).abs() < 1e-6));
        }
    };
    let mut take = Take::open(arm(bending(15.0)), holding()).expect("crossing");
    compare(&take, 15.0, false);
    take.edit(stretch()).expect("retime the crossing");
    compare(&take, 15.0, true);
    assert!(take.undo());
    compare(&take, 15.0, false);
    assert!(take.redo());
    take.replace(arm(bending(60.0))).expect("same paths, different bend");
    compare(&take, 60.0, true);
    assert!(take.edit(up(30.0)).is_err());
    compare(&take, 60.0, true);
    take.replace(arm(bending(15.5))).expect("crossing between keys");
    compare(&take, 15.5, true);
}

#[test]
fn a_bone_without_a_length_is_refused_by_the_name_of_the_contact() {
    let flat = arm(|gltf| gltf["nodes"][1]["translation"] = json!([0, 0, 0]));

    let refused = Take::open(flat, holding()).err().expect("an upper arm of length 0").to_string();

    assert!(refused.contains("hand on the knob") && refused.contains("length"), "{refused}");
}

#[test]
fn a_file_with_a_part_that_a_save_would_lose_is_refused_and_a_copy_keeps_it() {
    let mut file = arm(|_| ());
    file.extend(4_u32.to_le_bytes());
    file.extend(b"NOTEkeep");
    let size = (file.len() as u32).to_le_bytes();
    file[8..12].copy_from_slice(&size);

    let refused = Take::open(file.clone(), holding()).err().expect("a chunk that is neither JSON nor BIN").to_string();

    assert!(refused.contains("chunks"), "{refused}");
    assert_eq!(Model::open(&file).expect("a file to look at").save(), file);
}

#[test]
fn a_clip_of_hours_is_refused_by_its_name_and_the_last_good_version_stays() {
    let mut take = Take::open(arm(|_| ()), holding()).expect("a take");
    let before = take.save_glb();
    let why = take.edit(Edit::Stretch { clip: "open".into(), from: 1.0, to: 2.0, seconds: 1e9 }).expect_err("too long").to_string();
    assert!(why.contains("'open'") && why.contains("600 s"), "{why}");
    assert!(take.save_glb() == before);
    // Ten minutes are the most, with the second before and the two after.
    take.edit(Edit::Stretch { clip: "open".into(), from: 1.0, to: 2.0, seconds: 597.0 }).expect("ten minutes");
}
