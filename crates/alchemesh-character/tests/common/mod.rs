//! An arm of two bones beside a door with a knob, written number by number.
//!
//! The shoulder is at (0, 0, 0), the elbow at (3, 0, 0) and the wrist at (7, 0, 0), so the arm has the
//! lengths 3 and 4. The door turns around the Y axis at (2, 0, -4), and its knob is at (4, 1, 0).

#![allow(dead_code, reason = "each test file uses a part of it")]

use alchemesh_character::{Contact, Hold, Key, Motion, Part};
use serde_json::{json, Value};

#[derive(Default)]
struct File {
    bytes: Vec<u8>,
    views: Vec<Value>,
    accessors: Vec<Value>,
}

impl File {
    fn put(&mut self, bytes: Vec<u8>, component: u32, kind: &str, width: usize) -> usize {
        let size = if component == 5126 { 4 } else { 1 };
        self.views.push(json!({"buffer": 0, "byteOffset": self.bytes.len(), "byteLength": bytes.len()}));
        self.accessors.push(json!({"bufferView": self.views.len() - 1, "componentType": component, "count": bytes.len() / size / width, "type": kind}));
        self.bytes.extend(bytes);
        self.bytes.resize(self.bytes.len().next_multiple_of(4), 0);
        self.accessors.len() - 1
    }

    fn floats(&mut self, kind: &str, width: usize, values: &[f32]) -> usize {
        self.put(values.iter().flat_map(|value| value.to_le_bytes()).collect(), 5126, kind, width)
    }
}

/// The quaternion of a turn around Y, in degrees.
pub fn yaw(degrees: f64) -> [f64; 4] {
    let half = degrees.to_radians() / 2.0;
    [0.0, half.sin(), 0.0, half.cos()]
}

const HALF: f32 = std::f32::consts::FRAC_1_SQRT_2;

/// The file, after `change` had a look at its JSON.
pub fn arm(change: impl FnOnce(&mut Value)) -> Vec<u8> {
    let mut file = File::default();
    // At the elbow, between the two bones; at the wrist; and on the palm, 0.5 below the wrist.
    let points = file.floats("VEC3", 3, &[3.0, 0.2, 0.0, 7.0, 0.0, 0.0, 7.0, -0.5, 0.0]);
    let smile = file.floats("VEC3", 3, &[0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0]);
    let bones = file.put(vec![0, 1, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0], 5121, "VEC4", 4);
    let weights = file.floats("VEC4", 4, &[0.5, 0.5, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0]);
    let back = |x: f32| [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -x, 0.0, 0.0, 1.0];
    let inverse = file.floats("MAT4", 16, &[back(0.0), back(3.0), back(7.0)].concat());
    let second = file.floats("SCALAR", 1, &[0.0, 1.0]);
    // 90 degrees around Z, written with the far sign. A viewer goes the short way.
    let bend = file.floats("VEC4", 4, &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -HALF, -HALF]);
    let face = file.floats("SCALAR", 1, &[0.0, 1.0]);
    let slide = file.floats("VEC3", 3, &[0.0, 0.0, 0.0, 5.0, 0.0, 0.0]);
    let hop = file.floats("VEC3", 3, &[[0.0; 9], [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0]].concat());
    let long = file.floats("SCALAR", 1, &[0.0, 1.0, 2.0, 4.0]);
    let door = file.floats("VEC4", 4, &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.258_819_04, 0.0, 0.965_925_8, 0.0, 0.258_819_04, 0.0, 0.965_925_8]);

    // For the tests of scale: twice as large after a second, the same along the three axes. It is the last accessor.
    file.floats("VEC3", 3, &[1.0, 1.0, 1.0, 2.0, 2.0, 2.0]);

    let sampler = |input, output, way: &str| json!({"input": input, "output": output, "interpolation": way});
    let channel = |sampler, node, path: &str| json!({"sampler": sampler, "target": {"node": node, "path": path}});
    let mut gltf = json!({
        "asset": {"version": "2.0"},
        "extras": {"made": "by hand"},
        "scene": 0,
        "scenes": [{"nodes": [0, 4, 6]}],
        "nodes": [
            {"name": "shoulder", "children": [1]},
            {"name": "elbow", "translation": [3, 0, 0], "children": [2]},
            {"name": "wrist", "translation": [4, 0, 0], "children": [3]},
            {"name": "watch", "translation": [0, 0.5, 0], "extras": {"keep": true}},
            {"name": "door", "translation": [2, 0, -4], "children": [5]},
            {"name": "knob", "translation": [2, 1, 4]},
            {"name": "body", "mesh": 0, "skin": 0},
        ],
        "meshes": [{"name": "body", "weights": [0], "extras": {"targetNames": ["smile"]}, "primitives": [{
            "attributes": {"POSITION": points, "JOINTS_0": bones, "WEIGHTS_0": weights},
            "targets": [{"POSITION": smile}],
            "material": 0,
        }]}],
        "materials": [{"name": "skin", "pbrMetallicRoughness": {"baseColorFactor": [0.8, 0.4, 0.3, 1]}}],
        "skins": [{"joints": [0, 1, 2], "inverseBindMatrices": inverse}],
        "animations": [
            {"name": "bend", "samplers": [sampler(second, bend, "LINEAR"), sampler(second, face, "LINEAR")],
             "channels": [channel(0, 1, "rotation"), channel(1, 6, "weights")]},
            {"name": "steps", "samplers": [sampler(second, slide, "STEP"), sampler(second, hop, "CUBICSPLINE")],
             "channels": [channel(0, 0, "translation"), channel(1, 3, "translation")]},
            {"name": "open", "samplers": [sampler(long, door, "LINEAR")], "channels": [channel(0, 4, "rotation")]},
        ],
        "accessors": file.accessors,
        "bufferViews": file.views,
        "buffers": [{"byteLength": file.bytes.len()}],
    });
    change(&mut gltf);

    pack(gltf, file.bytes)
}

fn pack(gltf: Value, bytes: Vec<u8>) -> Vec<u8> {
    let mut text = gltf.to_string().into_bytes();
    text.resize(text.len().next_multiple_of(4), b' ');
    let mut glb = Vec::from(*b"glTF");
    for number in [2, 28 + text.len() + bytes.len(), text.len()] {
        glb.extend((number as u32).to_le_bytes());
    }
    glb.extend(b"JSON");
    glb.extend(text);
    glb.extend((bytes.len() as u32).to_le_bytes());
    glb.extend(b"BIN\0");
    glb.extend(bytes);
    glb
}

/// The wrist takes the knob from second 1 to second 2, while the door opens by 30 degrees.
pub fn holding() -> Motion {
    let knob = Some(Hold { on: Some("knob".into()), at: [0.0; 3], turn: None });
    let key = |time, hold: &Option<Hold>| Key { time, hold: hold.clone(), lift: None };
    Motion {
        clips: vec![Part {
            clip: "open".into(),
            repeats: false,
            carries: Vec::new(),
            contacts: vec![Contact {
                name: "hand on the knob".into(),
                joints: ["shoulder", "elbow", "wrist"].map(String::from),
                bend: [0.0, -1.0, 0.0],
                bend_on: None,
                point: [0.0; 3],
                roll: None,
                keys: vec![key(0.0, &None), key(1.0, &knob), key(2.0, &knob), key(3.0, &None)],
            }],
        }],
    }
}

/// A sleeve and two studs on an arm that nobody has moved yet, as an export of a scene has them: groups
/// for the bones, no skin and no clip.
///
/// The elbow is at (3, 0, 0). Both studs share a mesh with its points at (0, 0, 0) and (1, 0, 0), and the
/// one called `patch` is turned by 90 degrees around Z, twice as long along its X and at (2, 0, 0).
pub fn still(change: impl FnOnce(&mut Value)) -> Vec<u8> {
    let mut file = File::default();
    let sleeve = file.floats("VEC3", 3, &[2.5, 0.2, 0.0, 3.0, 0.2, 0.0, 7.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    let up = file.floats("VEC3", 3, &[[0.0, 1.0, 0.0]; 4].concat());
    let stud = file.floats("VEC3", 3, &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0]);
    let slant = file.floats("VEC3", 3, &[[0.6, 0.8, 0.0]; 3].concat());
    let half = f64::from(HALF);
    let mut gltf = json!({
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [
            {"name": "arm", "children": [1, 2, 5]},
            {"name": "forearm", "translation": [3, 0, 0], "children": [3, 4]},
            {"name": "sleeve", "mesh": 0},
            {"name": "stud", "mesh": 1, "translation": [1, 0, 0], "scale": [2, 2, 2]},
            {"name": "end"},
            {"name": "patch", "mesh": 1, "translation": [2, 0, 0], "rotation": [0, 0, half, half], "scale": [2, 1, 1]},
        ],
        "meshes": [
            {"name": "sleeve", "primitives": [{"attributes": {"POSITION": sleeve, "NORMAL": up}, "material": 0}]},
            {"name": "stud", "primitives": [{"attributes": {"POSITION": stud, "NORMAL": slant}, "material": 0}]},
        ],
        "materials": [{"name": "cloth"}],
        "accessors": file.accessors,
        "bufferViews": file.views,
        "buffers": [{"byteLength": file.bytes.len()}],
    });
    change(&mut gltf);
    pack(gltf, file.bytes)
}
