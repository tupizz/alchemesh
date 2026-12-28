//! A still scene gets bones that move with `--rig`, on the real binary.
//!
//! The scene is the one of `common::still`: a sleeve and a stud on an arm with its elbow at (3, 0, 0).
#[path = "../../alchemesh-character/tests/common/mod.rs"]
mod common;
mod folder;

use alchemesh_character::Model;
use common::{arm, still};
use folder::Folder;
use serde_json::{json, Value};

const RIG: [&str; 6] = [
    "--input", "arm.glb", "--rig", "arm.json", "--output", "out.glb",
];

/// The forearm goes up by some degrees, and the sleeve bends at the elbow.
fn wave(degrees: f64) -> Value {
    json!({
        "bends": [{"part": "sleeve", "from": "arm", "to": "forearm", "start": [2, 0, 0], "end": [4, 0, 0]}],
        "clips": [{"clip": "wave", "tracks": [{"node": "forearm", "degrees": [[0, [0, 0, 0]], [1.5, [0, 0, degrees]]]}]}]
    })
}

fn folder(rig: &Value) -> Folder {
    Folder::new(&[
        ("arm.glb", &still(|_| ())),
        ("arm.json", rig.to_string().as_bytes()),
    ])
}

/// Where the near end of the stud is when the clip is over.
fn stud(file: &[u8]) -> [f64; 3] {
    let model = Model::open(file).expect("the saved file");
    let pose = model.pose("wave", 1.5).expect("the clip");
    model.surface("stud", &pose).expect("a stud")[0]
}

fn assert_near(found: [f64; 3], wanted: [f64; 3]) {
    let far = (0..3)
        .map(|k| (found[k] - wanted[k]).abs())
        .fold(0.0, f64::max);
    assert!(far < 1e-3, "{found:?} instead of {wanted:?}");
}

#[test]
fn a_still_scene_becomes_a_character_in_every_interface() {
    let dir = folder(&wave(90.0));

    let once = dir.run(&[&RIG[..4], &["--output", "once.glb"]].concat());
    assert_eq!(once.code, Some(0), "{}", once.stderr);
    let (proposal, id) = dir.prepared(&RIG);
    // What is saved is what somebody looked at.
    dir.write("arm.json", wave(10.0).to_string().as_bytes());
    let saved = dir.run(&["confirm", "--proposal", &proposal, "--id", &id]);
    assert_eq!(saved.code, Some(0), "{}", saved.stderr);
    dir.write("arm.json", wave(90.0).to_string().as_bytes());
    let ask =
        json!({"action": "prepare", "input": "arm.glb", "rig": "arm.json", "output": "mcp.glb"});
    let (failed, answer) = dir.mcp(".", &ask);
    assert!(!failed, "{answer:#}");
    let ask = json!({"action": "confirm", "proposal": answer["proposal"], "id": answer["id"]});
    assert!(!dir.mcp(".", &ask).0);

    assert_near(stud(&dir.read("out.glb")), [3.0, 1.0, 0.0]);
    assert!(dir.read("out.glb") == dir.read("once.glb"));
    assert!(dir.read("out.glb") == dir.read("mcp.glb"));
    assert!(dir.read("arm.glb") == still(|_| ()));
    assert!(once.text.contains("clip 'wave'  1.5 s"), "{}", once.text);
    assert!(once.text.contains("sleeve"), "{}", once.text);
    assert_eq!(answer["clips"], json!([{"name": "wave", "seconds": 1.5}]));
    assert_eq!(answer["bends"], json!(["sleeve"]));
}

#[test]
fn the_character_is_ready_for_motion() {
    let dir = folder(&wave(90.0));
    assert_eq!(dir.run(&RIG).code, Some(0));

    let (_, found) = dir.mcp(".", &json!({"action": "list", "input": "out.glb"}));
    assert_eq!(found["clips"], json!([{"name": "wave", "seconds": 1.5}]));
    assert_eq!(found["motion_blocked"], Value::Null);

    let up = json!({"motion": {"clips": []}, "edits": [{"move": {"node": "forearm", "by": [0, 0.5, 0]}}]});
    dir.write("up.json", up.to_string().as_bytes());
    let r = dir.run(&[
        "--input", "out.glb", "--motion", "up.json", "--output", "up.glb",
    ]);
    assert_eq!(r.code, Some(0), "{}", r.stderr);
    assert_near(stud(&dir.read("up.glb")), [3.0, 1.5, 0.0]);
}

#[test]
fn a_forged_candidate_is_found_out() {
    let made = |scene: Vec<u8>, rig: &Value| {
        let dir = Folder::new(&[
            ("arm.glb", &scene),
            ("arm.json", rig.to_string().as_bytes()),
        ]);
        let out = dir.run(&RIG);
        assert_eq!(out.code, Some(0), "{}", out.stderr);
        dir.read("out.glb")
    };
    let cases = [
        // Another colour, and the same clip
        (
            "materials",
            made(
                still(|scene| scene["materials"][0]["name"] = json!("other")),
                &wave(90.0),
            ),
        ),
        // A part that is somewhere else before anything moves
        (
            "stud",
            made(
                still(|scene| scene["nodes"][3]["translation"] = json!([1, 0.1, 0])),
                &wave(90.0),
            ),
        ),
        // Another clip than the one in the record
        ("file", made(still(|_| ()), &wave(80.0))),
    ];
    for (what, candidate) in cases {
        let dir = folder(&wave(90.0));
        let (proposal, _) = dir.prepared(&RIG);
        let id = dir.forge(&proposal, &candidate);

        let r = dir.run(&["confirm", "--proposal", &proposal, "--id", &id]);

        assert_eq!(r.code, Some(3), "{what}: {}", r.stderr);
        assert!(r.stderr.contains(what), "{what}: {}", r.stderr);
        assert!(!dir.names().contains(&"out.glb".into()), "{what}");
    }
}

#[test]
fn a_rig_goes_with_no_other_edit() {
    let dir = folder(&wave(90.0));
    for (flag, value) in [
        ("--motion", "arm.json"),
        ("--node", "stud"),
        ("--unit", "mm"),
    ] {
        let r = dir.run(&[&RIG[..], &[flag, value]].concat());
        assert_eq!(r.code, Some(2), "{flag}");
        assert!(
            r.stderr.contains(flag) && r.stderr.contains("--rig"),
            "{}",
            r.stderr
        );
    }
    for key in ["motion", "node", "unit"] {
        let mut ask = json!({"action": "prepare", "input": "arm.glb", "rig": "arm.json", "output": "out.glb"});
        ask[key] = json!("arm.json");
        let (failed, answer) = dir.mcp(".", &ask);
        let reason = answer["reason"].as_str().expect("a reason");
        assert!(
            failed && reason.contains(key) && reason.contains("rig"),
            "{reason}"
        );
    }
    assert_eq!(dir.names(), ["arm.glb", "arm.json"]);
}

#[test]
fn a_rig_with_a_mistake_says_where_it_is() {
    let mut lost = wave(90.0);
    lost["clips"][0]["tracks"][0]["node"] = json!("paw");
    let mut typo = wave(90.0);
    typo["clip"] = json!([]);
    for (text, wanted) in [
        ("{".to_owned(), "arm.json"),
        (typo.to_string(), "`clip`"),
        (lost.to_string(), "'paw'"),
    ] {
        let dir = folder(&json!({}));
        dir.write("arm.json", text.as_bytes());
        let r = dir.run(&RIG);
        assert_eq!(r.code, Some(4), "{}", r.stderr);
        assert!(r.stderr.contains(wanted), "{wanted}: {}", r.stderr);
        assert_eq!(dir.names(), ["arm.glb", "arm.json"]);
    }

    // A file that already moves is for --motion.
    let dir = folder(&wave(90.0));
    dir.write("arm.glb", &arm(|_| ()));
    let r = dir.run(&RIG);
    assert_eq!(r.code, Some(4));
    assert!(r.stderr.contains("--motion"), "{}", r.stderr);
}
