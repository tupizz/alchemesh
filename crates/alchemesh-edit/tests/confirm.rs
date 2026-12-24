//! Prepare, review, confirm and discard, on the real binary: as separate terminal commands
//! and as one `--mcp` session that speaks JSON-RPC over stdio.
//!
//! What must hold in every test: the input never changes, an output is either absent or the
//! whole approved file, and only a confirmed proposal creates one.
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

const OK: i32 = 0;
const FILE: i32 = 1;
const USAGE: i32 = 2;
const REFUSED: i32 = 4;
const CHANGED: i32 = 5;

/// Frame (quarter turn, uneven scale) > Handle > Cap, and Frame > Other.
fn scene() -> Vec<u8> {
    let points: [f32; 12] = [0.0, 0.0, 0.0, 0.1, 0.0, 0.0, 0.0, 0.1, 0.0, 0.0, 0.0, 0.1];
    let mut bin: Vec<u8> = points.iter().flat_map(|v| v.to_le_bytes()).collect();
    bin.extend([0u8, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
    let half = std::f64::consts::FRAC_1_SQRT_2;
    // Larger than one block of any shell's `ulimit -f`.
    let notes = "scene ".repeat(500);
    let doc = json!({
        "asset": {"version": "2.0", "extras": {"notes": notes}}, "scene": 0, "scenes": [{"nodes": [0]}],
        "buffers": [{"byteLength": bin.len()}],
        "bufferViews": [{"buffer": 0, "byteLength": 48}, {"buffer": 0, "byteOffset": 48, "byteLength": 12}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3", "min": [0, 0, 0], "max": [0.1, 0.1, 0.1]},
            {"bufferView": 1, "componentType": 5121, "count": 12, "type": "SCALAR"}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
        "nodes": [
            {"name": "Frame", "children": [1, 3], "rotation": [0.0, half, 0.0, half], "scale": [2.0, 0.5, 1.0]},
            {"name": "Handle", "children": [2], "mesh": 0, "translation": [0.3, 0.2, 0.1]},
            {"name": "Cap", "mesh": 0, "translation": [0.0, 0.1, 0.0]},
            {"name": "Other", "mesh": 0, "translation": [-0.3, 0.2, 0.1]}],
    });
    let mut text = doc.to_string().into_bytes();
    text.resize(text.len().next_multiple_of(4), b' ');
    let mut out = b"glTF".to_vec();
    let total = 28 + text.len() + bin.len();
    for word in [2, total as u32, text.len() as u32] {
        out.extend(word.to_le_bytes());
    }
    out.extend(b"JSON");
    out.extend(text);
    out.extend((bin.len() as u32).to_le_bytes());
    out.extend(b"BIN\0");
    out.extend(bin);
    out
}

fn position(glb: &[u8], name: &str) -> [f64; 3] {
    let size = u32::from_le_bytes(glb[12..16].try_into().expect("size")) as usize;
    let doc: Value = serde_json::from_slice(&glb[20..20 + size]).expect("JSON");
    let nodes = doc["nodes"].as_array().expect("nodes");
    let node = nodes.iter().find(|n| n["name"] == name).expect(name);
    [0, 1, 2].map(|i| node["translation"][i].as_f64().expect("number"))
}

/// The handle rises `mm` in the world. The frame squeezes up to one half.
fn assert_raised(glb: &[u8], mm: f64) {
    let want = [0.3, 0.2 + mm / 1000.0 / 0.5, 0.1];
    for (got, want) in position(glb, "Handle").iter().zip(want) {
        assert!((got - want).abs() < 1e-7, "{got} instead of {want}");
    }
    assert_eq!(position(glb, "Other"), [-0.3, 0.2, 0.1]);
}

struct Folder(PathBuf);

impl Folder {
    fn new() -> Self {
        use std::sync::atomic::{AtomicU32, Ordering};
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let name = format!("alchemesh-confirm-test-{}-{id}", std::process::id());
        let dir = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&dir).expect("temp dir");
        // Temporary folders are often behind a link, and proposals name the real place.
        let dir = Self(dir.canonicalize().expect("real path"));
        dir.write("in.glb", &scene());
        dir
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }

    fn write(&self, name: &str, bytes: &[u8]) {
        std::fs::write(self.path(name), bytes).expect("write");
    }

    fn read(&self, name: &str) -> Vec<u8> {
        std::fs::read(self.path(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
    }

    fn has(&self, name: &str) -> bool {
        self.path(name).symlink_metadata().is_ok()
    }

    /// Every file below the folder with its content.
    fn listing(&self) -> BTreeMap<PathBuf, Vec<u8>> {
        fn walk(dir: &Path, out: &mut BTreeMap<PathBuf, Vec<u8>>) {
            for entry in std::fs::read_dir(dir).expect("list") {
                let path = entry.expect("entry").path();
                let meta = path.symlink_metadata().expect("metadata");
                if meta.is_dir() {
                    out.insert(path.clone(), b"folder".to_vec());
                    walk(&path, out);
                } else {
                    let content = std::fs::read(&path).unwrap_or_else(|_| b"broken link".to_vec());
                    out.insert(path, content);
                }
            }
        }
        let mut out = BTreeMap::new();
        walk(&self.0, &mut out);
        out
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-edit"));
        cmd.current_dir(&self.0).args(args);
        cmd.env_remove("ALCHEMESH_MCP_ROOT");
        cmd
    }

    fn run(&self, args: &[&str]) -> Outcome {
        let args = [args, &["--json"]].concat();
        Outcome::of(&self.command(&args).output().expect("run alchemesh-edit"))
    }

    fn prepare(&self, input: &str, output: &str, up: f64) -> Outcome {
        let by = format!("0,0,{up}");
        self.run(&[
            "prepare", "--input", input, "--output", output, "--node", "Handle", "--move", &by,
            "--unit", "mm",
        ])
    }

    /// A proposal that has to work: its folder and its id.
    fn proposed(&self, input: &str, output: &str, up: f64) -> (String, String) {
        let r = self.prepare(input, output, up);
        assert_eq!(r.code, Some(OK), "{}", r.stderr);
        let text = |key: &str| r.json[key].as_str().expect(key).to_owned();
        (text("proposal"), text("id"))
    }

    fn confirm(&self, (proposal, id): &(String, String)) -> Outcome {
        self.run(&["confirm", "--proposal", proposal, "--id", id])
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Outcome {
    code: Option<i32>,
    json: Value,
    stderr: String,
}

impl Outcome {
    fn of(out: &std::process::Output) -> Self {
        Self {
            code: out.status.code(),
            json: serde_json::from_slice(&out.stdout).unwrap_or(Value::Null),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        }
    }
}

/// The step has to fail with `code`, say why, and leave every file as it was.
fn assert_refused(dir: &Folder, code: i32, what: &str, act: impl Fn() -> Outcome) -> Outcome {
    let before = dir.listing();
    let r = act();
    assert_eq!(r.code, Some(code), "{what}: {} {:#}", r.stderr, r.json);
    assert!(r.stderr.contains("error: "), "{what}: {}", r.stderr);
    assert!(before == dir.listing(), "{what}: the folder changed");
    r
}

/// A running `alchemesh-edit --mcp`.
struct Session {
    child: Child,
    lines: std::io::Lines<BufReader<std::process::ChildStdout>>,
    next: u64,
}

struct Reply {
    failed: bool,
    json: Value,
}

impl Session {
    fn start(dir: &Folder, args: &[&str]) -> Self {
        let mut child = dir
            .command(&[&["--mcp"], args].concat())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("start");
        let lines = BufReader::new(child.stdout.take().expect("stdout")).lines();
        let mut session = Self {
            child,
            lines,
            next: 0,
        };
        let hello = session.ask(
            "initialize",
            json!({"protocolVersion": "2024-11-05", "capabilities": {}}),
        );
        assert_eq!(hello["result"]["serverInfo"]["name"], "alchemesh-edit-mcp");
        session.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}).to_string());
        session
    }

    fn send(&mut self, line: &str) {
        let stdin = self.child.stdin.as_mut().expect("stdin");
        writeln!(stdin, "{line}").expect("send");
    }

    /// The next line on stdout has to be the JSON-RPC answer and nothing else.
    fn receive(&mut self) -> Value {
        let line = self.lines.next().expect("an answer").expect("UTF-8");
        let answer: Value = serde_json::from_str(&line).expect("one JSON object per line");
        assert_eq!(answer["jsonrpc"], "2.0");
        answer
    }

    fn ask(&mut self, method: &str, params: Value) -> Value {
        self.next += 1;
        let id = self.next;
        self.send(
            &json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string(),
        );
        let answer = self.receive();
        assert_eq!(answer["id"], id);
        answer
    }

    fn call(&mut self, arguments: Value) -> Reply {
        let answer = self.ask(
            "tools/call",
            json!({"name": "edit_glb", "arguments": arguments}),
        );
        let result = &answer["result"];
        let text = result["content"][0]["text"].as_str().expect("text");
        Reply {
            failed: result["isError"].as_bool().expect("isError"),
            json: serde_json::from_str(text).unwrap_or_else(|e| panic!("{e}: {text}")),
        }
    }

    fn prepare(&mut self, input: &str, output: &str, up: f64) -> Reply {
        self.call(
            json!({"action": "prepare", "input": input, "output": output,
            "node": "Handle", "move": [0, 0, up], "unit": "mm"}),
        )
    }

    fn proposed(&mut self, input: &str, output: &str, up: f64) -> Value {
        let r = self.prepare(input, output, up);
        assert!(!r.failed, "{:#}", r.json);
        json!({"proposal": r.json["proposal"], "id": r.json["id"]})
    }

    fn act(&mut self, action: &str, proposal: &Value) -> Reply {
        let mut arguments = json!({"action": action, "proposal": proposal["proposal"]});
        if action == "confirm" {
            arguments["id"] = proposal["id"].clone();
        }
        self.call(arguments)
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[test]
fn nothing_appears_at_the_output_before_the_confirmation() {
    let dir = Folder::new();
    let r = dir.prepare("in.glb", "out.glb", 120.0);
    assert_eq!(
        (r.code, &r.json["status"]),
        (Some(OK), &json!("prepared")),
        "{}",
        r.stderr
    );
    assert!(!dir.has("out.glb"));
    // The proposal names everything it is tied to.
    assert_eq!(
        r.json["output"],
        dir.path("out.glb").to_str().expect("UTF-8")
    );
    assert_eq!(r.json["input"], dir.path("in.glb").to_str().expect("UTF-8"));
    assert_eq!(r.json["verification"]["verdict"], "verified");
    assert_eq!(
        r.json["verification"]["request"]["move"],
        json!([0.0, 0.0, 120.0])
    );

    let proposal = dir.proposed("in.glb", "out.glb", 120.0);
    let before = dir.listing();
    let review = dir.run(&["review", "--proposal", &proposal.0]);
    assert_eq!(review.code, Some(OK), "{}", review.stderr);
    assert_eq!(review.json["id"], proposal.1.as_str());
    assert!(before == dir.listing(), "a review writes nothing");

    let done = dir.confirm(&proposal);
    assert_eq!(
        (done.code, &done.json["status"]),
        (Some(OK), &json!("saved")),
        "{}",
        done.stderr
    );
    assert_raised(&dir.read("out.glb"), 120.0);
    assert!(dir.read("in.glb") == scene());
    assert!(!Path::new(&proposal.0).exists(), "the proposal is spent");
}

#[test]
fn the_terminal_in_one_step_in_three_and_the_mcp_save_the_same_bytes() {
    let dir = Folder::new();
    let one_step = |input: &str, output: &str, by: &str| {
        let r = dir.run(&[
            "--input", input, "--output", output, "--node", "Handle", "--move", by, "--unit", "mm",
        ]);
        assert_eq!(r.code, Some(OK), "{}", r.stderr);
    };
    let mut session = Session::start(&dir, &["--root", "."]);
    // Two edits in a row on each route, the second from the file the first one saved.
    for (route, k) in [
        ("one", 1),
        ("three", 1),
        ("mcp", 1),
        ("one", 2),
        ("three", 2),
        ("mcp", 2),
    ] {
        let up = if k == 1 { 120.0 } else { -33.7 };
        let input = if k == 1 {
            "in.glb".into()
        } else {
            format!("{route}-1.glb")
        };
        let output = format!("{route}-{k}.glb");
        match route {
            "one" => one_step(&input, &output, &format!("0,0,{up}")),
            "three" => assert_eq!(
                dir.confirm(&dir.proposed(&input, &output, up)).code,
                Some(OK)
            ),
            _ => {
                let proposal = session.proposed(&input, &output, up);
                let done = session.act("confirm", &proposal);
                assert!(!done.failed, "{:#}", done.json);
                assert_eq!(done.json["status"], "saved");
            }
        }
    }
    assert_raised(&dir.read("one-1.glb"), 120.0);
    assert_raised(&dir.read("one-2.glb"), 86.3);
    for k in 1..=2 {
        let one = dir.read(&format!("one-{k}.glb"));
        assert!(
            dir.read(&format!("three-{k}.glb")) == one,
            "step {k} from the terminal"
        );
        assert!(
            dir.read(&format!("mcp-{k}.glb")) == one,
            "step {k} from the MCP server"
        );
    }
    assert_eq!(dir.listing().len(), 7, "leftovers");
}

#[test]
fn a_changed_input_ends_the_proposal() {
    type Change = fn(&Folder);
    let changes: [(&str, Change); 4] = [
        ("edited", |dir| {
            let mut bytes = scene();
            let last = bytes.len() - 1;
            bytes[last] = 0;
            dir.write("in.glb", &bytes);
        }),
        ("removed", |dir| {
            std::fs::remove_file(dir.path("in.glb")).expect("remove")
        }),
        ("replaced by another edit", |dir| {
            assert_eq!(
                dir.confirm(&dir.proposed("in.glb", "newer.glb", 5.0)).code,
                Some(OK)
            );
            std::fs::rename(dir.path("newer.glb"), dir.path("in.glb")).expect("replace");
        }),
        ("truncated", |dir| dir.write("in.glb", &scene()[..100])),
    ];
    for (what, change) in changes {
        let dir = Folder::new();
        let proposal = dir.proposed("in.glb", "out.glb", 120.0);
        change(&dir);
        assert_refused(&dir, CHANGED, what, || dir.confirm(&proposal));
        assert_refused(&dir, CHANGED, what, || {
            dir.run(&["review", "--proposal", &proposal.0])
        });
        // With the reviewed version back in place the same proposal works.
        dir.write("in.glb", &scene());
        assert_eq!(dir.confirm(&proposal).code, Some(OK), "{what}");
        assert_raised(&dir.read("out.glb"), 120.0);
    }
}

#[cfg(unix)]
#[test]
fn an_input_link_that_now_leads_elsewhere_ends_the_proposal() {
    use std::os::unix::fs::symlink;
    let dir = Folder::new();
    dir.write("other.glb", &scene()[..200]);
    symlink("in.glb", dir.path("current.glb")).expect("link");
    let proposal = dir.proposed("current.glb", "out.glb", 120.0);
    std::fs::remove_file(dir.path("current.glb")).expect("remove");
    symlink("other.glb", dir.path("current.glb")).expect("link");
    assert_refused(&dir, CHANGED, "link", || dir.confirm(&proposal));
}

#[test]
fn an_old_input_is_refused_when_the_caller_names_the_version() {
    let dir = Folder::new();
    let first = dir.prepare("in.glb", "a.glb", 10.0);
    let seen = first.json["verification"]["files"]["original"]["sha256"].clone();
    let seen = seen.as_str().expect("sha256");
    // The caller looked at `in.glb`, and somebody saved a new version over it.
    let ask = |more: &[&str]| {
        dir.run(
            &[
                &[
                    "--input",
                    "in.glb",
                    "--output",
                    "out.glb",
                    "--node",
                    "Handle",
                    "--move",
                    "0,0,120",
                    "--unit",
                    "mm",
                    "--expect-input",
                    seen,
                ][..],
                more,
            ]
            .concat(),
        )
    };
    let with = |verb: &'static str| {
        dir.run(&[
            verb,
            "--input",
            "in.glb",
            "--output",
            "out.glb",
            "--node",
            "Handle",
            "--move",
            "0,0,120",
            "--unit",
            "mm",
            "--expect-input",
            seen,
        ])
    };
    assert_eq!(
        dir.confirm(&dir.proposed("in.glb", "newer.glb", 5.0)).code,
        Some(OK)
    );
    let newer = dir.read("newer.glb");
    dir.write("in.glb", &newer);
    assert_refused(&dir, CHANGED, "one step", || ask(&[]));
    assert_refused(&dir, CHANGED, "prepare", || with("prepare"));
    let mut session = Session::start(&dir, &["--root", "."]);
    let r = session.call(
        json!({"action": "prepare", "input": "in.glb", "output": "out.glb",
        "node": "Handle", "move": [0, 0, 120], "unit": "mm", "expect_input": seen}),
    );
    assert_eq!(
        (r.failed, &r.json["problem"]),
        (true, &json!("changed")),
        "{:#}",
        r.json
    );
    dir.write("in.glb", &scene());
    assert_eq!(ask(&[]).code, Some(OK));
}

#[test]
fn the_single_step_keeps_the_json_that_scripts_already_read() {
    let dir = Folder::new();
    let ask = |node: &str| {
        dir.run(&[
            "--input", "in.glb", "--output", "out.glb", "--node", node, "--move", "0,0,120",
            "--unit", "mm",
        ])
    };
    for (node, code, saved) in [("Nothing", REFUSED, false), ("Handle", OK, true)] {
        let r = ask(node);
        assert_eq!(r.code, Some(code), "{}", r.stderr);
        let keys: Vec<&String> = r.json.as_object().expect("object").keys().collect();
        assert_eq!(keys, ["output", "reason", "saved", "verification"]);
        assert_eq!(r.json["saved"], saved);
        assert_eq!(r.json["output"], "out.glb");
        assert_eq!(r.json["reason"].is_string(), !saved);
    }
}

/// A change made to a proposal under review.
type Tampering = fn(&Folder, &Path);

/// Ways to change what a proposal holds after somebody reviewed it.
fn tampering() -> Vec<(&'static str, Tampering)> {
    vec![
        ("one byte of the candidate", |_, at| {
            let file = at.join("candidate.glb");
            let mut bytes = std::fs::read(&file).expect("candidate");
            let last = bytes.len() - 1;
            bytes[last] ^= 1;
            std::fs::write(file, bytes).expect("write");
        }),
        ("half a candidate", |_, at| {
            let file = at.join("candidate.glb");
            let bytes = std::fs::read(&file).expect("candidate");
            std::fs::write(file, &bytes[..bytes.len() / 2]).expect("write");
        }),
        ("another correct edit as the candidate", |dir, at| {
            let other = dir.proposed("in.glb", "other.glb", 60.0);
            std::fs::copy(
                Path::new(&other.0).join("candidate.glb"),
                at.join("candidate.glb"),
            )
            .expect("copy");
        }),
        ("no candidate", |_, at| {
            std::fs::remove_file(at.join("candidate.glb")).expect("remove")
        }),
        ("the untouched input as the candidate", |dir, at| {
            std::fs::copy(dir.path("in.glb"), at.join("candidate.glb")).expect("copy");
        }),
        ("another destination in the record", |_, at| {
            let file = at.join("proposal.json");
            let text = std::fs::read_to_string(&file).expect("record");
            assert!(text.contains("out.glb"));
            std::fs::write(file, text.replace("out.glb", "elsewhere.glb")).expect("write");
        }),
        ("a wider tolerance in the record", |_, at| {
            let file = at.join("proposal.json");
            let text = std::fs::read_to_string(&file).expect("record");
            let changed = text.replace("\"tolerance\":0.01", "\"tolerance\":50");
            assert_ne!(text, changed);
            std::fs::write(file, changed).expect("write");
        }),
        ("no record", |_, at| {
            std::fs::remove_file(at.join("proposal.json")).expect("remove")
        }),
        ("half a record", |_, at| {
            let file = at.join("proposal.json");
            let bytes = std::fs::read(&file).expect("record");
            std::fs::write(file, &bytes[..bytes.len() / 2]).expect("write");
        }),
    ]
}

#[test]
fn a_proposal_changed_on_disk_is_never_confirmed() {
    for (what, change) in tampering() {
        let dir = Folder::new();
        let proposal = dir.proposed("in.glb", "out.glb", 120.0);
        change(&dir, Path::new(&proposal.0));
        assert_refused(&dir, CHANGED, what, || dir.confirm(&proposal));
        assert!(!dir.has("out.glb") && !dir.has("elsewhere.glb"), "{what}");

        // The server prepared these bytes itself and has to read them again all the same.
        let dir = Folder::new();
        let mut session = Session::start(&dir, &["--root", "."]);
        let proposal = session.proposed("in.glb", "out.glb", 120.0);
        change(
            &dir,
            Path::new(proposal["proposal"].as_str().expect("path")),
        );
        let before = dir.listing();
        let r = session.act("confirm", &proposal);
        assert_eq!(
            (r.failed, &r.json["problem"]),
            (true, &json!("changed")),
            "{what}: {:#}",
            r.json
        );
        assert!(before == dir.listing(), "{what}: the folder changed");
    }
}

#[test]
fn a_forged_proposal_is_checked_like_any_other() {
    // Hashes and id agree, and the candidate never passed a check: the move is missing.
    let dir = Folder::new();
    let (folder, _) = dir.proposed("in.glb", "out.glb", 120.0);
    let at = Path::new(&folder);
    std::fs::copy(dir.path("in.glb"), at.join("candidate.glb")).expect("copy");
    let record = at.join("proposal.json");
    let mut json: Value =
        serde_json::from_slice(&std::fs::read(&record).expect("record")).expect("JSON");
    json["candidate"] = json["source"].clone();
    std::fs::write(&record, json.to_string()).expect("write");
    let review = dir.run(&["review", "--proposal", &folder]);
    assert_eq!(review.code, Some(3), "{}", review.stderr);
    let id = review.json["id"]
        .as_str()
        .expect("the id of what is on disk")
        .to_owned();
    assert_refused(&dir, 3, "forged", || {
        dir.confirm(&(folder.clone(), id.clone()))
    });
}

#[test]
fn an_id_confirms_only_its_own_proposal() {
    let dir = Folder::new();
    let a = dir.proposed("in.glb", "a.glb", 10.0);
    let b = dir.proposed("in.glb", "b.glb", 20.0);
    assert_refused(&dir, CHANGED, "swapped", || {
        dir.confirm(&(a.0.clone(), b.1.clone()))
    });
    assert_refused(&dir, CHANGED, "short", || {
        dir.confirm(&(a.0.clone(), a.1[..12].into()))
    });
    assert_refused(&dir, USAGE, "no id", || {
        dir.run(&["confirm", "--proposal", &a.0])
    });
}

#[test]
fn an_output_that_appeared_meanwhile_stays_as_it_is() {
    let dir = Folder::new();
    let proposal = dir.proposed("in.glb", "out.glb", 120.0);
    dir.write("out.glb", b"somebody else's work");
    assert_refused(&dir, FILE, "file", || dir.confirm(&proposal));
    std::fs::remove_file(dir.path("out.glb")).expect("remove");
    std::fs::create_dir(dir.path("out.glb")).expect("folder");
    assert_refused(&dir, FILE, "folder", || dir.confirm(&proposal));
    std::fs::remove_dir(dir.path("out.glb")).expect("remove");
    std::fs::hard_link(dir.path("in.glb"), dir.path("out.glb")).expect("hard link");
    assert_refused(&dir, FILE, "alias of the input", || dir.confirm(&proposal));
    std::fs::remove_file(dir.path("out.glb")).expect("remove");
    #[cfg(unix)]
    for target in ["in.glb", "nowhere.glb"] {
        std::os::unix::fs::symlink(target, dir.path("out.glb")).expect("link");
        assert_refused(&dir, FILE, target, || dir.confirm(&proposal));
        std::fs::remove_file(dir.path("out.glb")).expect("remove");
    }
    // Once the name is free again the same proposal still works.
    assert_eq!(dir.confirm(&proposal).code, Some(OK));
    assert_refused(&dir, FILE, "prepare", || {
        dir.prepare("in.glb", "out.glb", 5.0)
    });
}

#[cfg(unix)]
#[test]
fn the_saved_file_is_no_alias_of_the_proposal() {
    let dir = Folder::new();
    let proposal = dir.proposed("in.glb", "out.glb", 120.0);
    let candidate = Path::new(&proposal.0).join("candidate.glb");
    std::fs::hard_link(&candidate, dir.path("kept.glb")).expect("hard link");
    assert_eq!(dir.confirm(&proposal).code, Some(OK));
    dir.write("kept.glb", b"written through the other name");
    assert_raised(&dir.read("out.glb"), 120.0);

    // A link in place of the candidate is refused, even to the very same bytes.
    let proposal = dir.proposed("in.glb", "out-2.glb", 120.0);
    let candidate = Path::new(&proposal.0).join("candidate.glb");
    std::fs::rename(&candidate, dir.path("moved.glb")).expect("move");
    std::os::unix::fs::symlink(dir.path("moved.glb"), &candidate).expect("link");
    assert_refused(&dir, CHANGED, "link", || dir.confirm(&proposal));
}

#[test]
fn a_second_confirmation_changes_nothing_and_says_so() {
    let dir = Folder::new();
    let proposal = dir.proposed("in.glb", "out.glb", 120.0);
    assert_eq!(dir.confirm(&proposal).code, Some(OK));
    assert_refused(&dir, FILE, "again", || dir.confirm(&proposal));

    // The process died after the file got its name and before the proposal was removed.
    let proposal = dir.proposed("in.glb", "late.glb", 120.0);
    std::fs::copy(
        Path::new(&proposal.0).join("candidate.glb"),
        dir.path("late.glb"),
    )
    .expect("copy");
    let r = assert_refused(&dir, FILE, "late", || dir.confirm(&proposal));
    assert!(
        r.stderr.contains("already holds this result"),
        "{}",
        r.stderr
    );
}

#[test]
fn one_confirmation_wins_when_several_want_the_same_output() {
    let dir = Folder::new();
    let proposals: Vec<_> = (1..=6)
        .map(|i| {
            (
                f64::from(i * 10),
                dir.proposed("in.glb", "out.glb", f64::from(i * 10)),
            )
        })
        .collect();
    // Two processes for each proposal.
    let running: Vec<_> = proposals
        .iter()
        .chain(&proposals)
        .map(|(up, (folder, id))| {
            let child = dir
                .command(&["confirm", "--proposal", folder, "--id", id, "--json"])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn();
            (*up, child.expect("start"))
        })
        .collect();
    let mut winners = Vec::new();
    for (up, child) in running {
        let r = Outcome::of(&child.wait_with_output().expect("finish"));
        match r.code {
            Some(OK) => winners.push(up),
            code => assert!(
                matches!(code, Some(FILE | CHANGED)),
                "{code:?} {}",
                r.stderr
            ),
        }
    }
    assert_eq!(winners.len(), 1, "{winners:?}");
    assert_raised(&dir.read("out.glb"), winners[0]);
    // The losers stay as proposals and can be discarded.
    for (up, (folder, _)) in &proposals {
        if *up != winners[0] {
            assert_eq!(dir.run(&["discard", "--proposal", folder]).code, Some(OK));
        }
    }
    assert_eq!(dir.listing().len(), 2, "leftovers");
}

/// A proposal prepared before the rename is unsaved work.
#[test]
fn a_proposal_folder_with_the_sculta_name_can_be_confirmed_or_discarded() {
    for action in ["confirm", "discard"] {
        let dir = Folder::new();
        let (folder, id) = dir.proposed("in.glb", "out.glb", 120.0);
        let old = folder.replace(".alchemesh-proposal-", ".sculta-proposal-");
        assert_ne!(old, folder);
        std::fs::rename(&folder, &old).expect("rename");
        let mut args = vec![action, "--proposal", &old];
        if action == "confirm" {
            args.extend(["--id", &id]);
        }
        let r = dir.run(&args);
        assert_eq!(r.code, Some(OK), "{action}: {}", r.stderr);
        assert_eq!(dir.has("out.glb"), action == "confirm");
    }
}

#[test]
fn discarding_drops_the_proposal_and_nothing_else() {
    let dir = Folder::new();
    let before = dir.listing();
    let proposal = dir.proposed("in.glb", "out.glb", 120.0);
    assert_eq!(
        dir.run(&["discard", "--proposal", &proposal.0]).code,
        Some(OK)
    );
    assert!(before == dir.listing());
    assert_refused(&dir, FILE, "confirm after discard", || {
        dir.confirm(&proposal)
    });
    assert_refused(&dir, FILE, "discard twice", || {
        dir.run(&["discard", "--proposal", &proposal.0])
    });

    // A saved file is out of reach: discarding is not a way back from a confirmation.
    let proposal = dir.proposed("in.glb", "out.glb", 120.0);
    assert_eq!(dir.confirm(&proposal).code, Some(OK));
    assert_refused(&dir, FILE, "after saving", || {
        dir.run(&["discard", "--proposal", &proposal.0])
    });

    // Folders that are not proposals, or that hold something else too.
    std::fs::create_dir(dir.path("models")).expect("folder");
    dir.write("models/candidate.glb", b"mine");
    dir.write("models/proposal.json", b"{}");
    assert_refused(&dir, FILE, "a user's folder", || {
        dir.run(&["discard", "--proposal", "models"])
    });
    let proposal = dir.proposed("in.glb", "third.glb", 120.0);
    std::fs::write(Path::new(&proposal.0).join("notes.txt"), b"mine").expect("write");
    assert_refused(&dir, FILE, "extra file", || {
        dir.run(&["discard", "--proposal", &proposal.0])
    });
}

#[cfg(unix)]
#[test]
fn a_run_that_dies_leaves_no_output_and_the_next_one_recovers() {
    let dir = Folder::new();
    // The shell caps files at one block. With the signal ignored the write fails, and
    // without that the process is killed half way through the file.
    let limited = |prepare: &str, args: &[&str]| {
        let script = format!("{prepare} ulimit -f 1; exec \"$@\"");
        let mut cmd = Command::new("sh");
        cmd.current_dir(&dir.0)
            .args(["-c", &script, "sh", env!("CARGO_BIN_EXE_alchemesh-edit")])
            .args(args);
        Outcome::of(&cmd.output().expect("run"))
    };
    let ask = [
        "prepare", "--input", "in.glb", "--output", "out.glb", "--node", "Handle", "--move",
        "0,0,120", "--unit", "mm",
    ];
    assert_refused(&dir, FILE, "no space to prepare", || {
        limited("trap '' XFSZ;", &ask)
    });
    let killed = limited("", &ask);
    assert_eq!(killed.code, None, "{}", killed.stderr);
    assert!(!dir.has("out.glb"));
    // What the dead process left can be recognised, cannot be confirmed, and can be dropped.
    let unfinished: Vec<PathBuf> = dir.listing().into_keys().filter(|p| p.is_dir()).collect();
    let [unfinished] = &unfinished[..] else {
        panic!("{unfinished:?}");
    };
    let unfinished = unfinished.to_str().expect("UTF-8");
    assert_refused(&dir, CHANGED, "unfinished", || {
        dir.confirm(&(unfinished.into(), "0".repeat(64)))
    });
    assert_eq!(
        dir.run(&["discard", "--proposal", unfinished]).code,
        Some(OK)
    );

    let (folder, id) = dir.proposed("in.glb", "out.glb", 120.0);
    let confirm = ["confirm", "--proposal", &folder, "--id", &id];
    assert_refused(&dir, FILE, "no space to confirm", || {
        limited("trap '' XFSZ;", &confirm)
    });
    assert_eq!(limited("", &confirm).code, None);
    assert!(
        !dir.has("out.glb"),
        "a killed run left a file at the output"
    );
    // Another process takes over with what is on disk.
    let done = dir.confirm(&(folder, id));
    assert_eq!(done.code, Some(OK), "{}", done.stderr);
    assert_raised(&dir.read("out.glb"), 120.0);
    assert!(dir.read("in.glb") == scene());
}

#[test]
fn a_new_session_finishes_or_drops_what_the_last_one_left_open() {
    let dir = Folder::new();
    let mut first = Session::start(&dir, &["--root", "."]);
    let kept = first.proposed("in.glb", "kept.glb", 120.0);
    let dropped = first.proposed("in.glb", "dropped.glb", 60.0);
    drop(first);
    let mut second = Session::start(&dir, &["--root", "."]);
    let review = second.act("review", &kept);
    assert_eq!(
        (review.failed, &review.json["id"]),
        (false, &kept["id"]),
        "{:#}",
        review.json
    );
    assert!(!second.act("confirm", &kept).failed);
    assert!(!second.act("discard", &dropped).failed);
    assert_raised(&dir.read("kept.glb"), 120.0);
    assert_eq!(dir.listing().len(), 2, "leftovers");
    // A proposal from the server also works from the terminal.
    let open = second.proposed("in.glb", "third.glb", 5.0);
    let text = |key: &str| open[key].as_str().expect(key).to_owned();
    assert_eq!(dir.confirm(&(text("proposal"), text("id"))).code, Some(OK));
}

#[test]
fn a_bad_request_after_a_good_one_costs_nothing() {
    let dir = Folder::new();
    let mut session = Session::start(&dir, &["--root", "."]);
    let first = session.proposed("in.glb", "first.glb", 120.0);
    assert!(!session.act("confirm", &first).failed);
    let open = session.proposed("first.glb", "second.glb", 10.0);
    let before = dir.listing();
    let good = json!({"action": "prepare", "input": "first.glb", "output": "bad.glb",
        "node": "Handle", "move": [0, 0, 10], "unit": "mm"});
    let with = |key: &str, value: Value| {
        let mut arguments = good.clone();
        if value.is_null() {
            arguments.as_object_mut().expect("object").remove(key);
        } else {
            arguments[key] = value;
        }
        arguments
    };
    let cases = [
        ("no such node", "unsafe", with("node", json!("Nobody"))),
        ("too small", "unsafe", with("move", json!([0, 0, 0.001]))),
        ("no such file", "file", with("input", json!("absent.glb"))),
        ("existing output", "file", with("output", json!("in.glb"))),
        ("two numbers", "arguments", with("move", json!([0, 0]))),
        (
            "text for numbers",
            "arguments",
            with("move", json!("0,0,10")),
        ),
        ("unknown unit", "arguments", with("unit", json!("furlong"))),
        ("no unit", "arguments", with("unit", Value::Null)),
        ("no node", "arguments", with("node", Value::Null)),
        ("empty node", "arguments", with("node", json!(""))),
        ("tolerance zero", "arguments", with("tolerance", json!(0))),
        (
            "unknown argument",
            "arguments",
            with("overwrite", json!(true)),
        ),
        (
            "argument of another action",
            "arguments",
            with("proposal", open["proposal"].clone()),
        ),
        ("unknown action", "arguments", with("action", json!("save"))),
        ("no action", "arguments", with("action", Value::Null)),
        (
            "confirm without id",
            "arguments",
            json!({"action": "confirm", "proposal": open["proposal"]}),
        ),
        (
            "confirm with a wrong id",
            "changed",
            json!({"action": "confirm", "proposal": open["proposal"], "id": "0".repeat(64)}),
        ),
        ("no arguments", "arguments", json!({})),
    ];
    for (what, problem, arguments) in cases {
        let r = session.call(arguments);
        assert_eq!(
            (r.failed, &r.json["problem"]),
            (true, &json!(problem)),
            "{what}: {:#}",
            r.json
        );
        assert!(
            r.json["reason"].as_str().is_some_and(|r| !r.is_empty()),
            "{what}"
        );
        assert!(before == dir.listing(), "{what}: the folder changed");
    }
    // The open proposal and the session both survived.
    assert!(!session.act("confirm", &open).failed);
    assert_raised(&dir.read("second.glb"), 130.0);
}

#[test]
fn the_server_answers_the_protocol_and_only_that() {
    let dir = Folder::new();
    let mut session = Session::start(&dir, &[]);
    assert_eq!(session.ask("ping", json!({}))["result"], json!({}));
    assert_eq!(
        session.ask("resources/list", json!({}))["error"]["code"],
        -32601
    );
    session.send("{broken");
    assert_eq!(session.receive()["error"]["code"], -32700);
    session.send("[1]");
    assert_eq!(session.receive()["error"]["code"], -32600);
    assert_eq!(
        session.ask("tools/call", json!({"name": "eval", "arguments": {}}))["error"]["code"],
        -32602
    );
    assert_eq!(
        session.ask("tools/call", json!({}))["error"]["code"],
        -32602
    );
    let list = session.ask("tools/list", json!({}));
    let tools = list["result"]["tools"].as_array().expect("tools");
    assert_eq!(tools.len(), 1);
    // Small enough to add next to the main server. That one has its own limit of 4,200 B.
    let size = list["result"]["tools"].to_string().len();
    assert!(size <= 1_400, "{size} B");
    let fields = tools[0]["inputSchema"]["properties"]
        .as_object()
        .expect("properties");
    assert_eq!(tools[0]["inputSchema"]["additionalProperties"], false);
    for field in [
        "action",
        "input",
        "output",
        "node",
        "move",
        "unit",
        "up",
        "tolerance",
        "expect_input",
        "proposal",
        "id",
    ] {
        assert!(fields.contains_key(field), "{field}");
    }
}

#[test]
fn a_line_that_is_not_a_request_does_not_end_the_session() {
    let dir = Folder::new();
    let mut session = Session::start(&dir, &[]);
    let open = session.proposed("in.glb", "out.glb", 120.0);
    let stdin = session.child.stdin.as_mut().expect("stdin");
    stdin.write_all(b"\"\xff\"\n").expect("send");
    assert_eq!(session.receive()["error"]["code"], -32700);
    // No request is this long, and the server must not keep it in memory.
    session.send(&"x".repeat(3 << 20));
    assert_eq!(session.receive()["error"]["code"], -32600);
    assert!(!session.act("confirm", &open).failed);
    assert_raised(&dir.read("out.glb"), 120.0);
}

#[test]
fn the_server_stays_inside_its_roots() {
    let dir = Folder::new();
    std::fs::create_dir(dir.path("open")).expect("folder");
    std::fs::create_dir(dir.path("closed")).expect("folder");
    dir.write("open/in.glb", &scene());
    dir.write("closed/in.glb", &scene());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(dir.path("closed"), dir.path("open/door")).expect("link");
        std::os::unix::fs::symlink(dir.path("closed/in.glb"), dir.path("open/link.glb"))
            .expect("link");
    }
    let outside = dir.proposed("closed/in.glb", "closed/late.glb", 120.0);
    let mut session = Session::start(&dir, &["--root", "open"]);
    let before = dir.listing();
    let mut cases = vec![
        ("closed/in.glb", "open/out.glb"),
        ("open/in.glb", "closed/out.glb"),
        ("open/in.glb", "open/../closed/out.glb"),
    ];
    if cfg!(unix) {
        cases.extend([
            ("open/link.glb", "open/out.glb"),
            ("open/in.glb", "open/door/out.glb"),
        ]);
    }
    for (input, output) in cases {
        let (input, output) = (dir.path(input), dir.path(output));
        let r = session.prepare(
            input.to_str().expect("UTF-8"),
            output.to_str().expect("UTF-8"),
            120.0,
        );
        let reason = r.json["reason"].as_str().unwrap_or_default();
        assert!(
            r.failed && reason.contains("--root"),
            "{input:?} {output:?}: {:#}",
            r.json
        );
    }
    let outside = json!({"proposal": outside.0, "id": outside.1});
    for action in ["review", "confirm", "discard"] {
        let r = session.act(action, &outside);
        assert!(r.failed, "{action}: {:#}", r.json);
    }
    assert!(before == dir.listing());

    // A proposal inside the root whose record points outside, with the id that belongs to it.
    let inside = |name: &str| dir.path(name).to_str().expect("UTF-8").to_owned();
    for (key, target) in [("output", "closed/out.glb"), ("input", "closed/in.glb")] {
        let proposal = session.proposed(
            &inside("open/in.glb"),
            &inside(&format!("open/{key}.glb")),
            120.0,
        );
        let folder = proposal["proposal"].as_str().expect("path").to_owned();
        let record = Path::new(&folder).join("proposal.json");
        let mut json: Value =
            serde_json::from_slice(&std::fs::read(&record).expect("record")).expect("JSON");
        json[key] = json!(inside(target));
        std::fs::write(&record, json.to_string()).expect("write");
        let id = dir.run(&["review", "--proposal", &folder]).json["id"].clone();
        assert!(id.is_string());
        let before = dir.listing();
        for action in ["review", "confirm"] {
            let r = session.act(action, &json!({"proposal": folder, "id": id}));
            let reason = r.json["reason"].as_str().unwrap_or_default();
            assert!(
                r.failed && reason.contains("--root"),
                "{key} {action}: {:#}",
                r.json
            );
        }
        assert!(before == dir.listing(), "{key}");
    }
    // Relative names count from the first root, as in `alchemesh-mcp`.
    let relative = session.proposed("in.glb", "relative.glb", 120.0);
    assert!(!session.act("confirm", &relative).failed);
    assert!(dir.has("open/relative.glb"));
}

#[test]
fn a_root_that_cannot_be_honoured_stops_the_server() {
    let dir = Folder::new();
    for args in [
        &["--mcp", "--root"][..],
        &["--mcp", "--root", "absent"],
        &["--mcp", "--roots", "."],
    ] {
        let out = dir
            .command(args)
            .stdin(Stdio::null())
            .output()
            .expect("run");
        assert_eq!(out.status.code(), Some(USAGE), "{args:?}");
        assert!(out.stdout.is_empty());
    }
}

#[test]
fn a_refused_edit_leaves_no_proposal() {
    let dir = Folder::new();
    assert_refused(&dir, REFUSED, "too small", || {
        dir.prepare("in.glb", "out.glb", 0.001)
    });
    assert_refused(&dir, FILE, "no folder", || {
        dir.prepare("in.glb", "absent/out.glb", 120.0)
    });
    assert_refused(&dir, FILE, "no input", || {
        dir.prepare("absent.glb", "out.glb", 120.0)
    });
}
