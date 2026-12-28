//! Edits of a recorded character with `--motion`, on the real binary.
//!
//! The arm and the door are the ones of the tests of `alchemesh-character`, written number by
//! number. The knob is at (4, 1, 0) metres when the hand takes it at second 1.
#[path = "../../alchemesh-character/tests/common/mod.rs"]
mod common;

use alchemesh_character::Model;
use alchemesh_verify::FileId;
use common::{arm, holding};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

struct Folder(PathBuf);

struct Ran {
    code: Option<i32>,
    json: Value,
    text: String,
    stderr: String,
}

fn project(edits: &Value) -> String {
    json!({"motion": holding(), "edits": edits}).to_string()
}

/// The knob goes up, and the hand has to follow.
fn up(metres: f64) -> Value {
    json!([{"move": {"node": "knob", "by": [0, metres, 0]}}])
}

const EDIT: [&str; 6] = [
    "--input", "arm.glb", "--motion", "arm.json", "--output", "out.glb",
];

impl Folder {
    fn new(edits: &Value) -> Self {
        use std::sync::atomic::{AtomicU32, Ordering};
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let name = format!("alchemesh motion {}-{id}", std::process::id());
        let dir = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&dir).expect("temp dir");
        let dir = Self(dir.canonicalize().expect("real path"));
        dir.write("arm.glb", &arm(|_| ()));
        dir.write("arm.json", project(edits).as_bytes());
        dir
    }

    fn write(&self, name: &str, bytes: &[u8]) {
        std::fs::write(self.0.join(name), bytes).expect("write");
    }

    fn read(&self, name: &str) -> Vec<u8> {
        std::fs::read(self.0.join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
    }

    fn names(&self) -> Vec<String> {
        let all = std::fs::read_dir(&self.0).expect("list");
        let mut all: Vec<String> = all
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        all.sort();
        all
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-edit"));
        cmd.current_dir(&self.0).args(args);
        cmd.env_remove("ALCHEMESH_MCP_ROOT");
        cmd
    }

    fn run(&self, args: &[&str]) -> Ran {
        let out = self.command(args).output().expect("run alchemesh-edit");
        Ran {
            code: out.status.code(),
            json: serde_json::from_slice(&out.stdout).unwrap_or(Value::Null),
            text: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        }
    }

    fn prepared(&self) -> (String, String) {
        let r = self.run(&[&["prepare"], &EDIT[..], &["--json"]].concat());
        assert_eq!(r.code, Some(0), "{}", r.stderr);
        let text = |key: &str| r.json[key].as_str().expect(key).to_owned();
        (text("proposal"), text("id"))
    }

    /// One tool call in a session of its own, limited to this folder.
    fn mcp(&self, root: &str, arguments: &Value) -> (bool, Value) {
        let mut server = self
            .command(&["--mcp", "--root", root])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("start");
        let request = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": "edit_glb", "arguments": arguments}});
        writeln!(server.stdin.take().expect("stdin"), "{request}").expect("send");
        let out = server.wait_with_output().expect("answer");
        let answer: Value = serde_json::from_slice(&out.stdout).expect("one JSON object");
        let result = &answer["result"];
        let text = result["content"][0]["text"].as_str().expect("text");
        let failed = result["isError"].as_bool().expect("isError");
        (failed, serde_json::from_str(text).expect("JSON"))
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Where the hand is when it takes the knob.
fn hand(file: &[u8]) -> [f64; 3] {
    let model = Model::open(file).expect("the saved file");
    let pose = model.pose("open", 1.0).expect("the clip");
    model.place("wrist", &pose).expect("a wrist").at
}

fn assert_near(found: [f64; 3], wanted: [f64; 3]) {
    let far = (0..3)
        .map(|k| (found[k] - wanted[k]).abs())
        .fold(0.0, f64::max);
    assert!(far < 1e-3, "{found:?} instead of {wanted:?}");
}

#[test]
fn the_hand_follows_what_was_moved_in_every_interface() {
    let dir = Folder::new(&up(0.5));

    let once = dir.run(&[&EDIT[..4], &["--output", "once.glb"]].concat());
    assert_eq!(once.code, Some(0), "{}", once.stderr);
    let (proposal, id) = dir.prepared();
    assert!(!dir.names().contains(&"out.glb".into()));
    let saved = dir.run(&["confirm", "--proposal", &proposal, "--id", &id]);
    assert_eq!(saved.code, Some(0), "{}", saved.stderr);
    let ask =
        json!({"action": "prepare", "input": "arm.glb", "motion": "arm.json", "output": "mcp.glb"});
    let (failed, answer) = dir.mcp(".", &ask);
    assert!(!failed, "{answer:#}");
    let ask = json!({"action": "confirm", "proposal": answer["proposal"], "id": answer["id"]});
    assert!(!dir.mcp(".", &ask).0);

    assert_near(hand(&dir.read("out.glb")), [4.0, 1.5, 0.0]);
    assert!(dir.read("out.glb") == dir.read("once.glb"));
    assert!(dir.read("out.glb") == dir.read("mcp.glb"));
    assert!(dir.read("arm.glb") == arm(|_| ()));
    // What a person or an agent needs to decide: how many edits, and how well each hand holds.
    assert!(once.text.contains("1 edit"), "{}", once.text);
    assert!(once.text.contains("hand on the knob"), "{}", once.text);
    assert_eq!(answer["edits"], 1);
    assert_eq!(answer["holds"][0]["object"], "hand on the knob");
    assert!(answer["holds"][0]["off"].as_f64().expect("a distance") < 1.0);
    assert_eq!(answer["holds"][0]["unit"], "mm");
}

#[test]
fn a_hand_that_cannot_get_there_is_reported_like_any_other_refusal() {
    // The arm is 7 long. At second 2 the knob is at (5.732, 11, -1.536), so 12.499 away.
    let dir = Folder::new(&up(10.0));
    let ask =
        json!({"action": "prepare", "input": "arm.glb", "motion": "arm.json", "output": "out.glb"});

    let r = dir.run(&[&["prepare"], &EDIT[..], &["--json"]].concat());
    let (failed, answer) = dir.mcp(".", &ask);

    assert_eq!(r.code, Some(4));
    assert!(r.stderr.contains("Nothing was saved"), "{}", r.stderr);
    assert!(failed);
    for json in [&r.json, &answer] {
        assert_eq!(json["status"], "refused");
        assert_eq!(json["problem"], "unsafe");
        let reason = json["reason"].as_str().expect("a reason");
        assert!(reason.contains("hand on the knob"), "{reason}");
        let failure = &json["failures"][0];
        assert_eq!(failure["object"], "hand on the knob");
        assert_eq!(failure["property"], "reach");
        assert_eq!(failure["unit"], "mm");
        let off = failure["off"].as_f64().expect("a distance");
        assert!((off - 5499.0).abs() < 1.0, "{off}");
        assert!(failure["note"].as_str().expect("a note").contains("'open'"));
    }
    assert_eq!(dir.names(), ["arm.glb", "arm.json"]);
}

#[test]
fn an_edited_file_is_no_start_for_another_edit() {
    let dir = Folder::new(&up(0.5));
    assert_eq!(dir.run(&EDIT).code, Some(0));

    let r = dir.run(&[
        "--input", "out.glb", "--motion", "arm.json", "--output", "two.glb",
    ]);

    assert_eq!(r.code, Some(4));
    let original = FileId::of(&dir.read("arm.glb")).sha256;
    assert!(r.stderr.contains(&original), "{}", r.stderr);
    assert!(!dir.names().contains(&"two.glb".into()));
}

#[test]
fn there_is_one_way_to_say_an_edit() {
    let dir = Folder::new(&up(0.5));
    for (flag, value) in [
        ("--node", "knob"),
        ("--move", "0,0,1"),
        ("--unit", "mm"),
        ("--up", "y"),
        ("--tolerance", "1"),
    ] {
        let r = dir.run(&[&EDIT[..], &[flag, value]].concat());
        assert_eq!(r.code, Some(2), "{flag}");
        assert!(
            r.stderr.contains(flag) && r.stderr.contains("--motion"),
            "{}",
            r.stderr
        );
    }
    for (key, value) in [
        ("node", json!("knob")),
        ("move", json!([0, 0, 1])),
        ("unit", json!("mm")),
    ] {
        let mut ask = json!({"action": "prepare", "input": "arm.glb", "motion": "arm.json", "output": "out.glb"});
        ask[key] = value;
        let (failed, answer) = dir.mcp(".", &ask);
        let reason = answer["reason"].as_str().expect("a reason");
        assert!(
            failed && reason.contains(key) && reason.contains("motion"),
            "{reason}"
        );
    }
    assert_eq!(dir.names(), ["arm.glb", "arm.json"]);
}

#[test]
fn a_project_changed_after_the_review_does_not_change_what_is_saved() {
    let dir = Folder::new(&up(0.5));
    let (proposal, id) = dir.prepared();

    dir.write("arm.json", project(&up(1.0)).as_bytes());
    let r = dir.run(&["confirm", "--proposal", &proposal, "--id", &id]);

    assert_eq!(r.code, Some(0), "{}", r.stderr);
    assert_near(hand(&dir.read("out.glb")), [4.0, 1.5, 0.0]);
}

/// Somebody writes in the proposal and gives it the id that belongs to it.
#[test]
fn a_forged_candidate_is_found_out() {
    type Forge = fn(&Folder, &Path);
    let cases: [(&str, Forge); 3] = [
        // Another colour, and the same motion
        ("materials", |dir, folder| {
            dir.write(
                "red.glb",
                &arm(|gltf| gltf["materials"][0]["name"] = json!("other")),
            );
            let out = dir.run(&[
                "--input",
                "red.glb",
                "--motion",
                "arm.json",
                "--output",
                "red-out.glb",
            ]);
            assert_eq!(out.code, Some(0), "{}", out.stderr);
            std::fs::copy(dir.0.join("red-out.glb"), folder.join("candidate.glb")).expect("copy");
        }),
        // The hand stays where the clip had it
        ("hand on the knob", |dir, folder| {
            std::fs::copy(dir.0.join("arm.glb"), folder.join("candidate.glb")).expect("copy");
        }),
        // Another edit than the one in the record. Every hand holds, but on a higher knob.
        ("nodes", |dir, folder| {
            dir.write("high.json", project(&up(1.0)).as_bytes());
            let out = dir.run(&[
                "--input",
                "arm.glb",
                "--motion",
                "high.json",
                "--output",
                "high.glb",
            ]);
            assert_eq!(out.code, Some(0), "{}", out.stderr);
            std::fs::copy(dir.0.join("high.glb"), folder.join("candidate.glb")).expect("copy");
        }),
    ];
    for (what, forge) in cases {
        let dir = Folder::new(&up(0.5));
        let (proposal, _) = dir.prepared();
        let folder = Path::new(&proposal);
        forge(&dir, folder);
        let record = folder.join("proposal.json");
        let mut json: Value =
            serde_json::from_slice(&std::fs::read(&record).expect("record")).expect("JSON");
        json["candidate"] = json!(FileId::of(
            &std::fs::read(folder.join("candidate.glb")).expect("candidate")
        ));
        std::fs::write(&record, json.to_string()).expect("write");
        let id = FileId::of(&std::fs::read(&record).expect("record")).sha256;

        let r = dir.run(&["confirm", "--proposal", &proposal, "--id", &id]);

        assert_eq!(r.code, Some(3), "{what}: {}", r.stderr);
        assert!(r.stderr.contains(what), "{what}: {}", r.stderr);
        assert!(!dir.names().contains(&"out.glb".into()), "{what}");
    }
}

#[test]
fn the_motion_file_keeps_to_the_same_folders_as_the_input() {
    let dir = Folder::new(&up(0.5));
    std::fs::create_dir(dir.0.join("open")).expect("folder");
    dir.write("open/arm.glb", &dir.read("arm.glb"));
    let mut outside = vec![dir.0.join("arm.json"), dir.0.join("open/../arm.json")];
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(dir.0.join("arm.json"), dir.0.join("open/link.json"))
            .expect("link");
        outside.push(dir.0.join("open/link.json"));
    }
    let ask = |motion: &Path| {
        json!({"action": "prepare", "input": dir.0.join("open/arm.glb"), "motion": motion,
            "output": dir.0.join("open/out.glb")})
    };
    for motion in &outside {
        let (failed, answer) = dir.mcp("open", &ask(motion));
        let reason = answer["reason"].as_str().expect("a reason");
        assert!(
            failed && reason.contains("--root"),
            "{motion:?}: {answer:#}"
        );
        assert_eq!(answer["problem"], "file");
    }

    dir.write("open/arm.json", &dir.read("arm.json"));
    assert!(!dir.mcp("open", &ask(&dir.0.join("open/arm.json"))).0);
}

#[test]
fn a_project_with_a_mistake_says_where_it_is() {
    let dir = Folder::new(&json!([]));
    let mut other = holding();
    other.clips[0].contacts[0].joints[2] = "paw".into();
    for (text, wanted) in [
        ("{".to_owned(), "arm.json"),
        (
            json!({"motion": {"clips": []}, "edit": []}).to_string(),
            "edit",
        ),
        (json!({"motion": other}).to_string(), "paw"),
        (
            project(&json!([{"swing": {"clip": "opens", "node": "door", "times": 0.5}}])),
            "opens",
        ),
    ] {
        dir.write("arm.json", text.as_bytes());
        let r = dir.run(&EDIT);
        assert_eq!(r.code, Some(4), "{}", r.stderr);
        assert!(r.stderr.contains(wanted), "{wanted}: {}", r.stderr);
    }
    assert_eq!(dir.names(), ["arm.glb", "arm.json"]);
}

#[test]
fn the_list_shows_the_clips_and_what_each_kind_of_edit_can_do() {
    let dir = Folder::new(&json!([]));

    let text = dir.run(&["list", "--input", "arm.glb"]).text;
    let (_, found) = dir.mcp(".", &json!({"action": "list", "input": "arm.glb"}));

    assert_eq!(
        found["clips"],
        json!([{"name": "bend", "seconds": 1.0}, {"name": "steps", "seconds": 1.0}, {"name": "open", "seconds": 4.0}])
    );
    assert!(text.contains("clip 'open'  4 s"), "{text}");
    assert!(text.contains("--motion"), "{text}");
    assert!(text.contains("--move is refused"), "{text}");

    // A character that --motion cannot open either says why.
    dir.write(
        "arm.glb",
        &arm(|gltf| gltf["nodes"][0]["scale"] = json!([1, 2, 1])),
    );
    let (_, found) = dir.mcp(".", &json!({"action": "list", "input": "arm.glb"}));
    let why = found["motion_blocked"].as_str().expect("a reason");
    assert!(why.contains("uneven scale"), "{why}");
}
