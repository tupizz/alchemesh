//! From the groups of a scene to a character that moves. The numbers come from the drawing in `common::still`.
mod common;

use alchemesh_character::{Model, Pose, Rig, Take};
use common::{still, yaw};
use serde_json::{json, Value};

fn near(found: [f64; 3], wanted: [f64; 3]) {
    assert!(found.iter().zip(wanted).all(|(a, b)| (a - b).abs() < 1e-5), "{found:?} is not {wanted:?}");
}

fn rig(value: Value) -> Rig {
    serde_json::from_value(value).expect("a rig")
}

/// The sleeve bends from x = 2 to x = 4, around the elbow at x = 3.
fn sleeve() -> Value {
    json!([{"part": "sleeve", "from": "arm", "to": "forearm", "start": [2, 0, 0], "end": [4, 0, 0]}])
}

fn fold() -> Value {
    json!([{"clip": "fold", "tracks": [{"node": "forearm", "degrees": [[0, [0, 0, 0]], [1, [0, 0, 90]]]}]}])
}

fn recorded(value: Value) -> Model {
    let file = rig(value).record(&still(|_| ())).expect("a character");
    Model::open(&file).expect("a file that opens")
}

fn tracks(tracks: Value) -> Model {
    recorded(json!({"clips": [{"clip": "move", "tracks": tracks}]}))
}

fn at(model: &Model, time: f64) -> Pose {
    let clip = model.clips().next().expect("a clip").to_owned();
    model.pose(&clip, time).expect("a pose")
}

/// How far a node is turned around Z, in degrees.
fn around_z(model: &Model, node: &str, time: f64) -> f64 {
    let [_, _, z, w] = model.place(node, &at(model, time)).expect("a node").turn;
    2.0 * z.atan2(w).to_degrees()
}

fn refusal(value: Value, change: impl FnOnce(&mut Value)) -> String {
    let made = rig(value.clone()).record(&still(change)).map(|file| file.len());
    made.expect_err(&format!("this has to be refused: {value}"))
}

#[test]
fn a_sleeve_bends_between_two_bones_and_what_hangs_from_the_forearm_goes_with_it() {
    let model = recorded(json!({"bends": sleeve(), "clips": fold()}));

    let rest = model.surface("sleeve", &at(&model, 0.0)).expect("points");
    near(rest[0], [2.5, 0.2, 0.0]);
    near(rest[2], [7.0, 0.0, 0.0]);

    // At a quarter of the way the sleeve goes with the forearm by 5/32, and halfway by 1/2.
    let end = at(&model, 1.0);
    let bent = model.surface("sleeve", &end).expect("points");
    near(bent[0], [2.5 * 27.0 / 32.0 + 2.8 * 5.0 / 32.0, 0.2 * 27.0 / 32.0 - 0.5 * 5.0 / 32.0, 0.0]);
    near(bent[1], [2.9, 0.1, 0.0]);
    near(bent[2], [3.0, 4.0, 0.0]);
    near(bent[3], [1.0, 0.0, 0.0]);
    // The stud goes from (4, 0, 0) to (6, 0, 0) at rest.
    let stud = model.surface("stud", &end).expect("points");
    near(stud[0], [3.0, 1.0, 0.0]);
    near(stud[1], [3.0, 3.0, 0.0]);
}

#[test]
fn a_part_that_shares_its_mesh_bends_where_it_is_and_the_other_one_stays_whole() {
    let bends = json!([{"part": "patch", "from": "arm", "to": "forearm", "start": [0, 0, 0], "end": [0, 2, 0]}]);
    let model = recorded(json!({"bends": bends, "clips": fold()}));

    // Its points are at (2, 0, 0), (2, 2, 0) and (1, 0, 0) in the scene.
    let rest = model.surface("patch", &at(&model, 0.0)).expect("points");
    near(rest[0], [2.0, 0.0, 0.0]);
    near(rest[1], [2.0, 2.0, 0.0]);
    near(rest[2], [1.0, 0.0, 0.0]);
    let bent = model.surface("patch", &at(&model, 1.0)).expect("points");
    near(bent[0], [2.0, 0.0, 0.0]);
    near(bent[1], [1.0, -1.0, 0.0]);

    let json = model.json();
    let mesh = |name: &str| {
        let node = json["nodes"].as_array().expect("nodes").iter().find(|node| node["name"] == name).expect("a node");
        &json["meshes"][node["mesh"].as_u64().expect("a mesh") as usize]["primitives"][0]["attributes"]
    };
    assert!(mesh("stud").get("JOINTS_0").is_none(), "the stud has no bones of its own");
    assert!(mesh("patch").get("JOINTS_0").is_some());
}

#[test]
fn two_keys_start_and_stop_softly_and_a_hold_is_still() {
    let model = tracks(json!([{"node": "forearm", "degrees": [[0, [0, 0, 0]], [1, [0, 0, 90]], [2, [0, 0, 90]], [3, [0, 0, 30]]]}]));
    // 3 t^2 - 2 t^3 is 5/32 at a quarter.
    for (time, wanted) in [(0.25, 14.0625), (0.5, 45.0), (0.75, 75.9375), (1.0, 90.0), (1.4, 90.0), (2.0, 90.0), (3.0, 30.0)] {
        let found = around_z(&model, "forearm", time);
        assert!((found - wanted).abs() < 0.06, "{found} instead of {wanted} degrees at {time} s");
    }
}

#[test]
fn keys_in_one_direction_go_on_without_a_stop() {
    let model = tracks(json!([{"node": "forearm", "degrees": [[0, [0, 0, 0]], [1, [0, 0, 30]], [2, [0, 0, 60]]]}]));
    let speed = (around_z(&model, "forearm", 1.05) - around_z(&model, "forearm", 0.95)) / 0.1;
    assert!((25.0..50.0).contains(&speed), "{speed} degrees a second at the key in the middle");
}

#[test]
fn a_wheel_that_repeats_turns_evenly_through_its_seam() {
    let clips = json!([{"clip": "roll", "repeats": true, "tracks": [{"node": "forearm", "degrees": [[0, [0, 0, 0]], [2, [0, 0, 360]]]}]}]);
    let model = recorded(json!({ "clips": clips }));
    for (time, wanted) in [(0.1, 18.0), (0.5, 90.0), (0.9, 162.0)] {
        let found = around_z(&model, "forearm", time);
        assert!((found - wanted).abs() < 0.06, "{found} instead of {wanted} degrees at {time} s");
    }
    near(model.surface("stud", &at(&model, 1.0)).expect("points")[0], [2.0, 0.0, 0.0]);
    near(model.surface("stud", &at(&model, 2.0)).expect("points")[0], [4.0, 0.0, 0.0]);
}

#[test]
fn degrees_go_around_x_then_y_then_z() {
    let model = tracks(json!([{"node": "forearm", "degrees": [[0, [90, 0, 90]]]}]));
    let pose = at(&model, 0.0);
    // Up along Y goes to Z around X, and Z stays there around Z. X goes to Y.
    let stud = model.surface("stud", &pose).expect("points");
    near(stud[2], [3.0, 1.0, 2.0]);
    near(stud[1], [3.0, 3.0, 0.0]);
}

#[test]
fn moves_and_scales_start_from_the_rest() {
    let model = tracks(json!([
        {"node": "forearm", "move": [[0, [0, 0, 0]], [1, [0, 0.5, 0]]]},
        {"node": "patch", "scale": [[0, [1, 1, 1]], [1, [1.5, 1, 1]]]}
    ]));
    let end = at(&model, 1.0);
    near(model.place("forearm", &end).expect("a node").at, [3.0, 0.5, 0.0]);
    near(model.surface("patch", &end).expect("points")[1], [2.0, 3.0, 0.0]);
    near(model.surface("patch", &end).expect("points")[2], [1.0, 0.0, 0.0]);
}

#[test]
fn a_name_that_is_there_twice_needs_its_path() {
    let twins = |scene: &mut Value| {
        let nodes = scene["nodes"].as_array_mut().expect("nodes");
        nodes.push(json!({"name": "other", "children": [7]}));
        nodes.push(json!({"name": "forearm", "translation": [0, 9, 0]}));
        scene["scenes"][0]["nodes"] = json!([0, 6]);
    };
    let clip = |node: &str| json!({"clips": [{"clip": "a", "tracks": [{"node": node, "move": [[0, [0, 0, 1]]]}]}]});

    let why = refusal(clip("forearm"), twins);
    assert!(why.contains("'arm/forearm'") && why.contains("'other/forearm'"), "{why}");

    let file = rig(clip("other/forearm")).record(&still(twins)).expect("one of them");
    let model = Model::open(&file).expect("opens");
    near(model.place("other/forearm", &at(&model, 0.0)).expect("a node").at, [0.0, 9.0, 1.0]);
    near(model.place("arm/forearm", &at(&model, 0.0)).expect("a node").at, [3.0, 0.0, 0.0]);
}

#[test]
fn the_new_file_is_an_original_for_holds_and_edits() {
    let source = still(|scene| scene["nodes"][4]["translation"] = json!([4, 0, 0]));
    let file = rig(json!({"bends": sleeve(), "clips": fold()})).record(&source).expect("a character");
    let hold = json!({"at": [3, 5, 0]});
    let motion = json!({"clips": [{"clip": "fold", "contacts": [{"name": "end on the wall", "joints": ["arm", "forearm", "end"],
        "bend": [0, -1, 0], "keys": [{"time": 0.5, "hold": hold}, {"time": 1, "hold": hold}]}]}]});
    let take = Take::open(file, serde_json::from_value(motion).expect("a motion")).expect("within reach");
    let saved = Model::open(&take.save_glb()).expect("opens");
    near(saved.place("end", &at(&saved, 0.7)).expect("the end").at, [3.0, 5.0, 0.0]);
}

#[test]
fn a_file_that_already_moves_and_a_rig_that_makes_no_sense_are_refused() {
    let one = |bend: Value| json!({"bends": [bend], "clips": fold()});
    let bend = |change: fn(&mut Value)| {
        let mut bend = sleeve()[0].clone();
        change(&mut bend);
        one(bend)
    };
    let track = |track: Value| json!({"clips": [{"clip": "a", "tracks": [track]}]});
    let turns = |keys: Value| track(json!({"node": "forearm", "degrees": keys}));
    let none: fn(&mut Value) = |_| ();
    type Case = (Value, fn(&mut Value), &'static str);
    let cases: Vec<Case> = vec![
        (json!({"clips": []}), none, "at least one clip"),
        (json!({"clips": [fold()[0], fold()[0]]}), none, "two clips 'fold'"),
        (json!({"clips": [{"clip": " ", "tracks": fold()[0]["tracks"]}]}), none, "a name"),
        (json!({"clips": [{"clip": "a", "tracks": []}]}), none, "'a' moves nothing"),
        (json!({"clips": fold()}), |scene| scene["animations"] = json!([{"name": "old"}]), "still scene"),
        (bend(|b| b["part"] = json!("cuff")), none, "no node 'cuff'"),
        (bend(|b| b["part"] = json!("arm")), none, "'arm' has no mesh"),
        (bend(|b| b["to"] = json!("arm")), none, "two different bones"),
        (bend(|b| b["to"] = json!("sleeve")), none, "cannot be its own bone"),
        (bend(|b| b["end"] = b["start"].clone()), none, "same place"),
        (bend(|b| (b["start"], b["end"]) = (json!([8, 0, 0]), json!([9, 0, 0]))), none, "none of its points goes with 'forearm'"),
        (bend(|b| (b["start"], b["end"]) = (json!([0, 0, 0]), json!([0.5, 0, 0]))), none, "none of its points goes with 'arm'"),
        (json!({"bends": [sleeve()[0], sleeve()[0]], "clips": fold()}), none, "two bends"),
        (json!({"bends": sleeve(), "clips": [{"clip": "a", "tracks": [{"node": "sleeve", "move": [[0, [0, 0, 1]]]}]}]}), none, "move its bones"),
        (bend(|_| ()), |scene| scene["nodes"][5]["name"] = json!("sleeve"), "two nodes 'sleeve'"),
        (bend(|_| ()), |scene| scene["nodes"][5]["matrix"] = json!([1]), "matrix"),
        (bend(|_| ()), |scene| scene["nodes"][2]["scale"] = json!([-1, 1, 1]), "mirrored"),
        (track(json!({"node": "forearm"})), none, "no keys"),
        (json!({"clips": [{"clip": "a", "tracks": [fold()[0]["tracks"][0], fold()[0]["tracks"][0]]}]}), none, "two tracks for 'forearm'"),
        (turns(json!([])), none, "no keys"),
        (turns(json!([[1, [0, 0, 0]], [1, [0, 0, 1]]])), none, "later than"),
        (turns(json!([[1, [0, 0, 0]], [1.000_000_01, [0, 0, 1]]])), none, "later than"),
        (turns(json!([[-1, [0, 0, 0]]])), none, "seconds"),
        (turns(json!([[0, [0, 0, 0]], [1e9, [0, 0, 1]]])), none, "seconds"),
        (turns(json!([[0, [0, 0, 1e300]]])), none, "too large"),
        (track(json!({"node": "patch", "scale": [[0, [1, 0, 1]]]})), none, "more than 0"),
        (track(json!({"node": "forearm", "scale": [[0, [1, 2, 1]]]})), none, "uneven scale"),
        (json!({"clips": [{"clip": "a", "repeats": true, "tracks": fold()[0]["tracks"]}]}), none, "ends where it starts"),
        (json!({"clips": [{"clip": "a", "repeats": true, "tracks": [
            {"node": "forearm", "move": [[0, [0, 0, 0]], [1, [0, 0, 0]]]}, {"node": "stud", "move": [[0, [0, 0, 0]], [2, [0, 0, 0]]]}]}]}), none, "same length"),
    ];
    for (value, change, wanted) in cases {
        let why = refusal(value.clone(), change);
        assert!(why.contains(wanted), "{wanted:?} is not in {why:?}, for {value}");
    }
}

#[test]
fn a_turned_rest_stays_and_the_degrees_are_in_its_axes() {
    let turned = |scene: &mut Value| scene["nodes"][1]["rotation"] = json!(yaw(90.0));
    let clips = json!({"clips": [{"clip": "a", "tracks": [{"node": "forearm", "degrees": [[0, [0, 0, 0]], [1, [0, 0, 90]]]}]}]});
    let model = Model::open(&rig(clips).record(&still(turned)).expect("a character")).expect("opens");
    // Its X looks to -Z, and its Y stays up. The turn takes X to Y.
    near(model.surface("stud", &at(&model, 0.0)).expect("points")[0], [3.0, 0.0, -1.0]);
    near(model.surface("stud", &at(&model, 1.0)).expect("points")[0], [3.0, 1.0, 0.0]);
}

#[test]
fn a_number_that_asks_for_too_many_keys_is_refused_by_the_name_of_its_track() {
    let spin = |degrees: f64| json!({"clips": [{"clip": "spin", "tracks": [{"node": "forearm", "degrees": [[0, [0, 0, 0]], [600, [0, 0, degrees]]]}]}]});
    let why = refusal(spin(36_000_000.0), |_| ());
    assert!(why.contains("'forearm'") && why.contains("'spin'") && why.contains("keys"), "{why}");

    // Ten minutes at three turns a minute are fine.
    let model = recorded(spin(10_800.0));
    let found = around_z(&model, "forearm", 300.0);
    assert!((found.rem_euclid(360.0)).min(360.0 - found.rem_euclid(360.0)) < 0.06, "{found} degrees after 15 turns");
}
