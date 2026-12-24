//! Behaviour of the `alchemesh-verify` binary on saved GLB files.
//!
//! Every file is written by the small builder below, never by Alchemesh, so the expected
//! numbers come from the scene description and not from the code under test.
//! Requests use millimetres with Z up. The files use metres with Y up.
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;

const VERIFIED: i32 = 0;
const IO_ERROR: i32 = 1;
const USAGE: i32 = 2;
const REJECTED: i32 = 3;
const INCONCLUSIVE: i32 = 4;

/// Quarter turn around the glTF Y axis: local +Z points to world +X, local +X to world -Z.
const QUARTER_TURN: [f64; 4] = [
    0.0,
    std::f64::consts::FRAC_1_SQRT_2,
    0.0,
    std::f64::consts::FRAC_1_SQRT_2,
];

#[derive(Clone)]
struct Glb {
    json: Value,
    bin: Vec<u8>,
}

impl Glb {
    fn new() -> Self {
        Self {
            json: json!({
                "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}],
                "nodes": [], "meshes": [], "accessors": [], "bufferViews": [],
                "materials": [{"name": "Copper", "pbrMetallicRoughness":
                    {"baseColorFactor": [0.8, 0.16, 0.04, 1.0], "metallicFactor": 0.65}}],
            }),
            bin: Vec::new(),
        }
    }

    fn push(&mut self, list: &str, value: Value) -> usize {
        let items = self.json[list].as_array_mut().expect(list);
        items.push(value);
        items.len() - 1
    }

    fn accessor(&mut self, kind: &str, component: u32, count: usize, data: &[u8]) -> usize {
        let view = json!({"buffer": 0, "byteOffset": self.bin.len(), "byteLength": data.len()});
        self.bin.extend_from_slice(data);
        self.bin.resize(self.bin.len().next_multiple_of(4), 0);
        let view = self.push("bufferViews", view);
        self.push(
            "accessors",
            json!({"bufferView": view, "componentType": component, "count": count, "type": kind}),
        )
    }

    fn floats(&mut self, kind: &str, rows: &[Vec<f64>]) -> usize {
        let data: Vec<u8> = rows
            .iter()
            .flatten()
            .flat_map(|v| (*v as f32).to_le_bytes())
            .collect();
        self.accessor(kind, 5126, rows.len(), &data)
    }

    /// A closed box with flat normals and one UV square per side.
    fn add_box(&mut self, center: [f64; 3], size: [f64; 3], shuffle: bool) -> usize {
        let (mut points, mut normals, mut uvs, mut indices) = (vec![], vec![], vec![], vec![]);
        for axis in 0..3 {
            for side in [-1.0, 1.0] {
                let first = points.len() as u16;
                let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
                for (a, b) in [(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)] {
                    let mut p = [0.0; 3];
                    p[axis] = side * 0.5;
                    p[u] = a;
                    p[v] = b;
                    points.push((0..3).map(|i| center[i] + p[i] * size[i]).collect());
                    let mut n = vec![0.0; 3];
                    n[axis] = side;
                    normals.push(n);
                    uvs.push(vec![a + 0.5, b + 0.5]);
                }
                let quad = if side > 0.0 {
                    [0, 1, 2, 0, 2, 3]
                } else {
                    [0, 2, 1, 0, 3, 2]
                };
                indices.extend(quad.map(|i| first + i));
            }
        }
        if shuffle {
            // Same surface as another writer could store it: vertices reversed, triangles
            // reversed, each triangle starting at another corner.
            for rows in [&mut points, &mut normals, &mut uvs] {
                rows.reverse();
            }
            let last = points.len() as u16 - 1;
            indices = indices
                .chunks(3)
                .rev()
                .flat_map(|t| [last - t[1], last - t[2], last - t[0]])
                .collect();
        }
        let position = self.floats("VEC3", &points);
        let normal = self.floats("VEC3", &normals);
        let uv = self.floats("VEC2", &uvs);
        let data: Vec<u8> = indices.iter().flat_map(|i| i.to_le_bytes()).collect();
        let index = self.accessor("SCALAR", 5123, indices.len(), &data);
        self.push(
            "meshes",
            json!({"primitives": [{"attributes":
                {"POSITION": position, "NORMAL": normal, "TEXCOORD_0": uv},
                "indices": index, "material": 0}]}),
        )
    }

    fn node(&mut self, name: &str) -> &mut Value {
        self.json["nodes"]
            .as_array_mut()
            .and_then(|nodes| nodes.iter_mut().find(|n| n["name"] == name))
            .expect(name)
    }

    /// Adds metres to a node's local translation.
    fn shift(&mut self, name: &str, by: [f64; 3]) {
        let t = &mut self.node(name)["translation"];
        *t = json!([0, 1, 2].map(|i| t[i].as_f64().expect("translation") + by[i]));
    }

    fn primitive(&mut self, node: &str) -> &mut Value {
        let mesh = self.node(node)["mesh"].as_u64().expect("mesh") as usize;
        &mut self.json["meshes"][mesh]["primitives"][0]
    }

    fn bytes(&self) -> Vec<u8> {
        let mut doc = self.json.clone();
        doc["buffers"] = json!([{"byteLength": self.bin.len()}]);
        let mut text = doc.to_string().into_bytes();
        text.resize(text.len().next_multiple_of(4), b' ');
        let total = 12 + 8 + text.len() + 8 + self.bin.len();
        let mut out = b"glTF".to_vec();
        for word in [2, total as u32, text.len() as u32] {
            out.extend(word.to_le_bytes());
        }
        out.extend(b"JSON");
        out.extend(&text);
        out.extend((self.bin.len() as u32).to_le_bytes());
        out.extend(b"BIN\0");
        out.extend(&self.bin);
        out
    }
}

/// Where the pivot of `RightKnob` sits below its usual place, with its vertices kept still.
#[derive(Clone, Copy, Default)]
struct Shape {
    right_pivot_drop: f64,
    shuffle: bool,
}

/// Bench > Panel (quarter turn) > LeftKnob > Cap, RightKnob. Bench > Hinge, Spare.
/// The knobs are separate meshes that share a material. No pivot sits at a box centre
/// except the one of RightKnob. Cap and Spare are equal boxes stored as two meshes. LeftKnob has a non-uniform scale.
fn scene_with(shape: Shape) -> Glb {
    let mut g = Glb::new();
    let drop = shape.right_pivot_drop;
    let left = g.add_box([0.5, 0.0, 0.0], [1.0, 1.0, 1.0], shape.shuffle);
    let cap = g.add_box([0.0, 0.01, 0.0], [0.02, 0.02, 0.02], shape.shuffle);
    let spare = g.add_box([0.0, 0.01, 0.0], [0.02, 0.02, 0.02], shape.shuffle);
    let right = g.add_box([0.0, drop, 0.0], [0.05, 0.3, 0.05], shape.shuffle);
    let hinge = g.add_box([0.2, 0.0, 0.0], [0.4, 0.6, 0.02], shape.shuffle);
    g.json["nodes"] = json!([
        {"name": "Bench", "children": [1, 5, 6], "translation": [0.1, 0.0, -0.3]},
        {"name": "Panel", "children": [2, 4], "translation": [0.0, 0.7, 0.0], "rotation": QUARTER_TURN},
        {"name": "LeftKnob", "children": [3], "mesh": left, "translation": [-0.2, 0.1, 0.0],
            "scale": [0.05, 0.3, 0.07]},
        {"name": "Cap", "mesh": cap, "translation": [0.0, 0.5, 0.0]},
        {"name": "RightKnob", "mesh": right, "translation": [0.2, 0.1 - drop, 0.0]},
        {"name": "Hinge", "mesh": hinge, "translation": [0.6, 0.4, 0.0]},
        {"name": "Spare", "mesh": spare, "translation": [-0.5, 0.2, 0.1]},
    ]);
    g
}

fn scene() -> Glb {
    scene_with(Shape::default())
}

/// The scene after a correct "move LeftKnob up 120 mm".
fn raised() -> Glb {
    let mut g = scene();
    g.shift("LeftKnob", [0.0, 0.12, 0.0]);
    g
}

struct Outcome {
    code: i32,
    report: Value,
    stderr: String,
}

impl Outcome {
    fn checks(&self) -> &Vec<Value> {
        self.report["comparisons"]["original_to_candidate"]["checks"]
            .as_array()
            .expect("checks")
    }

    fn check(&self, object: &str, property: &str) -> &Value {
        self.checks()
            .iter()
            .find(|c| c["object"] == object && c["property"] == property)
            .unwrap_or_else(|| panic!("no {property} check for {object}: {:#}", self.report))
    }

    /// `object: property` for every check that did not verify.
    fn failures(&self) -> Vec<String> {
        self.checks()
            .iter()
            .filter(|c| c["status"] != "verified")
            .map(|c| format!("{}: {}", c["object"], c["property"]).replace('"', ""))
            .collect()
    }
}

fn folder() -> PathBuf {
    use std::sync::atomic::{AtomicU32, Ordering};
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("alchemesh-verify-{}-{id}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn run_bytes(original: &[u8], candidate: &[u8], control: Option<&[u8]>, args: &[&str]) -> Outcome {
    let dir = folder();
    let files = [
        ("--original", "original.glb", Some(original)),
        ("--candidate", "candidate.glb", Some(candidate)),
        ("--control", "control.glb", control),
    ];
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-verify"));
    cmd.current_dir(&dir).args(["--json", "--unit", "mm"]);
    for (flag, name, bytes) in files {
        if let Some(bytes) = bytes {
            std::fs::write(dir.join(name), bytes).expect("write input");
            cmd.args([flag, name]);
        }
    }
    let out = cmd.args(args).output().expect("run alchemesh-verify");
    for (_, name, bytes) in files {
        if let Some(bytes) = bytes {
            let after = std::fs::read(dir.join(name)).expect("input still there");
            assert!(after == bytes, "{name} was modified");
        }
    }
    let left = std::fs::read_dir(&dir).expect("list").count();
    assert_eq!(
        left,
        2 + usize::from(control.is_some()),
        "wrote extra files"
    );
    std::fs::remove_dir_all(&dir).expect("clean up");
    Outcome {
        code: out.status.code().unwrap_or(-1),
        report: serde_json::from_slice(&out.stdout).unwrap_or(Value::Null),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    }
}

fn run(original: &Glb, candidate: &Glb, args: &[&str]) -> Outcome {
    run_bytes(&original.bytes(), &candidate.bytes(), None, args)
}

const RAISE_LEFT: [&str; 4] = ["--node", "LeftKnob", "--move", "0,0,120"];

fn assert_vector(value: &Value, expected: [f64; 3], what: &str) {
    for (i, want) in expected.iter().enumerate() {
        let got = value[i].as_f64().unwrap_or(f64::NAN);
        assert!((got - want).abs() < 1e-3, "{what}: {value} != {expected:?}");
    }
}

#[test]
fn verifies_the_requested_move_with_everything_else_preserved() {
    let r = run(&scene(), &raised(), &RAISE_LEFT);
    assert_eq!((r.code, r.failures()), (VERIFIED, vec![]), "{}", r.stderr);
    assert_eq!(r.report["verdict"], "verified");
    // Bench (0.1, 0, -0.3) + Panel (0, 0.7, 0) + quarter turn of (-0.2, 0.1, 0) = (0.1, 0.8, -0.1)
    // in glTF metres, so (100, 100, 800) in Z-up millimetres before the move.
    let pivot = r.check("Bench/Panel/LeftKnob", "pivot");
    assert_vector(&pivot["actual"], [100.0, 100.0, 920.0], "moved pivot");
    assert_eq!(pivot["unit"], "mm");
    // The child rides along, the other knob stays.
    r.check("Bench/Panel/LeftKnob/Cap", "geometry");
    let right = r.check("Bench/Panel/RightKnob", "pivot");
    assert_vector(&right["actual"], [100.0, 500.0, 800.0], "protected pivot");
}

#[test]
fn verifies_sideways_moves_under_a_turned_parent() {
    // World +X is the panel's local +Z. Request +Y is glTF -Z, the panel's local +X.
    for (request, local) in [("50,0,0", [0.0, 0.0, 0.05]), ("0,50,0", [0.05, 0.0, 0.0])] {
        let mut candidate = scene();
        candidate.shift("LeftKnob", local);
        let r = run(
            &scene(),
            &candidate,
            &["--node", "LeftKnob", "--move", request],
        );
        assert_eq!((r.code, r.failures()), (VERIFIED, vec![]), "{request}");
    }
}

#[test]
fn verifies_the_same_result_stored_in_another_order() {
    let mut candidate = scene_with(Shape {
        shuffle: true,
        ..Shape::default()
    });
    candidate.shift("LeftKnob", [0.0, 0.12, 0.0]);
    let nodes = candidate.json["nodes"].as_array().expect("nodes").clone();
    let last = nodes.len() - 1;
    let reversed: Vec<Value> = nodes
        .into_iter()
        .rev()
        .map(|mut n| {
            if let Some(children) = n["children"].as_array() {
                let children = children
                    .iter()
                    .map(|c| last - c.as_u64().expect("child") as usize);
                n["children"] = children.rev().collect();
            }
            n
        })
        .collect();
    candidate.json["nodes"] = json!(reversed);
    candidate.json["scenes"][0]["nodes"] = json!([last]);
    let r = run(&scene(), &candidate, &RAISE_LEFT);
    assert_eq!((r.code, r.failures()), (VERIFIED, vec![]));
}

#[test]
fn rejects_a_move_that_is_missing_or_wrong() {
    // Millimetres the target ends up away from where the request puts it.
    let cases = [
        ("not moved", [0.0, 0.0, 0.0], 120.0),
        ("half way", [0.0, 0.06, 0.0], 60.0),
        ("wrong way", [0.0, -0.12, 0.0], 240.0),
        ("metres for millimetres", [0.0, 120.0, 0.0], 119_880.0),
        (
            "another axis",
            [0.12, 0.0, 0.0],
            120.0 * std::f64::consts::SQRT_2,
        ),
    ];
    for (what, local, off_by) in cases {
        let mut candidate = scene();
        candidate.shift("LeftKnob", local);
        let r = run(&scene(), &candidate, &RAISE_LEFT);
        assert_eq!(r.code, REJECTED, "{what}");
        let pivot = r.check("Bench/Panel/LeftKnob", "pivot");
        let deviation = pivot["deviation"].as_f64().expect("deviation");
        assert!((deviation - off_by).abs() < 0.01, "{what}: {deviation}");
        assert_eq!(
            r.check("Bench/Panel/LeftKnob", "geometry")["status"],
            "rejected"
        );
        assert!(
            !r.failures().iter().any(|f| f.contains("RightKnob")),
            "{what}"
        );
    }
}

#[test]
fn rejects_a_protected_pivot_that_moved_under_still_vertices() {
    let mut candidate = scene_with(Shape {
        right_pivot_drop: 0.12,
        ..Shape::default()
    });
    candidate.shift("LeftKnob", [0.0, 0.12, 0.0]);
    let r = run(&scene(), &candidate, &RAISE_LEFT);
    assert_eq!(r.code, REJECTED);
    assert_eq!(r.failures(), ["Bench/Panel/RightKnob: pivot"]);
    let pivot = r.check("Bench/Panel/RightKnob", "pivot");
    assert_eq!(pivot["role"], "protected");
    assert_vector(&pivot["delta"], [0.0, 0.0, -120.0], "pivot drift");
    assert_eq!(
        r.check("Bench/Panel/RightKnob", "geometry")["status"],
        "verified"
    );
}

#[test]
fn a_control_attributes_a_loss_without_excusing_it() {
    let candidate_with = |drop: f64| {
        let mut g = scene_with(Shape {
            right_pivot_drop: drop,
            ..Shape::default()
        });
        g.shift("LeftKnob", [0.0, 0.12, 0.0]);
        g.bytes()
    };
    let control_with = |drop: f64| {
        scene_with(Shape {
            right_pivot_drop: drop,
            ..Shape::default()
        })
        .bytes()
    };
    let cases = [
        ("control", 0.3, 0.3, 300.0),
        ("control and edit", 0.3, 0.42, 420.0),
        ("edit", 0.0, 0.12, 120.0),
    ];
    for (source, control_drop, candidate_drop, total) in cases {
        let r = run_bytes(
            &scene().bytes(),
            &candidate_with(candidate_drop),
            Some(&control_with(control_drop)),
            &RAISE_LEFT,
        );
        assert_eq!(r.code, REJECTED, "{source}");
        let pivot = r.check("Bench/Panel/RightKnob", "pivot");
        assert_eq!(pivot["source"], source);
        assert_vector(&pivot["delta"], [0.0, 0.0, -total], source);
    }
    // A clean control changes nothing about a clean edit.
    let clean = run_bytes(
        &scene().bytes(),
        &raised().bytes(),
        Some(&scene().bytes()),
        &RAISE_LEFT,
    );
    assert_eq!(clean.code, VERIFIED);
}

#[test]
fn never_approves_ambiguous_objects() {
    let rename = |mut g: Glb| {
        g.node("RightKnob")["name"] = json!("LeftKnob");
        g
    };
    let twins = run(&rename(scene()), &rename(raised()), &RAISE_LEFT);
    assert_eq!(
        (twins.code, &twins.report["verdict"]),
        (INCONCLUSIVE, &json!("inconclusive"))
    );

    let unnamed = |mut g: Glb| {
        g.node("Hinge")
            .as_object_mut()
            .expect("node")
            .remove("name");
        g
    };
    assert_eq!(
        run(&unnamed(scene()), &unnamed(raised()), &RAISE_LEFT).code,
        INCONCLUSIVE
    );

    // The same name under two parents is told apart by the path, not by the bare name.
    let two_places = |mut g: Glb| {
        g.node("Hinge")["name"] = json!("LeftKnob");
        g
    };
    let (a, b) = (two_places(scene()), two_places(raised()));
    assert_eq!(run(&a, &b, &RAISE_LEFT).code, INCONCLUSIVE);
    let by_path = run(&a, &b, &["--node", "Panel/LeftKnob", "--move", "0,0,120"]);
    assert_eq!((by_path.code, by_path.failures()), (VERIFIED, vec![]));

    let absent = run(
        &scene(),
        &raised(),
        &["--node", "Nobody", "--move", "0,0,120"],
    );
    assert_eq!(absent.code, INCONCLUSIVE);
}

#[test]
fn never_approves_a_move_within_the_tolerance() {
    let tiny = ["--node", "LeftKnob", "--move", "0,0,0.005"];
    assert_eq!(run(&scene(), &scene(), &tiny).code, INCONCLUSIVE);
}

#[test]
fn rejects_other_losses_that_leave_every_vertex_in_place() {
    type Damage = fn(&mut Glb);
    let cases: [(&str, &str, Damage); 9] = [
        ("Bench/Hinge", "parent", |g| {
            // Hang the hinge from an extra group placed exactly on the old parent.
            g.json["nodes"][0]["children"] = json!([1, 6, 7]);
            g.push("nodes", json!({"name": "Group", "children": [5]}));
        }),
        ("Bench/Spare", "exists", |g| {
            g.json["nodes"][0]["children"] = json!([1, 5]);
            g.json["nodes"].as_array_mut().expect("nodes").pop();
        }),
        ("Bench/Spare", "mesh sharing", |g| {
            // Cap and Spare are equal boxes with a mesh each. Here they share one.
            let mesh = g.node("Cap")["mesh"].clone();
            g.node("Spare")["mesh"] = mesh;
        }),
        ("Bench/Hinge", "material", |g| {
            g.push(
                "materials",
                json!({"name": "Copper", "pbrMetallicRoughness":
                {"baseColorFactor": [0.8, 0.16, 0.04, 1.0], "metallicFactor": 0.6}}),
            );
            g.primitive("Hinge")["material"] = json!(1);
        }),
        ("Bench/Hinge", "material sharing", |g| {
            let copy = g.json["materials"][0].clone();
            g.push("materials", copy);
            g.primitive("Hinge")["material"] = json!(1);
        }),
        ("Bench/Hinge", "NORMAL", |g| {
            let other = g.primitive("Hinge")["attributes"]["POSITION"].clone();
            g.primitive("Hinge")["attributes"]["NORMAL"] = other;
        }),
        ("Bench/Hinge", "TEXCOORD_0", |g| {
            let attributes = g.primitive("Hinge")["attributes"].as_object_mut();
            attributes.expect("attributes").remove("TEXCOORD_0");
        }),
        ("Bench/Hinge", "geometry", |g| {
            // Leave out the last triangle. Its corners are still used by other sides.
            let index = g.primitive("Hinge")["indices"].as_u64().expect("indices") as usize;
            g.json["accessors"][index]["count"] = json!(33);
        }),
        ("Bench/Hinge", "extras", |g| {
            g.node("Hinge")["extras"] = json!({"sku": "B-2"});
        }),
    ];
    for (object, property, damage) in cases {
        let mut original = scene();
        original.node("Hinge")["extras"] = json!({"sku": "A-1"});
        let mut candidate = raised();
        candidate.node("Hinge")["extras"] = json!({"sku": "A-1"});
        damage(&mut candidate);
        let r = run(&original, &candidate, &RAISE_LEFT);
        assert_eq!(r.code, REJECTED, "{property}: {:?}", r.failures());
        assert_eq!(
            r.check(object, property)["status"],
            "rejected",
            "{property}"
        );
    }
}

#[test]
fn rejects_changed_axes_and_scale() {
    // A quarter turn of a square box around its own axis puts every vertex on another one.
    let mut turned = raised();
    turned.node("RightKnob")["rotation"] = json!(QUARTER_TURN);
    let r = run(&scene(), &turned, &RAISE_LEFT);
    assert_eq!(r.code, REJECTED);
    let axes = r.check("Bench/Panel/RightKnob", "axes");
    assert!((axes["deviation"].as_f64().expect("degrees") - 90.0).abs() < 1e-3);

    let mut scaled = raised();
    scaled.node("RightKnob")["scale"] = json!([2.0, 1.0, 1.0]);
    let r = run(&scene(), &scaled, &RAISE_LEFT);
    assert_eq!(
        r.check("Bench/Panel/RightKnob", "scale")["status"],
        "rejected"
    );
}

#[test]
fn compares_mirrored_objects_and_cameras() {
    let mirror = |mut g: Glb| {
        g.node("Hinge")["scale"] = json!([-1.0, 1.0, 1.0]);
        g
    };
    let both = run(&mirror(scene()), &mirror(raised()), &RAISE_LEFT);
    assert_eq!((both.code, both.failures()), (VERIFIED, vec![]));
    assert_eq!(run(&scene(), &mirror(raised()), &RAISE_LEFT).code, REJECTED);

    let film = |mut g: Glb, yfov: f64| {
        g.json["cameras"] =
            json!([{"type": "perspective", "perspective": {"yfov": yfov, "znear": 0.1}}]);
        g.node("Hinge")["camera"] = json!(0);
        g
    };
    let original = film(scene(), 0.7);
    assert_eq!(
        run(&original, &film(raised(), 0.7), &RAISE_LEFT).code,
        VERIFIED
    );
    let zoomed = run(&original, &film(raised(), 0.8), &RAISE_LEFT);
    assert_eq!(zoomed.failures(), ["Bench/Hinge: camera"]);
}

#[test]
fn leaves_open_what_single_precision_cannot_resolve() {
    // Five kilometres out, neighbouring f32 values are about 0.5 mm apart.
    let far = |mut g: Glb, extra: f64| {
        g.shift("Bench", [5000.0, 0.0, 0.0]);
        g.shift("LeftKnob", [0.0, extra, 0.0]);
        g
    };
    let original = far(scene(), 0.0);
    assert_eq!(
        run(&original, &far(raised(), 0.0), &RAISE_LEFT).code,
        VERIFIED
    );
    assert_eq!(
        run(&original, &far(raised(), 0.0002), &RAISE_LEFT).code,
        INCONCLUSIVE
    );
    assert_eq!(
        run(&original, &far(raised(), 0.02), &RAISE_LEFT).code,
        REJECTED
    );
}

/// `node` moved by `local` metres in the space of its parent, in a scene whose root is `away`.
fn moved_far_away(away: [f64; 3], node: &str, local: [f64; 3]) -> (Glb, Glb) {
    let mut original = scene();
    original.shift("Bench", away);
    let mut candidate = original.clone();
    candidate.shift(node, local);
    (original, candidate)
}

#[test]
fn leaves_open_a_move_that_single_precision_readers_see_elsewhere() {
    // Five kilometres out, f32 values are 1/2048 m = 0.48828125 mm apart. A step of 70 mm is
    // 143.36 of them, so such a reader is off by at least 0.17 mm and by less than one step.
    // The numbers in the file are exact, and only the reader rounds them.
    let turned = [0.0, 0.0, 0.07];
    let cases = [
        ("east", [5000.0, 0.0, 0.0], "LeftKnob", turned, "70,0,0"),
        ("west", [-5000.0, 0.0, 0.0], "LeftKnob", turned, "70,0,0"),
        (
            "above",
            [0.0, 5000.0, 0.0],
            "Hinge",
            [0.0, 0.07, 0.0],
            "0,0,70",
        ),
        (
            "all axes",
            [5000.0, -5000.0, 5000.0],
            "Hinge",
            [0.07, 0.07, -0.07],
            "70,70,70",
        ),
    ];
    for (what, away, node, local, by) in cases {
        let (original, candidate) = moved_far_away(away, node, local);
        let ask = |tolerance: &str| {
            let args = ["--node", node, "--move", by, "--tolerance", tolerance];
            run(&original, &candidate, &args)
        };
        let strict = ask("0.01");
        assert_eq!(strict.code, INCONCLUSIVE, "{what}: {:?}", strict.failures());
        let object = strict.failures()[0].split(':').next().map(str::to_owned);
        let object = object.expect("an object");
        // The file itself is right, and the report keeps the two readings apart.
        assert_eq!(
            strict.check(&object, "pivot")["status"],
            "verified",
            "{what}"
        );
        let seen = strict.check(&object, "pivot in single precision");
        assert_eq!(seen["status"], "inconclusive", "{what}");
        let off = seen["deviation"].as_f64().expect("deviation");
        assert!((0.17..0.9).contains(&off), "{what}: {off}");
        let wide = ask("1");
        assert_eq!((wide.code, wide.failures()), (VERIFIED, vec![]), "{what}");
    }
}

#[test]
fn approves_far_moves_that_single_precision_holds_exactly() {
    // 246 whole f32 steps at five kilometres, to both sides, and a move along an axis that
    // is still near zero. The distance alone decides nothing.
    let step = 246.0 / 2048.0;
    let cases = [
        (5000.0, [step, 0.0, 0.0], "120.1171875,0,0"),
        (-5000.0, [-step, 0.0, 0.0], "-120.1171875,0,0"),
        (5000.0, [0.0, 0.07, 0.0], "0,0,70"),
    ];
    for (away, local, by) in cases {
        let (original, candidate) = moved_far_away([away, 0.0, 0.0], "Hinge", local);
        let r = run(&original, &candidate, &["--node", "Hinge", "--move", by]);
        assert_eq!((r.code, r.failures()), (VERIFIED, vec![]), "{away} {by}");
    }
    // Half a step more, and every f32 reader has to miss by a quarter of a millimetre.
    let half = [246.5 / 2048.0, 0.0, 0.0];
    let (original, candidate) = moved_far_away([5000.0, 0.0, 0.0], "Hinge", half);
    let by = ["--node", "Hinge", "--move", "120.361328125,0,0"];
    assert_eq!(run(&original, &candidate, &by).code, INCONCLUSIVE);
}

#[test]
fn single_precision_counts_every_number_on_the_way_and_not_only_the_result() {
    // The object ends up near the origin, because its own position cancels its parent's.
    let cancelled = |mut g: Glb| {
        g.shift("Bench", [5000.0, 0.0, 0.0]);
        g.shift("Hinge", [-5000.0, 0.0, 0.0]);
        g
    };
    let (original, mut candidate) = (cancelled(scene()), cancelled(scene()));
    candidate.shift("Hinge", [0.07, 0.0, 0.0]);
    let r = run(
        &original,
        &candidate,
        &["--node", "Hinge", "--move", "70,0,0"],
    );
    assert_eq!(r.code, INCONCLUSIVE, "{:?}", r.failures());

    // The pivot is near the origin and the surface is five kilometres from it.
    let mut original = scene();
    let far = original.add_box([5000.0, 0.0, 0.0], [0.4, 0.6, 0.02], false);
    original.node("Hinge")["mesh"] = json!(far);
    let mut candidate = original.clone();
    candidate.shift("Hinge", [0.07, 0.0, 0.0]);
    let r = run(
        &original,
        &candidate,
        &["--node", "Hinge", "--move", "70,0,0"],
    );
    assert_eq!(r.code, INCONCLUSIVE);
    assert_eq!(r.failures(), ["Bench/Hinge: geometry in single precision"]);
}

#[test]
fn leaves_open_a_move_that_only_some_readers_would_misplace() {
    // Under turned parents each reader builds slightly different matrices, and far from the
    // origin that decides which f32 value is the nearest. Blender 5.2 shows this move 0.0169 mm
    // off, while plain f32 arithmetic lands within the tolerance.
    let mut original = scene();
    let mesh = original.node("RightKnob")["mesh"].clone();
    original.json["nodes"] = json!([
        {"name": "Site", "children": [1],
            "translation": [27.41090136862612, -147.60348863602192, 178.52920680952178],
            "rotation": [-0.49132694314181824, 0.2226040813513135, 0.7591347173061886, 0.36436209859027235],
            "scale": [0.7030135756520095, 0.38610022018967005, 0.6797103938142756]},
        {"name": "Room", "children": [2],
            "translation": [-0.6789088284036258, 0.5933963424749786, 0.300582064194026]},
        {"name": "Door", "children": [3],
            "translation": [0.6454964639668272, 0.9112087338544697, -0.04348251427128513],
            "rotation": [-0.5770293848731979, -0.4276114841607858, 0.07706992110778103, 0.6915531323529013]},
        {"name": "Handle", "mesh": mesh,
            "translation": [-0.7422534809940089, 0.43972288457006137, 0.19586273537018073],
            "scale": [2.056199321407614, 1.9203453296994462, 2.7376893308345176]},
    ]);
    let mut candidate = original.clone();
    candidate.node("Handle")["translation"] =
        json!([-0.5091377477693134, 0.4187863662102963, 0.5612612317078133]);
    let by = ["--node", "Handle", "--move", "-148.744,-103.301,-66.031"];
    assert_eq!(run(&original, &candidate, &by).code, INCONCLUSIVE);
    let wider = [&by[..], &["--tolerance", "0.1"]].concat();
    let r = run(&original, &candidate, &wider);
    assert_eq!((r.code, r.failures()), (VERIFIED, vec![]));
}

/// A quarter turn typed with three decimals. It is not quite a unit quaternion. Blender
/// normalizes it, and three.js builds the matrix from the numbers as they are.
const TYPED_TURN: [f64; 4] = [0.0, 0.707, 0.0, 0.707];

fn turned(mut g: Glb, node: &str, rotation: [f64; 4]) -> Glb {
    g.node(node)["rotation"] = json!(rotation);
    g
}

#[test]
fn leaves_open_a_move_that_readers_resolve_differently_under_a_rough_rotation() {
    let original = turned(scene(), "Panel", TYPED_TURN);
    let mut candidate = original.clone();
    // Local +Z is world +X. Taken as written, the matrix holds 2 * 0.707^2 = 0.999698 where
    // the turn needs 1 and 0.000302 where it needs 0, so 120 mm end up 0.0512 mm off.
    candidate.shift("LeftKnob", [0.0, 0.0, 0.12]);
    let by = ["--node", "LeftKnob", "--move", "120,0,0"];
    let r = run(&original, &candidate, &by);
    assert_eq!(r.code, INCONCLUSIVE, "{:?}", r.failures());
    let target = "Bench/Panel/LeftKnob";
    let check = r.check(target, "pivot with rotations as written");
    let off = check["deviation"].as_f64().expect("deviation");
    assert!((off - 0.0512).abs() < 1e-3, "{check}");
    let note = check["note"].as_str().expect("note");
    assert!(note.contains("unit quaternion"), "{note}");
    // The file itself is right, and so is every object that did not move.
    assert_eq!(r.check(target, "pivot")["status"], "verified");
    assert!(
        r.failures().iter().all(|f| f.starts_with(target)),
        "{:?}",
        r.failures()
    );
    let wider = run(
        &original,
        &candidate,
        &[&by[..], &["--tolerance", "0.1"]].concat(),
    );
    assert_eq!((wider.code, wider.failures()), (VERIFIED, vec![]));
}

#[test]
fn a_rough_rotation_only_matters_where_it_changes_the_result() {
    // A turn around the vertical does nothing to a vertical move.
    let typed = |g| turned(g, "Panel", TYPED_TURN);
    let r = run(&typed(scene()), &typed(raised()), &RAISE_LEFT);
    assert_eq!((r.code, r.failures()), (VERIFIED, vec![]));
    // 10 mm sideways are 0.004 mm off, inside the tolerance.
    let mut candidate = typed(scene());
    candidate.shift("LeftKnob", [0.0, 0.0, 0.01]);
    let by = ["--node", "LeftKnob", "--move", "10,0,0"];
    let r = run(&typed(scene()), &candidate, &by);
    assert_eq!((r.code, r.failures()), (VERIFIED, vec![]));
    // The rough rotation belongs to an object that has nothing to do with the move.
    let mut candidate = scene();
    candidate.shift("LeftKnob", [0.0, 0.0, 0.12]);
    let by = ["--node", "LeftKnob", "--move", "120,0,0"];
    let hinge = |g| turned(g, "Hinge", TYPED_TURN);
    let r = run(&hinge(scene()), &hinge(candidate), &by);
    assert_eq!((r.code, r.failures()), (VERIFIED, vec![]));
}

#[test]
fn leaves_open_protected_objects_whose_rotation_was_rewritten() {
    // An editor that normalizes on export keeps the scene for Blender and shifts it for three.js.
    let r = run(
        &turned(scene(), "Panel", TYPED_TURN),
        &raised(),
        &RAISE_LEFT,
    );
    assert_eq!(r.code, INCONCLUSIVE, "{:?}", r.failures());
    r.check("Bench/Panel/RightKnob", "pivot with rotations as written");
    // Its own pivot stays, and the far end of the 0.4 m leaf does not.
    let r = run(
        &turned(scene(), "Hinge", TYPED_TURN),
        &turned(raised(), "Hinge", QUARTER_TURN),
        &RAISE_LEFT,
    );
    assert_eq!(
        (r.code, r.failures()),
        (
            INCONCLUSIVE,
            vec!["Bench/Hinge: geometry with rotations as written".to_owned()]
        )
    );
}

#[test]
fn leaves_open_a_move_under_a_skewed_matrix() {
    // glTF only allows matrices that split into translation, rotation and scale. Blender
    // splits a skewed one anyway, drops the skew and puts the object somewhere else.
    let matrix = |mut g: Glb, name: &str, matrix: [f64; 9]| {
        let node = g.node(name).as_object_mut().expect("node");
        let t = node.remove("translation").expect("translation");
        node.remove("rotation");
        node.remove("scale");
        let [a, b, c, d, e, f, g_, h, i] = matrix;
        node.insert(
            "matrix".into(),
            json!([a, b, c, 0, d, e, f, 0, g_, h, i, 0, t[0], t[1], t[2], 1]),
        );
        g
    };
    let skewed = [1.0, 0.0, 0.0, 0.25, 1.0, 0.0, 0.0, 0.0, 1.0];
    // A quarter turn with uneven scale, and the same with one axis mirrored.
    let turned = [0.0, 0.0, -2.0, 0.0, 0.5, 0.0, 1.5, 0.0, 0.0];
    let mirrored = [0.0, 0.0, -2.0, 0.0, -0.5, 0.0, 1.5, 0.0, 0.0];
    let up = |m: [f64; 9], z: f64| [-m[3] / m[4] * z, z / m[4], 0.0];
    for (what, m, code) in [
        ("skewed", skewed, INCONCLUSIVE),
        ("turned", turned, VERIFIED),
        ("mirrored", mirrored, VERIFIED),
    ] {
        let original = matrix(scene(), "Panel", m);
        let mut candidate = original.clone();
        candidate.shift("LeftKnob", up(m, 0.12));
        let r = run(&original, &candidate, &RAISE_LEFT);
        assert_eq!(r.code, code, "{what}: {:?}", r.failures());
    }
    // Skew that is not above the target does not change where the target goes.
    let original = matrix(scene(), "Spare", skewed);
    let mut candidate = original.clone();
    candidate.shift("LeftKnob", [0.0, 0.12, 0.0]);
    assert_eq!(run(&original, &candidate, &RAISE_LEFT).code, VERIFIED);
}

#[test]
fn never_approves_what_it_cannot_read() {
    type Feature = fn(&mut Glb);
    let cases: [(&str, Feature); 9] = [
        ("animation", |g| {
            g.json["animations"] = json!([{"channels": [], "samplers": []}])
        }),
        ("skin", |g| {
            g.json["skins"] = json!([{"joints": [0]}]);
            g.node("Hinge")["skin"] = json!(0);
        }),
        ("morph target", |g| {
            g.primitive("Hinge")["targets"] = json!([{"POSITION": 0}])
        }),
        ("sparse accessor", |g| {
            g.json["accessors"][0]["sparse"] = json!({"count": 1})
        }),
        ("compression", |g| {
            g.primitive("Hinge")["extensions"] = json!({"KHR_draco_mesh_compression": {}});
        }),
        ("instances", |g| {
            g.node("Hinge")["extensions"] = json!({"EXT_mesh_gpu_instancing": {}});
        }),
        ("second scene", |g| {
            g.push("scenes", json!({"nodes": [5]}));
        }),
        ("lines", |g| g.primitive("Hinge")["mode"] = json!(1)),
        ("unknown required extension", |g| {
            g.json["extensionsRequired"] = json!(["VENDOR_everything"]);
        }),
    ];
    for (what, add) in cases {
        let (mut original, mut candidate) = (scene(), raised());
        add(&mut original);
        add(&mut candidate);
        let r = run(&original, &candidate, &RAISE_LEFT);
        assert_eq!(r.code, INCONCLUSIVE, "{what}: {:?}", r.failures());
    }
}

#[test]
fn compares_images_by_content() {
    let textured = |mut g: Glb, images: [&[u8]; 2], used: usize| {
        for image in images {
            let view = json!({"buffer": 0, "byteOffset": g.bin.len(), "byteLength": image.len()});
            g.bin.extend_from_slice(image);
            g.bin.resize(g.bin.len().next_multiple_of(4), 0);
            let view = g.push("bufferViews", view);
            if g.json["images"].is_null() {
                g.json["images"] = json!([]);
                g.json["textures"] = json!([]);
            }
            let image = g.push(
                "images",
                json!({"bufferView": view, "mimeType": "image/png"}),
            );
            g.push("textures", json!({"source": image}));
        }
        g.json["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"] = json!({"index": used});
        g
    };
    let original = textured(scene(), [b"wood", b"brass"], 1);
    let reordered = textured(raised(), [b"brass", b"wood"], 0);
    assert_eq!(run(&original, &reordered, &RAISE_LEFT).code, VERIFIED);
    // Same texture number, other picture.
    let swapped = textured(raised(), [b"brass", b"wood"], 1);
    let r = run(&original, &swapped, &RAISE_LEFT);
    assert_eq!(r.code, INCONCLUSIVE);
    assert!(r.failures().contains(&"Bench/Hinge: material".to_owned()));
}

#[test]
fn survives_damaged_files() {
    let (original, good) = (scene().bytes(), raised().bytes());
    for keep in [0, 3, 12, 19, 200, good.len() - 1] {
        let r = run_bytes(&original, &good[..keep], None, &RAISE_LEFT);
        assert_eq!(r.code, INCONCLUSIVE, "first {keep} bytes");
    }
    let mut bad_index = raised();
    let index = bad_index.primitive("Hinge")["indices"]
        .as_u64()
        .expect("indices") as usize;
    bad_index.json["accessors"][index]["count"] = json!(u64::MAX);
    assert_eq!(run(&scene(), &bad_index, &RAISE_LEFT).code, INCONCLUSIVE);
    let mut far_away = raised();
    far_away.shift("Hinge", [1e25, 0.0, 0.0]);
    assert_eq!(run(&scene(), &far_away, &RAISE_LEFT).code, REJECTED);
    let mut cycle = raised();
    cycle.node("Hinge")["children"] = json!([0]);
    assert_eq!(run(&scene(), &cycle, &RAISE_LEFT).code, INCONCLUSIVE);
}

#[test]
fn errors_have_their_own_exit_codes() {
    let r = run(&scene(), &raised(), &["--node", "LeftKnob"]);
    assert_eq!((r.code, r.report), (USAGE, Value::Null), "{}", r.stderr);
    for bad in ["0,0", "0,0,up", "0,0,NaN"] {
        assert_eq!(
            run(&scene(), &raised(), &["--node", "LeftKnob", "--move", bad]).code,
            USAGE
        );
    }
    let missing = run(
        &scene(),
        &raised(),
        &[
            "--node",
            "LeftKnob",
            "--move",
            "0,0,120",
            "--control",
            "absent.glb",
        ],
    );
    assert_eq!(missing.code, IO_ERROR);
    assert!(missing.stderr.contains("absent.glb"), "{}", missing.stderr);
}

#[test]
fn never_panics_on_corrupted_bytes() {
    use alchemesh_verify::{verify, Request, Status, Unit, Up};
    let request = Request {
        node: "LeftKnob".into(),
        translation: [0.0, 0.0, 120.0],
        unit: Unit::Mm,
        up: Up::Z,
        tolerance: 0.01,
    };
    let (original, good) = (scene().bytes(), raised().bytes());
    assert_eq!(
        verify(&request, &original, &good, None).verdict,
        Status::Verified
    );
    // A fixed linear congruential sequence keeps the run repeatable.
    let mut seed = 0x2026_1223_u64;
    let mut next = |below: usize| {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) as usize % below
    };
    for _ in 0..300 {
        let mut bad = good.clone();
        for _ in 0..=next(4) {
            let at = 20 + next(bad.len() - 20);
            bad[at] = next(256) as u8;
        }
        let (a, b) = if next(2) == 0 {
            (&original, &bad)
        } else {
            (&bad, &good)
        };
        verify(&request, a, b, Some(&bad));
    }
}
