//! The first edit of somebody who was handed a file: find the object, see what a proposal
//! really moves, and learn early that a file is not covered. All on the real binary.
//!
//! The expected numbers are worked out by hand from `shelf`.
use serde_json::{json, Value};
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Output, Stdio};

/// Shelf (quarter turn around Y) > BottleA > Cap, and Shelf > BottleB > Cap.
///
/// Every mesh fills a cube of 0.1 m from its pivot. The turn takes local `(x, y, z)` to
/// `(z, y, -x)`, so in glTF axes BottleA is at `(0.2, 0.05, -0.1)` with its cap 0.1 m above,
/// and BottleB at `(-0.3, 0.05, -0.1)`. With Z up those are `(200, 100, 50)` and
/// `(-300, 100, 50)` mm, and a bottle with its cap is 100 x 100 x 200 mm.
fn shelf() -> Value {
    let half = std::f64::consts::FRAC_1_SQRT_2;
    json!({
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
        "buffers": [{"byteLength": 60}],
        "bufferViews": [{"buffer": 0, "byteLength": 48}, {"buffer": 0, "byteOffset": 48, "byteLength": 12}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3", "min": [0, 0, 0], "max": [0.1, 0.1, 0.1]},
            {"bufferView": 1, "componentType": 5121, "count": 12, "type": "SCALAR"}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
        "nodes": [
            {"name": "Shelf", "children": [1, 3], "rotation": [0.0, half, 0.0, half]},
            {"name": "BottleA", "children": [2], "mesh": 0, "translation": [0.1, 0.05, 0.2]},
            {"name": "Cap", "mesh": 0, "translation": [0.0, 0.1, 0.0]},
            {"name": "BottleB", "children": [4], "mesh": 0, "translation": [0.1, 0.05, -0.3]},
            {"name": "Cap", "mesh": 0, "translation": [0.0, 0.1, 0.0]}],
    })
}

fn glb(doc: &Value) -> Vec<u8> {
    let points: [f32; 12] = [0.0, 0.0, 0.0, 0.1, 0.0, 0.0, 0.0, 0.1, 0.0, 0.0, 0.0, 0.1];
    let mut bin: Vec<u8> = points.iter().flat_map(|v| v.to_le_bytes()).collect();
    bin.extend([0u8, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
    let mut text = doc.to_string().into_bytes();
    text.resize(text.len().next_multiple_of(4), b' ');
    let mut out = b"glTF".to_vec();
    for word in [2, 28 + text.len() + bin.len(), text.len()] {
        out.extend((word as u32).to_le_bytes());
    }
    out.extend(b"JSON");
    out.extend(text);
    out.extend((bin.len() as u32).to_le_bytes());
    out.extend(b"BIN\0");
    out.extend(bin);
    out
}

struct Folder(PathBuf);

impl Folder {
    fn with(doc: &Value) -> Self {
        use std::sync::atomic::{AtomicU32, Ordering};
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let name = format!("alchemesh first use {}-{id}", std::process::id());
        let dir = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&dir).expect("temp dir");
        let dir = Self(dir.canonicalize().expect("real path"));
        std::fs::write(dir.0.join("in.glb"), glb(doc)).expect("write");
        dir
    }

    fn names(&self) -> Vec<String> {
        let entries = std::fs::read_dir(&self.0).expect("list");
        entries
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect()
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-edit"));
        cmd.current_dir(&self.0).args(args);
        cmd.env_remove("ALCHEMESH_MCP_ROOT");
        cmd
    }

    fn run(&self, args: &[&str]) -> Output {
        self.command(args).output().expect("run alchemesh-edit")
    }

    /// The text of a command that has to work.
    fn text(&self, args: &[&str]) -> String {
        let out = self.run(args);
        assert!(out.status.success(), "{args:?}: {}", stderr(&out));
        String::from_utf8(out.stdout).expect("UTF-8")
    }

    fn list(&self, more: &[&str]) -> Value {
        let text = self.text(&[&["list", "--input", "in.glb", "--json"], more].concat());
        serde_json::from_str(&text).expect("JSON")
    }

    fn prepare(&self, node: &str, by: &str, unit: &str) -> String {
        self.text(&[
            "prepare", "--input", "in.glb", "--output", "out.glb", "--node", node, "--move", by,
            "--unit", unit,
        ])
    }

    /// One tool call in a session of its own, limited to this folder.
    fn mcp(&self, arguments: &Value) -> (bool, Value) {
        let mut server = self
            .command(&["--mcp", "--root", "."])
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

fn stderr(out: &Output) -> String {
    String::from_utf8_lossy(&out.stderr).into_owned()
}

fn object<'a>(list: &'a Value, path: &str) -> &'a Value {
    let objects = list["objects"].as_array().expect("objects");
    let found = objects.iter().find(|o| o["path"] == path);
    found.unwrap_or_else(|| panic!("no {path} in {list:#}"))
}

fn assert_near(found: &Value, want: [f64; 3]) {
    for (i, want) in want.into_iter().enumerate() {
        let got = found[i].as_f64().unwrap_or(f64::NAN);
        assert!((got - want).abs() < 1e-3, "{found} instead of {want}");
    }
}

#[test]
fn list_names_every_object_in_the_axes_and_unit_of_a_move() {
    let dir = Folder::with(&shelf());
    let list = dir.list(&[]);
    assert_eq!(list["objects"].as_array().expect("objects").len(), 5);
    assert_eq!((&list["unit"], &list["up"]), (&json!("mm"), &json!("z")));
    let bottle = object(&list, "Shelf/BottleA");
    assert_near(&bottle["pivot"], [200.0, 100.0, 50.0]);
    // The cap hangs from the bottle, so it moves with it and counts.
    assert_near(&bottle["size"], [100.0, 100.0, 200.0]);
    let cap = object(&list, "Shelf/BottleB/Cap");
    assert_near(&cap["pivot"], [-300.0, 100.0, 150.0]);
    assert_near(&cap["size"], [100.0, 100.0, 100.0]);
    // The shelf has no mesh of its own.
    assert_near(&object(&list, "Shelf")["size"], [600.0, 100.0, 200.0]);

    let list = dir.list(&["--unit", "cm", "--up", "y"]);
    let bottle = object(&list, "Shelf/BottleA");
    assert_near(&bottle["pivot"], [20.0, 5.0, -10.0]);
    assert_near(&bottle["size"], [10.0, 20.0, 10.0]);
    assert_eq!(dir.names(), ["in.glb"], "a list writes nothing");
}

#[test]
fn a_listed_path_works_as_the_node_of_an_edit() {
    let dir = Folder::with(&shelf());
    let text = dir.text(&["list", "--input", "in.glb"]);
    assert!(text.contains("mm, Z up"), "{text}");
    for path in ["Shelf/BottleA/Cap", "Shelf/BottleB/Cap"] {
        assert!(text.lines().any(|l| l.starts_with(path)), "{path}: {text}");
        let prepared = dir.prepare(path, "0,0,5", "mm");
        assert!(prepared.starts_with("PREPARED"), "{prepared}");
    }
}

#[test]
fn list_can_look_for_a_part_of_a_name() {
    let dir = Folder::with(&shelf());
    let list = dir.list(&["--find", "bottleb"]);
    let paths: Vec<&Value> = list["objects"]
        .as_array()
        .expect("objects")
        .iter()
        .map(|o| &o["path"])
        .collect();
    assert_eq!(paths, ["Shelf/BottleB", "Shelf/BottleB/Cap"]);
}

#[test]
fn the_review_tells_the_right_move_from_a_wrong_unit_and_a_wrong_object() {
    let dir = Folder::with(&shelf());
    let right = dir.prepare("BottleA", "45,0,0", "mm");
    for line in [
        "moves Shelf/BottleA from (200, 100, 50) to (245, 100, 50) mm",
        "with it: Cap",
        "stays: 3 other objects",
    ] {
        assert!(right.lines().any(|l| l == line), "{line}: {right}");
    }

    let unit = dir.prepare("BottleA", "45,0,0", "m");
    // The file keeps f32 numbers, and the nearest one to 45.2 is 45.200001.
    let line = "moves Shelf/BottleA from (0.2, 0.1, 0.05) to (45.200001, 0.1, 0.05) m";
    assert!(unit.lines().any(|l| l == line), "{unit}");

    let part = dir.prepare("BottleA/Cap", "45,0,0", "mm");
    for line in [
        "moves Shelf/BottleA/Cap from (200, 100, 150) to (245, 100, 150) mm",
        "with it: nothing",
        "stays: 4 other objects",
    ] {
        assert!(part.lines().any(|l| l == line), "{line}: {part}");
    }
}

#[test]
fn the_review_says_which_file_to_open() {
    let dir = Folder::with(&shelf());
    let text = dir.prepare("BottleA", "45,0,0", "mm");
    let path = text.lines().find_map(|l| l.strip_prefix("candidate "));
    let bytes = std::fs::read(path.expect("a candidate line")).expect("the candidate");
    assert_eq!(bytes.get(..4), Some(&b"glTF"[..]));
}

/// The summary has to come from the file. Repeating the request would hide a deviation.
#[test]
fn the_summary_is_measured_and_only_given_with_an_approval() {
    use alchemesh_verify::{verify, Request, Unit, Up};
    let request = |tolerance| Request {
        node: "BottleA".into(),
        translation: [45.0, 0.0, 0.0],
        unit: Unit::Mm,
        up: Up::Z,
        tolerance,
    };
    // Local z is world X here. This file moves the bottle 42 mm instead of 45.
    let mut doc = shelf();
    doc["nodes"][1]["translation"] = json!([0.1, 0.05, 0.242]);
    let (before, after) = (glb(&shelf()), glb(&doc));

    let loose = verify(&request(5.0), &before, &after, None).to_string();
    let line = "moves Shelf/BottleA from (200, 100, 50) to (242, 100, 50) mm";
    assert!(loose.lines().any(|l| l == line), "{loose}");

    let strict = verify(&request(0.01), &before, &after, None).to_string();
    assert!(strict.starts_with("REJECTED"), "{strict}");
    for start in ["moves ", "with it: ", "stays: "] {
        assert!(!strict.lines().any(|l| l.starts_with(start)), "{strict}");
    }
}

#[test]
fn list_says_up_front_what_blocks_every_edit() {
    let dir = Folder::with(&shelf());
    assert_eq!(dir.list(&[])["blocked"], json!([]));

    let mut doc = shelf();
    doc["extensionsUsed"] = json!(["KHR_lights_punctual"]);
    doc["extensions"] = json!({"KHR_lights_punctual": {"lights": [{"type": "point"}]}});
    doc["scenes"][0]["nodes"] = json!([0, 5]);
    let nodes = doc["nodes"].as_array_mut().expect("nodes");
    nodes.push(json!({"name": "Lamp", "children": [6],
        "extensions": {"KHR_lights_punctual": {"light": 0}}}));
    nodes.push(json!({"mesh": 0}));
    let dir = Folder::with(&doc);
    let list = dir.list(&[]);
    assert_eq!(list["objects"].as_array().expect("objects").len(), 7);
    let blocked = list["blocked"].to_string();
    for reason in ["Lamp", "KHR_lights_punctual", "no name"] {
        assert!(blocked.contains(reason), "{reason}: {blocked}");
    }
    let text = dir.text(&["list", "--input", "in.glb"]);
    assert!(text.contains("any edit of this file is refused"), "{text}");
    // What it says has to be true.
    let out = dir.run(&[
        "prepare", "--input", "in.glb", "--output", "out.glb", "--node", "BottleA", "--move",
        "45,0,0", "--unit", "mm",
    ]);
    assert_eq!(out.status.code(), Some(4), "{}", stderr(&out));
}

#[test]
fn a_name_in_the_file_cannot_write_lines_of_its_own() {
    let mut doc = shelf();
    doc["nodes"][2]["name"] = json!("Cap\nstays: 99 other objects\u{1b}[2J");
    let dir = Folder::with(&doc);
    let shown = [
        dir.prepare("BottleA", "45,0,0", "mm"),
        dir.text(&["list", "--input", "in.glb"]),
    ];
    for text in shown {
        assert!(!text.contains('\u{1b}'), "{text:?}");
        assert!(!text.lines().any(|l| l.starts_with("stays: 99")), "{text}");
    }
}

#[test]
fn an_unknown_name_points_to_the_list() {
    let dir = Folder::with(&shelf());
    let out = dir.run(&[
        "prepare", "--input", "in.glb", "--output", "out.glb", "--node", "Bottle A", "--move",
        "45,0,0", "--unit", "mm",
    ]);
    assert_eq!(out.status.code(), Some(4));
    let said = stderr(&out);
    assert!(
        said.contains("'Bottle A'") && said.contains("list"),
        "{said}"
    );
}

#[test]
fn each_step_explains_itself() {
    let dir = Folder::with(&shelf());
    for step in ["list", "prepare", "review", "confirm", "discard"] {
        let text = dir.text(&[step, "--help"]);
        assert!(text.contains("USAGE"), "{step}: {text}");
    }
}

#[test]
fn a_client_of_the_server_can_find_the_object_and_see_what_moves() {
    let dir = Folder::with(&shelf());
    let (failed, list) = dir.mcp(&json!({"action": "list", "input": "in.glb"}));
    assert!(!failed, "{list:#}");
    assert_near(
        &object(&list, "Shelf/BottleA")["pivot"],
        [200.0, 100.0, 50.0],
    );
    assert_eq!(dir.names(), ["in.glb"]);

    let (failed, r) = dir.mcp(&json!({"action": "prepare", "input": "in.glb",
        "output": "out.glb", "node": "BottleA", "move": [45, 0, 0], "unit": "mm"}));
    assert!(!failed, "{r:#}");
    let moved = &r["moved"];
    assert_eq!(moved["object"], "Shelf/BottleA");
    assert_near(&moved["from"], [200.0, 100.0, 50.0]);
    assert_near(&moved["to"], [245.0, 100.0, 50.0]);
    assert_eq!(moved["with"], json!(["Cap"]));
    assert_eq!(moved["stayed"], 3);
}

#[test]
fn the_server_lists_only_inside_its_roots_and_keeps_big_answers_short() {
    let dir = Folder::with(&shelf());
    let outside = std::env::temp_dir().join(format!("alchemesh outside {}.glb", std::process::id()));
    std::fs::write(&outside, glb(&shelf())).expect("write");
    let (failed, r) = dir.mcp(&json!({"action": "list", "input": outside}));
    std::fs::remove_file(&outside).expect("remove");
    assert!(failed, "{r:#}");
    assert!(r["reason"].as_str().is_some_and(|w| w.contains("root")));

    let mut doc = shelf();
    for i in 5..2005 {
        doc["nodes"][1]["children"]
            .as_array_mut()
            .expect("children")
            .push(json!(i));
        let nodes = doc["nodes"].as_array_mut().expect("nodes");
        nodes.push(json!({"name": format!("Stone{i}"), "mesh": 0}));
    }
    let dir = Folder::with(&doc);
    let (_, r) = dir.mcp(&json!({"action": "list", "input": "in.glb"}));
    let shown = r["objects"].as_array().expect("objects").len();
    assert!(shown > 0 && r.to_string().len() < 20_000, "{shown}");
    assert_eq!(r["more"].as_u64(), Some(2005 - shown as u64));
    let (_, r) = dir.mcp(&json!({"action": "list", "input": "in.glb", "find": "stone1999"}));
    assert_eq!(r["objects"].as_array().expect("objects").len(), 1);
    let (_, r) = dir.mcp(&json!({"action": "prepare", "input": "in.glb",
        "output": "out.glb", "node": "BottleA", "move": [45, 0, 0], "unit": "mm"}));
    assert!(r.to_string().len() < 3_000, "{}", r.to_string().len());
    assert_eq!(r["moved"]["with_count"], 2001);
}
