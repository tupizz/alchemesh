//! Behaviour of the `alchemesh-edit` binary on real files.
//!
//! Expected placements come from the scene description: by hand where the numbers are
//! simple, otherwise by composing the transforms forward. The code under test needs the
//! inverse, so the two paths share no arithmetic.
//! Requests use millimetres with Z up unless a test says otherwise. Files use metres, Y up.
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::process::{Command, Stdio};

const SAVED: i32 = 0;
const IO_ERROR: i32 = 1;
const USAGE: i32 = 2;
const REFUSED: i32 = 4;

/// Quarter turn around glTF Y: local +Z points to world +X, local +X to world -Z.
const QUARTER_TURN: [f64; 4] = [
    0.0,
    std::f64::consts::FRAC_1_SQRT_2,
    0.0,
    std::f64::consts::FRAC_1_SQRT_2,
];

type V3 = [f64; 3];

/// One tetrahedron per mesh, away from the pivot.
fn meshes(count: usize) -> (Value, Vec<u8>) {
    let mut bin = Vec::new();
    let (mut list, mut accessors, mut views) = (vec![], vec![], vec![]);
    for m in 0..count {
        let at = 0.02 * (m + 1) as f32;
        let points = [
            [at, 0.0, 0.0],
            [at + 0.1, 0.0, 0.0],
            [at, 0.1, 0.0],
            [at, 0.0, 0.1],
        ];
        views.push(json!({"buffer": 0, "byteOffset": bin.len(), "byteLength": 48}));
        bin.extend(points.iter().flatten().flat_map(|v: &f32| v.to_le_bytes()));
        views.push(json!({"buffer": 0, "byteOffset": bin.len(), "byteLength": 12}));
        bin.extend([0u8, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
        accessors.push(
            json!({"bufferView": 2 * m, "componentType": 5126, "count": 4, "type": "VEC3",
            "min": [at, 0.0, 0.0], "max": [at + 0.1, 0.1, 0.1]}),
        );
        accessors.push(
            json!({"bufferView": 2 * m + 1, "componentType": 5121, "count": 12, "type": "SCALAR"}),
        );
        list.push(json!({"primitives": [{"attributes": {"POSITION": 2 * m}, "indices": 2 * m + 1, "material": 0}]}));
    }
    (
        json!({"meshes": list, "accessors": accessors, "bufferViews": views}),
        bin,
    )
}

/// Stand > Arm (quarter turn) > LeftKnob (uneven scale) > Cap. Arm > RightKnob. Stand > Loose.
/// Every mesh uses the material Brass. RightKnob and Loose share one mesh.
fn scene() -> Value {
    let (mut doc, bin) = meshes(3);
    let more = json!({
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
        "buffers": [{"byteLength": bin.len()}],
        "materials": [{"name": "Brass", "pbrMetallicRoughness": {"metallicFactor": 0.65}}],
        "nodes": [
            {"name": "Stand", "children": [1, 5], "translation": [0.1, 0.0, -0.3]},
            {"name": "Arm", "children": [2, 4], "translation": [0.0, 0.7, 0.0], "rotation": QUARTER_TURN},
            {"name": "LeftKnob", "children": [3], "mesh": 0, "translation": [-0.2, 0.1, 0.0], "scale": [0.05, 0.3, 0.07]},
            {"name": "Cap", "mesh": 1, "translation": [0.0, 0.5, 0.0]},
            {"name": "RightKnob", "mesh": 2, "translation": [0.2, 0.1, 0.0]},
            {"name": "Loose", "mesh": 2},
        ],
    });
    for (key, value) in more.as_object().expect("object") {
        doc[key] = value.clone();
    }
    doc
}

fn pack_text(text: &str, after: &[u8]) -> Vec<u8> {
    let mut text = text.as_bytes().to_vec();
    text.resize(text.len().next_multiple_of(4), b' ');
    let mut out = b"glTF".to_vec();
    for word in [2, (20 + text.len() + after.len()) as u32, text.len() as u32] {
        out.extend(word.to_le_bytes());
    }
    out.extend(b"JSON");
    out.extend(text);
    out.extend(after);
    out
}

fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = (data.len() as u32).to_le_bytes().to_vec();
    out.extend(kind);
    out.extend(data);
    out
}

fn pack(doc: &Value) -> Vec<u8> {
    pack_text(&doc.to_string(), &chunk(b"BIN\0", &meshes(3).1))
}

/// The JSON text and everything after its chunk.
fn unpack(glb: &[u8]) -> (String, Vec<u8>) {
    let size = u32::from_le_bytes(glb[12..16].try_into().expect("size")) as usize;
    let total = u32::from_le_bytes(glb[8..12].try_into().expect("size")) as usize;
    assert_eq!(total, glb.len(), "header length");
    assert_eq!(size % 4, 0, "JSON chunk alignment");
    let text = String::from_utf8(glb[20..20 + size].to_vec()).expect("UTF-8");
    (text, glb[20 + size..].to_vec())
}

fn parse(glb: &[u8]) -> Value {
    serde_json::from_str(&unpack(glb).0).expect("JSON")
}

fn at(doc: &Value, name: &str) -> usize {
    let nodes = doc["nodes"].as_array().expect("nodes");
    nodes.iter().position(|n| n["name"] == name).expect(name)
}

fn floats<const N: usize>(value: &Value, default: [f64; N]) -> [f64; N] {
    value.as_array().map_or(default, |v| {
        std::array::from_fn(|i| v[i].as_f64().expect("number"))
    })
}

/// Where a point given in the space of node `i` ends up in the world.
fn to_world(doc: &Value, i: usize, p: V3) -> V3 {
    let node = &doc["nodes"][i];
    let placed = if node["matrix"].is_null() {
        let [x, y, z, w] = floats(&node["rotation"], [0.0, 0.0, 0.0, 1.0]);
        let s: V3 = floats(&node["scale"], [1.0; 3]);
        let t: V3 = floats(&node["translation"], [0.0; 3]);
        let v = [p[0] * s[0], p[1] * s[1], p[2] * s[2]];
        // v + 2 q x (q x v + w v)
        let cross = |a: V3, b: V3| {
            [
                a[1] * b[2] - a[2] * b[1],
                a[2] * b[0] - a[0] * b[2],
                a[0] * b[1] - a[1] * b[0],
            ]
        };
        let q = [x, y, z];
        let inner = cross(q, v);
        let turned = cross(q, [0, 1, 2].map(|k| inner[k] + w * v[k]));
        [0, 1, 2].map(|k| v[k] + 2.0 * turned[k] + t[k])
    } else {
        let m: [f64; 16] = floats(&node["matrix"], [0.0; 16]);
        [0, 1, 2].map(|r| m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r])
    };
    let nodes = doc["nodes"].as_array().expect("nodes");
    let parent = nodes.iter().position(|n| {
        n["children"]
            .as_array()
            .is_some_and(|c| c.contains(&json!(i)))
    });
    parent.map_or(placed, |parent| to_world(doc, parent, placed))
}

/// World displacement of a node's pivot, in Z-up millimetres.
fn shift(before: &Value, after: &Value, name: &str) -> V3 {
    let (a, b) = (
        to_world(before, at(before, name), [0.0; 3]),
        to_world(after, at(after, name), [0.0; 3]),
    );
    let d = [0, 1, 2].map(|k| (b[k] - a[k]) * 1000.0);
    [d[0], -d[2], d[1]]
}

fn assert_near(got: V3, want: V3, within: f64, what: &str) {
    let off = (0..3)
        .map(|k| (got[k] - want[k]).powi(2))
        .sum::<f64>()
        .sqrt();
    assert!(off <= within, "{what}: {got:?} is {off} from {want:?}");
}

/// A temporary folder that goes away with the test.
struct Folder(PathBuf);

impl Folder {
    fn new() -> Self {
        use std::sync::atomic::{AtomicU32, Ordering};
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("alchemesh-edit-test-{}-{id}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        Self(dir)
    }

    fn with(input: &[u8]) -> Self {
        let dir = Self::new();
        dir.write("in.glb", input);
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

    /// Every entry with its content. Links are listed as links.
    fn listing(&self) -> BTreeMap<String, String> {
        let entries = std::fs::read_dir(&self.0).expect("list");
        entries
            .map(|e| {
                let path = e.expect("entry").path();
                let kind = std::fs::symlink_metadata(&path)
                    .expect("metadata")
                    .file_type();
                let what = if kind.is_symlink() {
                    format!("link to {:?}", std::fs::read_link(&path).expect("link"))
                } else if kind.is_dir() {
                    "folder".into()
                } else {
                    format!("{:?}", std::fs::read(&path).expect("content"))
                };
                (
                    path.file_name()
                        .expect("name")
                        .to_string_lossy()
                        .into_owned(),
                    what,
                )
            })
            .collect()
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-edit"));
        cmd.current_dir(&self.0).args(args);
        cmd
    }

    fn run(&self, args: &[&str]) -> Outcome {
        Outcome::of(self.command(args).output().expect("run alchemesh-edit"))
    }

    fn edit(&self, output: &str, node: &str, by: &str, more: &[&str]) -> Outcome {
        let mut args = vec![
            "--input", "in.glb", "--output", output, "--node", node, "--move", by, "--json",
        ];
        if !more.contains(&"--unit") {
            args.extend(["--unit", "mm"]);
        }
        args.extend(more);
        self.run(&args)
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Outcome {
    code: Option<i32>,
    report: Value,
    stderr: String,
}

impl Outcome {
    fn of(out: std::process::Output) -> Self {
        Self {
            code: out.status.code(),
            report: serde_json::from_slice(&out.stdout).unwrap_or(Value::Null),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        }
    }
}

/// Runs one edit that has to work and returns the saved scene.
fn saved(input: &Value, node: &str, by: &str, more: &[&str]) -> Value {
    let bytes = pack(input);
    let dir = Folder::with(&bytes);
    let r = dir.edit("out.glb", node, by, more);
    assert_eq!(
        r.code,
        Some(SAVED),
        "{node} {by}: {} {:#}",
        r.stderr,
        r.report
    );
    assert!(dir.read("in.glb") == bytes, "the input changed");
    assert_eq!(dir.listing().len(), 2, "extra files");
    parse(&dir.read("out.glb"))
}

#[test]
fn moves_in_the_axes_and_unit_of_the_request() {
    // Local steps by hand: under the quarter turn, world +X is local +Z, and Z-up +Y
    // (glTF -Z) is local +X.
    let cases: [(&str, &[&str], V3); 8] = [
        ("0,0,120", &[], [0.0, 0.12, 0.0]),
        ("50,0,0", &[], [0.0, 0.0, 0.05]),
        ("0,50,0", &[], [0.05, 0.0, 0.0]),
        ("0,120,0", &["--up", "y"], [0.0, 0.12, 0.0]),
        ("0,0,50", &["--up", "y"], [-0.05, 0.0, 0.0]),
        ("0,0,0.12", &["--unit", "m"], [0.0, 0.12, 0.0]),
        ("0,0,-12", &["--unit", "cm"], [0.0, -0.12, 0.0]),
        ("0,0,2", &["--unit", "in"], [0.0, 0.0508, 0.0]),
    ];
    for (by, more, step) in cases {
        let after = saved(&scene(), "LeftKnob", by, more);
        let got: V3 = floats(&after["nodes"][2]["translation"], [f64::NAN; 3]);
        let want = [-0.2 + step[0], 0.1 + step[1], step[2]];
        assert_near(got, want, 1e-7, &format!("{by} {more:?}"));
    }
}

/// Arrangements that need the whole inverse of the parent.
fn hard_scenes() -> Vec<(&'static str, Value)> {
    let tilt = [
        0.12417275458574295,
        0.17224115133285522,
        0.058259326964616776,
        0.9754588603973389,
    ];
    let lean = [0.0, 0.0, 0.3826834323650898, 0.9238795325112867];
    // The matrix of: translate (0.3, -0.2, 0.1), shear, uneven scale, slight turn.
    let matrix = json!([
        0.9, 0.2, -0.1, 0.0, -0.35, 1.4, 0.25, 0.0, 0.3, 0.1, 0.6, 0.0, 0.3, -0.2, 0.1, 1.0
    ]);
    // The same without the shear, as glTF requires above a node: a turn and an uneven scale.
    // Two of them in a row still shear what hangs from them.
    let turned =
        json!([0.6, -0.6, 0.3, 0.0, 1.0, 0.5, -1.0, 0.0, 0.2, 0.4, 0.4, 0.0, 0.3, -0.2, 0.1, 1.0]);
    let change = |edit: &dyn Fn(&mut Value)| {
        let mut doc = scene();
        edit(&mut doc);
        // As read back, because serde_json can round the last bit of a number.
        parse(&pack(&doc))
    };
    vec![
        (
            "uneven scale above a turn",
            change(&|d| {
                d["nodes"][0]["scale"] = json!([2.0, 0.5, 1.5]);
                d["nodes"][0]["rotation"] = json!(tilt);
                d["nodes"][1]["rotation"] = json!(lean);
                d["nodes"][1]["scale"] = json!([0.3, 1.0, 4.0]);
            }),
        ),
        (
            "mirrored parent",
            change(&|d| {
                d["nodes"][1]["scale"] = json!([-1.0, 1.0, 2.0]);
                d["nodes"][0]["rotation"] = json!(tilt);
            }),
        ),
        (
            "target stored as a matrix",
            change(&|d| {
                let node = d["nodes"][2].as_object_mut().expect("node");
                node.remove("translation");
                node.remove("scale");
                node.insert("matrix".into(), matrix.clone());
                d["nodes"][0]["rotation"] = json!(tilt);
            }),
        ),
        (
            "both parents stored as matrices",
            change(&|d| {
                for i in [0, 1] {
                    let node = d["nodes"][i].as_object_mut().expect("node");
                    node.remove("translation");
                    node.remove("rotation");
                    node.insert("matrix".into(), turned.clone());
                }
            }),
        ),
        (
            "target without a translation",
            change(&|d| {
                d["nodes"][2]
                    .as_object_mut()
                    .expect("node")
                    .remove("translation");
                d["nodes"][0]["rotation"] = json!(tilt);
            }),
        ),
        (
            "target at the root",
            change(&|d| {
                d["nodes"][0]["children"] = json!([5]);
                d["nodes"][1]["children"] = json!([4]);
                d["scenes"][0]["nodes"] = json!([0, 1, 2]);
            }),
        ),
    ]
}

#[test]
fn uses_the_whole_inverse_of_the_parents() {
    let by = [-8.5, 31.25, 115.75];
    for (what, before) in hard_scenes() {
        let after = saved(&before, "LeftKnob", "-8.5,31.25,115.75", &[]);
        for name in ["LeftKnob", "Cap"] {
            assert_near(
                shift(&before, &after, name),
                by,
                1e-3,
                &format!("{what}: {name}"),
            );
        }
        for name in ["Stand", "Arm", "RightKnob", "Loose"] {
            assert_eq!(shift(&before, &after, name), [0.0; 3], "{what}: {name}");
        }
    }
}

#[test]
fn only_the_translation_of_the_target_changes_in_the_file() {
    for (what, before) in hard_scenes() {
        let input = pack(&before);
        let dir = Folder::with(&input);
        let r = dir.edit("out.glb", "LeftKnob", "-8.5,31.25,115.75", &[]);
        assert_eq!(r.code, Some(SAVED), "{what}: {}", r.stderr);
        let (output, mut before) = (dir.read("out.glb"), before);
        assert!(
            unpack(&output).1 == unpack(&input).1,
            "{what}: data after the JSON changed"
        );
        let mut after = parse(&output);
        for doc in [&mut before, &mut after] {
            let node = doc["nodes"][2].as_object_mut().expect("node");
            node.remove("translation");
            if let Some(m) = node.get_mut("matrix") {
                for i in 12..15 {
                    m[i] = json!(0);
                }
            }
        }
        assert_eq!(before, after, "{what}");
    }
}

#[test]
fn keeps_the_text_of_every_other_value() {
    // Spellings a JSON library would rewrite: field order, exponents, long decimals,
    // escapes, spaces, unknown fields. Plus a chunk this tool knows nothing about.
    let before = r#"{ "zeta":[1.50e0, 0.10000000149011612 ], "nodes":[
  {"scale":[1,1.0,1e0],"name":"Caf\u00e9","children":[1],"rotation":[0,0,0,1.0]},
  {"mesh":0, "translation" : [ 0.250, 1e-1 ,-0.0 ] ,"name":"Knob","weird":{"b":1,"a":2}}],
  "scenes":[{"nodes":[0]}],"scene":0,"asset":{"version":"2.0","generator":"by hand"},
  "extrasX":"\/","#
        .to_owned();
    let (parts, bin) = meshes(1);
    let parts = parts.to_string();
    let text = format!(
        "{before}\"buffers\":[{{\"byteLength\":{}}}],\"materials\":[{{}}],{}",
        bin.len(),
        &parts[1..]
    );
    let mut rest = chunk(b"BIN\0", &bin);
    rest.extend(chunk(b"NOTE", b"kept as it is..."));
    let dir = Folder::with(&pack_text(&text, &rest));
    let r = dir.edit("out.glb", "Knob", "0,0,120", &[]);
    assert_eq!(r.code, Some(SAVED), "{} {:#}", r.stderr, r.report);
    let (after, after_rest) = unpack(&dir.read("out.glb"));
    assert!(after_rest == rest, "chunks after the JSON changed");
    let (head, tail) = text.split_once("1e-1").expect("the moved number");
    assert!(after.starts_with(head), "{after}");
    let after = after.trim_end();
    assert!(after.ends_with(tail), "{after}");
    let number: f64 = after[head.len()..after.len() - tail.len()]
        .parse()
        .expect("number");
    assert!((number - 0.22).abs() < 1e-7, "{number}");
}

#[test]
fn chained_edits_add_up_without_drift() {
    let (_, before) = hard_scenes().swap_remove(0);
    let dir = Folder::with(&pack(&before));
    let (mut from, mut total) = ("in.glb".to_owned(), [0.0; 3]);
    for i in 0..40 {
        let by = [
            i as f64 * 1.7 - 30.0,
            11.3 - i as f64,
            5.0 + (i % 7) as f64 * 3.1,
        ];
        let to = format!("step-{i}.glb");
        let by_text = format!("{},{},{}", by[0], by[1], by[2]);
        let args = [
            "--input",
            &from,
            "--output",
            &to,
            "--node",
            "Arm/LeftKnob",
            "--move",
            &by_text,
            "--unit",
            "mm",
        ];
        let r = dir.run(&args);
        assert_eq!(r.code, Some(SAVED), "step {i}: {}", r.stderr);
        total = [0, 1, 2].map(|k| total[k] + by[k]);
        from = to;
    }
    let after = parse(&dir.read(&from));
    assert_near(
        shift(&before, &after, "LeftKnob"),
        total,
        0.005,
        "forty edits",
    );
    assert_eq!(shift(&before, &after, "RightKnob"), [0.0; 3]);
}

#[test]
fn a_path_singles_out_a_repeated_name() {
    let mut twins = scene();
    twins["nodes"][5]["name"] = json!("LeftKnob");
    let dir = Folder::with(&pack(&twins));
    let r = dir.edit("out.glb", "LeftKnob", "0,0,120", &[]);
    assert_eq!(r.code, Some(REFUSED));
    // The message has to give the caller what the next attempt needs.
    for path in ["Stand/Arm/LeftKnob", "Stand/LeftKnob"] {
        assert!(r.stderr.contains(path), "{}", r.stderr);
    }
    let after = saved(&twins, "Arm/LeftKnob", "0,0,120", &[]);
    assert_near(
        shift(&twins, &after, "LeftKnob"),
        [0.0, 0.0, 120.0],
        1e-3,
        "by path",
    );
    assert_eq!(twins["nodes"][5], after["nodes"][5]);
}

/// The edit must end with `code`, say why, and leave the folder as it was.
fn assert_untouched(dir: &Folder, code: i32, what: &str, act: impl Fn() -> Outcome) {
    let before = dir.listing();
    let r = act();
    assert_eq!(r.code, Some(code), "{what}: {} {:#}", r.stderr, r.report);
    assert!(
        r.stderr.contains("error: "),
        "{what}: no reason given: {}",
        r.stderr
    );
    assert!(before == dir.listing(), "{what}: the folder changed");
}

#[test]
fn refuses_unclear_requests_and_files_without_writing() {
    type Change = fn(&mut Value);
    let cases: [(&str, Change); 28] = [
        ("nobody has the name", |d| {
            d["nodes"][2]["name"] = json!("Other")
        }),
        ("two objects with the same path", |d| {
            d["nodes"][4]["name"] = json!("LeftKnob");
        }),
        ("target outside the scene", |d| {
            d["nodes"][1]["children"] = json!([4]);
        }),
        ("another object without a name", |d| {
            d["nodes"][5].as_object_mut().expect("node").remove("name");
        }),
        ("parent flat on one axis", |d| {
            d["nodes"][1]["scale"] = json!([1.0, 0.0, 1.0])
        }),
        ("parent matrix without an inverse", |d| {
            let node = d["nodes"][1].as_object_mut().expect("node");
            node.remove("rotation");
            node.remove("translation");
            node.insert(
                "matrix".into(),
                json!([1, 2, 3, 0, 2, 4, 6, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
            );
        }),
        (
            "skewed parent matrix, which Blender reads without the skew",
            |d| {
                let node = d["nodes"][1].as_object_mut().expect("node");
                node.remove("rotation");
                node.remove("translation");
                node.insert(
                    "matrix".into(),
                    json!([1, 0, 0, 0, 0.25, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
                );
            },
        ),
        ("matrix and translation in the target", |d| {
            d["nodes"][2]["matrix"] = json!([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
        }),
        ("matrix and rotation in a parent", |d| {
            d["nodes"][1]["matrix"] = json!([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
        }),
        ("projective matrix", |d| {
            let node = d["nodes"][1].as_object_mut().expect("node");
            node.remove("rotation");
            node.remove("translation");
            node.insert(
                "matrix".into(),
                json!([1, 0, 0, 0.5, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
            );
        }),
        ("rotation that is not a unit quaternion", |d| {
            d["nodes"][1]["rotation"] = json!([0, 0.7, 0, 0.2]);
        }),
        (
            "rotation typed with three decimals, which readers resolve differently",
            |d| d["nodes"][1]["rotation"] = json!([0.707, 0, 0, 0.707]),
        ),
        ("zero rotation", |d| {
            d["nodes"][1]["rotation"] = json!([0, 0, 0, 0])
        }),
        ("translation with two numbers", |d| {
            d["nodes"][2]["translation"] = json!([0, 1])
        }),
        ("translation with a text", |d| {
            d["nodes"][2]["translation"] = json!([0, "1", 2])
        }),
        ("null translation", |d| {
            d["nodes"][2]["translation"] = json!(null)
        }),
        ("cycle", |d| d["nodes"][3]["children"] = json!([1])),
        ("cycle outside the scene", |d| {
            d["nodes"][0]["children"] = json!([5]);
            d["nodes"][3]["children"] = json!([1]);
        }),
        ("two parents", |d| {
            d["nodes"][0]["children"] = json!([1, 5, 2])
        }),
        ("child that does not exist", |d| {
            d["nodes"][0]["children"] = json!([1, 5, 99])
        }),
        ("animation", |d| {
            d["animations"] = json!([{"channels": [], "samplers": []}])
        }),
        ("skin", |d| {
            d["skins"] = json!([{"joints": [2]}]);
            d["nodes"][4]["skin"] = json!(0);
        }),
        ("morph targets", |d| {
            d["meshes"][0]["primitives"][0]["targets"] = json!([{"POSITION": 0}]);
        }),
        ("instances", |d| {
            d["nodes"][2]["extensions"] = json!({"EXT_mesh_gpu_instancing": {}});
        }),
        ("compression", |d| {
            d["meshes"][0]["primitives"][0]["extensions"] =
                json!({"KHR_draco_mesh_compression": {}});
        }),
        ("unknown required extension", |d| {
            d["extensionsRequired"] = json!(["VENDOR_all"])
        }),
        ("second scene", |d| {
            d["scenes"] = json!([{"nodes": [0]}, {"nodes": [0]}])
        }),
        ("no scene", |d| d["scenes"] = json!([])),
    ];
    for (what, change) in cases {
        let mut doc = scene();
        change(&mut doc);
        let dir = Folder::with(&pack(&doc));
        assert_untouched(&dir, REFUSED, what, || {
            dir.edit("out.glb", "LeftKnob", "0,0,120", &[])
        });
    }
}

#[test]
fn refuses_fields_that_readers_could_understand_in_two_ways() {
    let text = scene().to_string();
    let twice = |find: &str, replace: &str| {
        assert_eq!(text.matches(find).count(), 1, "{find}");
        text.replace(find, replace)
    };
    let cases = [
        (
            "two translations",
            twice(
                r#""translation":[-0.2,0.1,0.0]"#,
                r#""translation":[-0.2,0.1,0.0],"translation":[0.0,0.0,0.0]"#,
            ),
        ),
        (
            "two names",
            twice(r#""name":"LeftKnob""#, r#""name":"Old","name":"LeftKnob""#),
        ),
        ("two node lists", format!(r#"{{"nodes":[],{}"#, &text[1..])),
        (
            "a number that overflows",
            twice("[-0.2,0.1,0.0]", "[-0.2,1e999,0.0]"),
        ),
        ("text after the JSON", format!("{text} {{}}")),
    ];
    for (what, text) in cases {
        let dir = Folder::with(&pack_text(&text, &chunk(b"BIN\0", &meshes(3).1)));
        assert_untouched(&dir, REFUSED, what, || {
            dir.edit("out.glb", "LeftKnob", "0,0,120", &[])
        });
    }
}

#[test]
fn refuses_damaged_containers() {
    let good = pack(&scene());
    let mut old = good.clone();
    old[4] = 1;
    let mut longer = good.clone();
    longer.extend([0; 4]);
    let mut huge = good.clone();
    huge[12..16].copy_from_slice(&u32::MAX.to_le_bytes());
    let mut kind = good.clone();
    kind[16..20].copy_from_slice(b"BIN\0");
    let cases: Vec<(&str, Vec<u8>)> = vec![
        ("empty", vec![]),
        ("header only", good[..12].to_vec()),
        ("half", good[..good.len() / 2].to_vec()),
        ("one byte short", good[..good.len() - 1].to_vec()),
        ("bytes after the end", longer),
        ("version 1", old),
        ("JSON size past the end", huge),
        ("no JSON chunk first", kind),
        ("text glTF", scene().to_string().into_bytes()),
        ("missing binary data", pack_text(&scene().to_string(), &[])),
    ];
    for (what, bytes) in cases {
        let dir = Folder::with(&bytes);
        assert_untouched(&dir, REFUSED, what, || {
            dir.edit("out.glb", "LeftKnob", "0,0,120", &[])
        });
    }
}

#[test]
fn refuses_a_move_too_small_to_confirm() {
    let dir = Folder::with(&pack(&scene()));
    for by in ["0,0,0", "0,0,0.005"] {
        assert_untouched(&dir, REFUSED, by, || {
            dir.edit("out.glb", "LeftKnob", by, &[])
        });
    }
}

#[test]
fn refuses_what_a_single_precision_reader_would_misplace() {
    // Five kilometres east, neighbouring f32 values are 0.49 mm apart. Up is still fine.
    let mut far = scene();
    far["nodes"][0]["translation"] = json!([5000.0, 0.0, -0.3]);
    let dir = Folder::with(&pack(&far));
    assert_untouched(&dir, REFUSED, "far", || {
        dir.edit("out.glb", "LeftKnob", "120,0,0", &[])
    });
    let r = dir.edit("out.glb", "LeftKnob", "120,0,0", &[]);
    assert!(r.stderr.contains("precision"), "{}", r.stderr);
    saved(&far, "LeftKnob", "0,0,120", &[]);
    saved(&far, "LeftKnob", "120,0,0", &["--tolerance", "1"]);

    // Two parent axes 1e-6 rad apart: the inverse exists, and the local numbers cancel out
    // in f64 but not in f32.
    let mut folded = scene();
    let arm = folded["nodes"][1].as_object_mut().expect("node");
    arm.remove("rotation");
    arm.remove("translation");
    arm.insert(
        "matrix".into(),
        json!([1, 0, 0, 0, 1, 1e-6, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    );
    let dir = Folder::with(&pack(&folded));
    assert_untouched(&dir, REFUSED, "folded", || {
        dir.edit("out.glb", "LeftKnob", "0,0,120", &[])
    });
}

#[test]
fn never_replaces_the_input_or_anything_at_the_output() {
    let dir = Folder::with(&pack(&scene()));
    dir.write("other.glb", b"somebody else's work");
    std::fs::create_dir(dir.path("folder")).expect("folder");
    let absolute = dir.path("in.glb").to_string_lossy().into_owned();
    let mut outputs = vec![
        "in.glb",
        "./in.glb",
        "folder/../in.glb",
        &absolute,
        "other.glb",
        "folder",
    ];
    std::fs::hard_link(dir.path("in.glb"), dir.path("hard.glb")).expect("hard link");
    outputs.push("hard.glb");
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink("in.glb", dir.path("soft.glb")).expect("link");
        symlink("nowhere.glb", dir.path("dangling.glb")).expect("link");
        symlink(".", dir.path("here")).expect("link");
        outputs.extend(["soft.glb", "dangling.glb", "here/in.glb"]);
    }
    if dir.path("IN.GLB").exists() {
        outputs.push("IN.GLB");
    }
    for output in outputs {
        assert_untouched(&dir, IO_ERROR, output, || {
            dir.edit(output, "LeftKnob", "0,0,120", &[])
        });
    }
}

#[test]
fn reads_the_input_through_a_link_and_keeps_both() {
    #[cfg(unix)]
    {
        let dir = Folder::with(&pack(&scene()));
        std::os::unix::fs::symlink("in.glb", dir.path("soft.glb")).expect("link");
        let before = dir.listing();
        let args = [
            "--input", "soft.glb", "--output", "out.glb", "--node", "LeftKnob", "--move",
            "0,0,120", "--unit", "mm",
        ];
        assert_eq!(dir.run(&args).code, Some(SAVED));
        let mut after = dir.listing();
        after.remove("out.glb").expect("saved");
        assert!(before == after);
    }
}

#[test]
fn one_of_several_writers_wins_and_its_file_is_whole() {
    let dir = Folder::with(&pack(&scene()));
    let running: Vec<_> = (1..=8)
        .map(|i| {
            let by = format!("0,0,{}", i * 10);
            let args = [
                "--input", "in.glb", "--output", "out.glb", "--node", "LeftKnob", "--move", &by,
                "--unit", "mm", "--json",
            ];
            let child = dir
                .command(&args)
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn();
            (i * 10, child.expect("start"))
        })
        .collect();
    let mut winners = Vec::new();
    for (up, child) in running {
        let r = Outcome::of(child.wait_with_output().expect("finish"));
        match r.code {
            Some(SAVED) => winners.push(up),
            code => assert_eq!(code, Some(IO_ERROR), "{}", r.stderr),
        }
    }
    assert_eq!(winners.len(), 1, "{winners:?}");
    let after = parse(&dir.read("out.glb"));
    assert_near(
        shift(&scene(), &after, "LeftKnob"),
        [0.0, 0.0, f64::from(winners[0])],
        1e-3,
        "winner",
    );
    assert_eq!(dir.listing().len(), 2, "leftovers");
}

#[cfg(unix)]
#[test]
fn a_failed_write_leaves_nothing_at_the_output() {
    use std::os::unix::fs::PermissionsExt;
    let dir = Folder::with(&pack(&scene()));
    assert_untouched(&dir, IO_ERROR, "missing folder", || {
        dir.edit("absent/out.glb", "LeftKnob", "0,0,120", &[])
    });

    std::fs::create_dir(dir.path("locked")).expect("folder");
    let mode = |bits| {
        std::fs::set_permissions(dir.path("locked"), std::fs::Permissions::from_mode(bits))
            .expect("mode");
    };
    mode(0o555);
    // Permissions do not stop root, so there is nothing to observe then.
    if std::fs::write(dir.path("locked/probe"), b"").is_err() {
        let r = dir.edit("locked/out.glb", "LeftKnob", "0,0,120", &[]);
        assert_eq!(r.code, Some(IO_ERROR), "{}", r.stderr);
    }
    mode(0o755);
    assert!(!dir.path("locked/out.glb").exists());

    // The shell caps files at one block, so the write stops half way: first with an error
    // the program can handle, then with a signal that kills it on the spot.
    let limited = |prepare: &str| {
        let script = format!("{prepare} ulimit -f 1; exec \"$@\"");
        let mut cmd = Command::new("sh");
        cmd.current_dir(&dir.0)
            .args(["-c", &script, "sh", env!("CARGO_BIN_EXE_alchemesh-edit")]);
        cmd.args([
            "--input", "in.glb", "--output", "out.glb", "--node", "LeftKnob", "--move", "0,0,120",
            "--unit", "mm",
        ]);
        Outcome::of(cmd.output().expect("run"))
    };
    assert_untouched(&dir, IO_ERROR, "disk full", || limited("trap '' XFSZ;"));
    let killed = limited("");
    assert_ne!(killed.code, Some(SAVED));
    assert!(
        !dir.path("out.glb").exists(),
        "a killed run left a file at the output"
    );
}

#[test]
fn reports_the_bytes_that_were_checked_and_saved() {
    let input = pack(&scene());
    let dir = Folder::with(&input);
    let r = dir.edit("out.glb", "Arm/LeftKnob", "0,0,120", &[]);
    assert_eq!(r.code, Some(SAVED), "{}", r.stderr);
    assert_eq!(r.report["saved"], true);
    // A second, separate verification of what is on disk names the same bytes.
    let request = alchemesh_verify::Request {
        node: "LeftKnob".into(),
        translation: [0.0, 0.0, 120.0],
        unit: alchemesh_verify::Unit::Mm,
        up: alchemesh_verify::Up::Z,
        tolerance: 0.01,
    };
    let again = alchemesh_verify::verify(&request, &input, &dir.read("out.glb"), None);
    assert_eq!(again.verdict, alchemesh_verify::Status::Verified);
    let files = &r.report["verification"]["files"];
    assert_eq!(files["original"]["sha256"], again.files.original.sha256);
    assert_eq!(files["candidate"]["sha256"], again.files.candidate.sha256);
    assert_eq!(r.report["verification"]["verdict"], "verified");

    let refused = dir.edit("new.glb", "Nobody", "0,0,120", &[]);
    assert_eq!(refused.report["saved"], false, "{:#}", refused.report);
    assert!(refused.report["reason"]
        .as_str()
        .is_some_and(|r| r.contains("Nobody")));
}

#[test]
fn a_reader_that_hangs_up_does_not_turn_a_saved_file_into_a_failure() {
    let dir = Folder::with(&pack(&scene()));
    let args = [
        "--input", "in.glb", "--output", "out.glb", "--node", "LeftKnob", "--move", "0,0,120",
        "--unit", "mm", "--json",
    ];
    let mut child = dir
        .command(&args)
        .stdout(Stdio::piped())
        .spawn()
        .expect("start");
    drop(child.stdout.take());
    assert_eq!(child.wait().expect("finish").code(), Some(SAVED));
    assert!(dir.path("out.glb").exists());
}

#[test]
fn explains_wrong_arguments() {
    let dir = Folder::with(&pack(&scene()));
    let good = [
        "--input", "in.glb", "--output", "out.glb", "--node", "LeftKnob", "--move", "0,0,120",
        "--unit", "mm",
    ];
    let with = |more: &[&str]| {
        [&good[..], more]
            .concat()
            .iter()
            .map(|s| (*s).to_owned())
            .collect::<Vec<_>>()
    };
    let replaced = |flag: usize, value: &str| {
        let mut args = with(&[]);
        args[flag] = value.into();
        args
    };
    let mut cases = vec![
        replaced(7, "0,0"),
        replaced(7, "0,0,up"),
        replaced(7, "0,0,NaN"),
        replaced(7, "0,0,inf"),
        replaced(9, "furlong"),
        replaced(5, ""),
        with(&["--up", "x"]),
        with(&["--unit", "m"]),
        with(&["--force"]),
        with(&["--tolerance", "0"]),
        with(&["--tolerance"]),
    ];
    // Each required flag left out.
    cases.extend((0..5).map(|i| {
        [&good[..2 * i], &good[2 * i + 2..]]
            .concat()
            .iter()
            .map(|s| (*s).to_owned())
            .collect()
    }));
    for args in cases {
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        assert_untouched(&dir, USAGE, &args.join(" "), || dir.run(&args));
    }
    let args = [
        "--input",
        "absent.glb",
        "--output",
        "out.glb",
        "--node",
        "LeftKnob",
        "--move",
        "0,0,120",
        "--unit",
        "mm",
    ];
    assert_untouched(&dir, IO_ERROR, "no input", || dir.run(&args));
    assert_eq!(dir.run(&["--help"]).code, Some(SAVED));
}

#[test]
fn never_panics_on_corrupted_bytes() {
    let request = alchemesh_verify::Request {
        node: "LeftKnob".into(),
        translation: [0.0, 0.0, 120.0],
        unit: alchemesh_verify::Unit::Mm,
        up: alchemesh_verify::Up::Z,
        tolerance: 0.01,
    };
    let good = pack(&scene());
    alchemesh_edit::move_node(&request, &good).expect("the undamaged file works");
    // A fixed linear congruential sequence keeps the run repeatable.
    let mut seed = 0x2026_1223_u64;
    let mut next = |below: usize| {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) as usize % below
    };
    let (text, _) = unpack(&good);
    for _ in 0..2000 {
        let mut bad = good.clone();
        for _ in 0..=next(4) {
            let at = 12 + next(8 + text.len());
            bad[at] = if next(2) == 0 {
                next(256) as u8
            } else {
                b"0123456789-.eE,[]{}\":"[next(21)]
            };
        }
        if let Ok(candidate) = alchemesh_edit::move_node(&request, &bad) {
            assert!(
                unpack(&candidate).1 == unpack(&bad).1,
                "data after the JSON changed"
            );
        }
    }
}
