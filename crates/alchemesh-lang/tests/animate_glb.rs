//! The animation of a `.glb`, read as another program reads it: from the bytes of the file.
//!
//! At each moment the file of a scene that moves has to show the same as the file of a still scene, whose
//! script has the number of that moment.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use serde_json::Value;
use std::collections::BTreeMap;

struct File {
    root: Value,
    binary: Vec<u8>,
}

type Matrix = [[f64; 4]; 3];

impl File {
    fn of(script: &str) -> Self {
        let mut scene = Scene::new();
        eval_script(&mut scene, Dialect::Pipe, script).unwrap_or_else(|why| panic!("{why}\n{script}"));
        let glb = scene.posed().export_scene_glb_bytes(true).expect("the scene is written");
        let number = |at: usize| u32::from_le_bytes(glb[at..at + 4].try_into().expect("four bytes")) as usize;
        let json = number(12);
        assert_eq!(number(8), glb.len(), "the size in the header");
        assert_eq!(number(20 + json), glb.len() - 28 - json, "the size of the binary chunk");
        let root: Value = serde_json::from_slice(&glb[20..20 + json]).expect("the JSON is valid");
        assert_eq!(root["buffers"][0]["byteLength"], glb.len() - 28 - json);
        Self { root, binary: glb[28 + json..].to_vec() }
    }

    fn numbers(&self, accessor: &Value) -> Vec<Vec<f64>> {
        let accessor = &self.root["accessors"][accessor.as_u64().expect("an accessor") as usize];
        let view = &self.root["bufferViews"][accessor["bufferView"].as_u64().expect("a number") as usize];
        let width = match accessor["type"].as_str().expect("a text") { "SCALAR" => 1, "VEC3" => 3, _ => 4 };
        let (start, count) = (view["byteOffset"].as_u64().expect("a number") as usize, accessor["count"].as_u64().expect("a number") as usize);
        assert_eq!(start % 4, 0);
        assert_eq!(view["byteLength"].as_u64().expect("a number") as usize, count * width * 4);
        let number = |at: usize| f64::from(f32::from_le_bytes(self.binary[start + 4 * at..][..4].try_into().expect("four bytes")));
        (0..count).map(|item| (0..width).map(|side| number(item * width + side)).collect()).collect()
    }

    fn channels(&self) -> &[Value] {
        self.root["animations"][0]["channels"].as_array().map_or(&[], Vec::as_slice)
    }

    /// The value that a player gives to a node, on a key of the animation or half way between two.
    fn value(&self, node: usize, path: &str, second: f64, default: &[f64]) -> Vec<f64> {
        let animated = self.channels().iter().find(|channel| channel["target"]["node"] == node && channel["target"]["path"] == path);
        let Some(channel) = animated else {
            return self.root["nodes"][node][path].as_array().map_or(default.to_vec(), |list| list.iter().map(|side| side.as_f64().expect("a number")).collect());
        };
        let sampler = &self.root["animations"][0]["samplers"][channel["sampler"].as_u64().expect("a number") as usize];
        assert_eq!(sampler["interpolation"], "LINEAR");
        let seconds = self.numbers(&sampler["input"]);
        let values = self.numbers(&sampler["output"]);
        assert_eq!(values.len(), seconds.len());
        let after = seconds.iter().position(|key| key[0] > second - 1e-5).expect("the animation is not over");
        if (seconds[after][0] - second).abs() < 1e-5 {
            return values[after].clone();
        }
        let before = after - 1;
        assert!((seconds[before][0] + seconds[after][0] - 2.0 * second).abs() < 1e-5, "the second is half way");
        let mut value: Vec<f64> = values[before].iter().zip(&values[after]).map(|(a, b)| (a + b) / 2.0).collect();
        if path == "rotation" {
            let length = value.iter().map(|side| side * side).sum::<f64>().sqrt();
            value.iter_mut().for_each(|side| *side /= length);
        }
        value
    }

    fn matrix(&self, node: usize, second: f64) -> Matrix {
        let [t, q, s] = [("translation", &[0.; 3][..]), ("rotation", &[0., 0., 0., 1.]), ("scale", &[1.; 3])].map(|(path, default)| self.value(node, path, second, default));
        let (x, y, z, w) = (q[0], q[1], q[2], q[3]);
        assert!((x * x + y * y + z * z + w * w - 1.0).abs() < 1e-5, "a turn has length 1");
        let turn = [
            [1. - 2. * (y * y + z * z), 2. * (x * y - z * w), 2. * (x * z + y * w)],
            [2. * (x * y + z * w), 1. - 2. * (x * x + z * z), 2. * (y * z - x * w)],
            [2. * (x * z - y * w), 2. * (y * z + x * w), 1. - 2. * (x * x + y * y)],
        ];
        std::array::from_fn(|row| [turn[row][0] * s[0], turn[row][1] * s[1], turn[row][2] * s[2], t[row]])
    }

    fn walk(&self, node: usize, second: f64, parent: &Matrix, found: &mut BTreeMap<String, Vec<[f64; 3]>>) {
        let own = self.matrix(node, second);
        let whole: Matrix = std::array::from_fn(|row| std::array::from_fn(|column| {
            (0..3).map(|k| parent[row][k] * own[k][column]).sum::<f64>() + if column == 3 { parent[row][3] } else { 0.0 }
        }));
        let json = &self.root["nodes"][node];
        let mut points = Vec::new();
        if let Some(mesh) = json["mesh"].as_u64() {
            for primitive in self.root["meshes"][mesh as usize]["primitives"].as_array().expect("a list") {
                points.extend(self.numbers(&primitive["attributes"]["POSITION"]));
            }
        } else if json.get("camera").is_some() {
            points = vec![vec![0.0, 0.0, 0.0], vec![0.0, 0.0, -1.0], vec![0.0, 1.0, 0.0]];
        }
        if !points.is_empty() {
            let placed = points.iter().map(|p| std::array::from_fn(|row| whole[row][0] * p[0] + whole[row][1] * p[1] + whole[row][2] * p[2] + whole[row][3]));
            found.insert(json["name"].as_str().expect("a text").to_string(), placed.collect());
        }
        for child in json["children"].as_array().into_iter().flatten() {
            self.walk(child.as_u64().expect("a number") as usize, second, &whole, found);
        }
    }

    /// The box of every part, copy and camera, in the world of the file.
    fn boxes(&self, second: f64) -> BTreeMap<String, [[f64; 3]; 2]> {
        let mut found = BTreeMap::new();
        for node in self.root["scenes"][0]["nodes"].as_array().expect("a list") {
            self.walk(node.as_u64().expect("a number") as usize, second, &[[1., 0., 0., 0.], [0., 1., 0., 0.], [0., 0., 1., 0.]], &mut found);
        }
        let side = |points: &[[f64; 3]], pick: fn(f64, f64) -> f64| std::array::from_fn(|axis| points.iter().map(|point| point[axis]).reduce(pick).expect("a point"));
        found.into_iter().map(|(name, points)| (name, [side(&points, f64::min), side(&points, f64::max)])).collect()
    }
}

/// `scale` is the size of the scene in meters.
fn assert_same_file(script: &str, animate: &str, still: impl Fn(f64) -> String, seconds: &[f64], scale: f64) -> File {
    let moving = File::of(&script.replace("TIME", animate));
    for second in seconds {
        let (now, expected) = (moving.boxes(*second), File::of(&script.replace("TIME", &still(*second))).boxes(0.0));
        assert_eq!(now.keys().collect::<Vec<_>>(), expected.keys().collect::<Vec<_>>());
        for (name, sides) in &now {
            let far = sides.iter().flatten().zip(expected[name].iter().flatten()).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
            assert!(far < 1e-5 * scale, "{name} is {far} m away at {second} s: {sides:?} is not {:?}", expected[name]);
        }
    }
    moving
}

#[test]
fn a_file_of_the_piston_moves_as_its_formulas() {
    let script = include_str!("scenes/piston.alchemesh");
    let seconds = [0.0, 0.5, 1.0, 2.0, 3.5, 5.0, 6.0];

    let file = assert_same_file(script, "animate(0, 360, seconds=6)", |second| format!("{}", second * 60.0), &seconds, 0.1);

    assert_eq!(file.root["animations"].as_array().map(Vec::len), Some(1));
    // Two parts turn and go, three only go, and two stand still.
    assert_eq!(file.channels().len(), 2 * 2 + 3);
}

#[test]
fn joints_groups_pivots_copies_and_the_camera_move_in_a_file() {
    let script = r#"
units("cm")
turn = TIME
arm = box(1, 1, 6, at=(0, 0, 3)) | group("robot/arm", pivot="base") | pivot("base")
joint("shoulder", "arm", at=(0, 0, 0))
aim("shoulder", (sin(rad(turn)), 0, cos(rad(turn))), along=(0, 0, 1))
wheel = cyl(2, 1) | move(5, 0, 0) | rot(0, 0, turn) | group("robot", pivot="center")
inst(box(1, 2, 3), at=[(0, 0, 0), (4, 0, 0)], rot=[(0, 0, 0), (0, 30, 0)], name="leaf") | rot(0, turn, 0) | move(0, 9, 0)
ball = box(1, 2, 3) | scale(1 + turn / 45) | move(-9, 0, 0)
camera(eye=(0, -30, 10), target=(turn / 10, 0, 0), name="eye")
"#;
    assert_same_file(script, "animate(0, 90, seconds=1)", |second| format!("{}", 90.0 * second), &[0.0, 0.1, 0.5, 0.8, 1.0], 0.1);
}

/// The wheel of a car is far from the middle of the scene, and it must not shake on its axle.
#[test]
fn a_wheel_far_away_turns_on_its_axle_between_two_moments() {
    let script = r#"
units("mm")
wheel = cyl(300, 60, segs=36) | rot(90, 0, 0) | rot(0, TIME, 0) | move(5000, 0, 300)
spare = cyl(300, 60, segs=36) | rot(90, 0, 0) | move(-5000, 0, 300)
_blade = box(300, 10, 40)
inst(_blade, at=[(0, 0, 0)], name="blade") | rot(0, 0, TIME) | move(0, 7000, 0)
"#;
    let still = |second: f64| format!("{}", 720.0 * second);
    let seconds = [0.0, 1.0 / 60.0, 3.0 / 60.0, 0.5, 59.0 / 60.0];

    let file = assert_same_file(script, "animate(0, 720, seconds=1)", still, &seconds, 5.0);

    // The spare one is the same wheel, so its mesh is in the file once.
    let mesh_of = |name: &str| file.root["nodes"].as_array().expect("a list").iter().find(|node| node["name"] == name).expect("a node")["mesh"].clone();
    assert_eq!(mesh_of("wheel"), mesh_of("spare"));
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &script.replace("TIME", "animate(0, 720, seconds=1)")).expect("the script runs");
    for second in seconds {
        let mut expected = Scene::new();
        eval_script(&mut expected, Dialect::Pipe, &script.replace("TIME", &still(second))).expect("the script runs");
        let now = scene.at(second);
        for (now, expected) in now.placed_nodes().zip(expected.placed_nodes()) {
            let [now_at, expected_at] = [now, expected].map(|node| node.trs.transform_mesh(node.mesh).aabb());
            let far = (now_at.min - expected_at.min).len().max((now_at.max - expected_at.max).len());
            assert!(far < 0.05, "{} is {far} mm away at {second} s", now.name);
        }
    }
}

#[test]
fn a_still_scene_has_no_animation() {
    assert!(File::of("a = box(1, 1, 1)\n").root.get("animations").is_none());
}

/// What a player has for a node: the seconds and the values of its keys, and how it goes between them.
fn keys(file: &File, name: &str, path: &str) -> (Vec<f64>, Vec<Vec<f64>>, String) {
    let nodes = file.root["nodes"].as_array().expect("a list");
    let node = nodes.iter().position(|node| node["name"] == name).expect("a node");
    let channel = file.channels().iter().find(|channel| channel["target"]["node"] == node && channel["target"]["path"] == path).expect("it moves");
    let sampler = &file.root["animations"][0]["samplers"][channel["sampler"].as_u64().expect("a number") as usize];
    let seconds = file.numbers(&sampler["input"]).concat();
    assert!(seconds.windows(2).all(|pair| pair[0] < pair[1]), "a file has its keys in order: {seconds:?}");
    let limits = &file.root["accessors"][sampler["input"].as_u64().expect("a number") as usize];
    assert_eq!(limits["max"][0].as_f64().expect("a number") as f32, *seconds.last().expect("a key") as f32);
    (seconds, file.numbers(&sampler["output"]), sampler["interpolation"].as_str().expect("a text").to_string())
}

const SHOTS: &str = r#"
units("m")
x = animate(keys=[(0, 0), (1.37, 6), (2.2, 2), (3, 2)], ease="hold")
slow = animate(0, 1, seconds=3)
sign = box(1, 1, 1) | move(x, 0, 0)
cart = box(1, 1, 1) | move(x + slow, 0, 0)
bird = box(1, 1, 1) | move(0, slow, 0)
camera(eye=(x, -9, 3), target=(x, 0, 3), name="eye")
"#;

#[test]
fn what_only_jumps_has_one_key_for_each_place() {
    let file = File::of(SHOTS);
    for name in ["sign", "eye"] {
        let (seconds, places, way) = keys(&file, name, "translation");
        assert_eq!(way, "STEP");
        assert_eq!(seconds.iter().map(|second| (second * 1e4).round() / 1e4).collect::<Vec<_>>(), [0.0, 1.37, 2.2, 3.0]);
        assert_eq!(places.iter().map(|place| place[0].round()).collect::<Vec<_>>(), [0.0, 6.0, 2.0, 2.0]);
    }
}

#[test]
fn what_also_moves_has_a_key_right_before_the_cut_and_one_on_it() {
    let file = File::of(SHOTS);
    let (seconds, places, way) = keys(&file, "cart", "translation");
    assert_eq!(way, "LINEAR");
    assert_eq!(seconds.len(), 91 + 2 * 2 - 1, "2.2 s is one of the moments");
    for (cut, before, after) in [(1.37, 0.0, 6.0), (2.2, 6.0, 2.0)] {
        let at = seconds.iter().position(|second| (second - cut).abs() < 1e-6 && *second as f32 >= cut as f32).expect("the cut");
        assert!((seconds[at] - seconds[at - 1] - 5e-4).abs() < 1e-6, "{} s", seconds[at] - seconds[at - 1]);
        assert!((places[at - 1][0] - before - cut / 3.0).abs() < 2e-4, "{:?}", places[at - 1]);
        assert!((places[at][0] - after - cut / 3.0).abs() < 1e-4, "{:?}", places[at]);
    }
    let (_, _, way) = keys(&file, "bird", "translation");
    assert_eq!(way, "LINEAR");
}

/// Blender makes one key of two that are less than a hundredth of a frame apart, which is 0.42 ms at 24 frames in a second.
#[test]
fn no_two_keys_around_a_cut_are_too_close_for_another_program() {
    for cut in [1.37, 1.3997, 1.4, 1.4003, 1.4008, 1.4331, 2.0] {
        let file = File::of(&format!(
            "slow = animate(0, 1, seconds=3)\ncart = box(1, 1, 1) | move(animate(keys=[(0, 0), ({cut}, 6), (3, 6)], ease=\"hold\") + slow, 0, 0)\n"
        ));
        let (seconds, places, _) = keys(&file, "cart", "translation");
        assert!(seconds.windows(2).all(|pair| pair[1] - pair[0] > 4.3e-4), "{cut}: {seconds:?}");
        let at = seconds.iter().position(|second| (second - cut).abs() < 1e-6).expect("the cut");
        // Every key is on the one path or on the other.
        for (key, (second, place)) in seconds.iter().zip(&places).enumerate() {
            let there = second / 3.0 + if key < at { 0.0 } else { 6.0 };
            assert!((place[0] - there).abs() < 3e-4, "{cut}: {} at {second} s and not {there}", place[0]);
        }
        assert_eq!(seconds.last(), Some(&3.0));
    }
    // Cuts that are closer than that are still in order.
    keys(&File::of("slow = animate(0, 1, seconds=2)\ncart = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 6), (1.0002, 3), (2, 3)], ease=\"hold\") + slow, 0, 0)\n"), "cart", "translation");
}

/// Two keys that are close together say the same as "hold".
#[test]
fn a_cut_of_two_keys_has_no_place_between_them_in_a_file() {
    let file = File::of("a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1.395, 0), (1.405, 6), (3, 6)]), 0, 0) | rot(0, 0, animate(keys=[(0, 0), (1.395, 0), (1.405, 90), (3, 90)]))\n");
    let (seconds, places, way) = keys(&file, "a", "translation");
    assert_eq!((way.as_str(), seconds.len(), places.len()), ("STEP", 3, 3));
    assert!((seconds[1] - 1.405).abs() < 1e-6);
}

#[test]
fn a_file_without_a_cut_is_the_one_of_before() {
    for script in [include_str!("scenes/piston.alchemesh").replace("TIME", "animate(0, 360, seconds=6)"), "a = box(1, 1, 1) | move(animate(keys=[(0, 0), (1, 5), (1.05, 6), (2, 6)]), 0, 0)\n".to_string()] {
        let file = File::of(&script);
        let samplers = file.root["animations"][0]["samplers"].as_array().expect("a list");
        assert!(samplers.iter().all(|sampler| sampler["interpolation"] == "LINEAR" && sampler["input"] == samplers[0]["input"]));
    }
}
