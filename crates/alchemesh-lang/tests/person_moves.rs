//! `person(moves=[...])`: what the engine shows and writes at each moment, against the body that
//! `alchemesh-person` bends by itself.

use alchemesh_core::math::Vec3;
use alchemesh_core::screen::Screen;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use alchemesh_person::{Body, Move, Pose, Shape, Shaped};
use serde_json::Value;
use std::sync::LazyLock;

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack"));

fn run(script: &str) -> Result<Scene, String> {
    alchemesh_core::made::make_with(|name| Ok(BODY.answer(name.trim_start_matches("person:"))));
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, script).map(|_| scene)
}

/// The face of `person()` at rest.
fn shaped(height: f64) -> Shaped {
    let face = [("smile", 0.3)].map(|(name, share)| (name.to_string(), share)).to_vec();
    BODY.shape(&Shape { height, expression: face, ..Shape::default() }).expect("a body")
}

/// Where the vertices under the neck are at a moment, by the body alone. The face has its own rest.
fn body_at(height: f64, moves: &[Move], moment: usize, place: impl Fn(Vec3) -> Vec3) -> Vec<Vec3> {
    let shaped = shaped(height);
    let play = BODY.play(&shaped, moves);
    let pose = &play[moment.min(play.len() - 1)];
    BODY.bend(&shaped, &BODY.motions(&shaped, pose)).into_iter().map(place).collect()
}

/// The vertices whose place does not hang on the face.
fn under_the_neck(height: f64) -> Vec<usize> {
    let shaped = shaped(height);
    (0..shaped.verts.len()).filter(|at| shaped.verts[*at].z < 0.8 * height).collect()
}

fn far(ours: &[Vec3], theirs: &[Vec3], which: &[usize]) -> f64 {
    assert_eq!(ours.len(), theirs.len());
    which.iter().map(|at| (ours[*at] - theirs[*at]).len()).fold(0.0, f64::max)
}

const VISIT: &str = r#"moves=[("walk", (4, 2, 0)), ("turn", -90), ("wave", 1.5)]"#;

#[test]
fn a_person_does_in_the_scene_what_the_body_does_alone() {
    // At (1, 2) and looking along +x, the point (4, 2) is three metres ahead.
    let scene = run(&format!("ana = person(height=1.6, at=(1, 2, 0), turn=90, {VISIT})")).expect("a person");
    let moves = [Move::Walk([0.0, -3.0]), Move::Turn(-90.0_f64.to_radians()), Move::Wave(1.5)];
    let there = |p: Vec3| Vec3::new(1.0 - p.y, 2.0 + p.x, p.z);

    let which = under_the_neck(1.6);
    for moment in [0, 7, 40, 95, 140, 100_000] {
        let now = scene.at(moment as f64 / Body::MOMENTS);
        let ours = now.merged_mesh(Some("ana")).expect("the person");
        let off = far(&ours.verts, &body_at(1.6, &moves, moment, there), &which);
        assert!(off < 2e-5, "moment {moment}: {off}");
    }
}

#[test]
fn a_person_takes_every_pose_by_its_name_and_stays_in_it_at_the_end() {
    for name in Pose::names().filter(|name| !["walk", "wave"].contains(name)) {
        let scene = run(&format!("ana = person(height=1.6, at=(1, 2, 0), turn=90, moves=[(\"{name}\", 0.5)])")).expect("a person");
        let ours = scene.at(1000.0).merged_mesh(Some("ana")).expect("the person");
        let there = |p: Vec3| Vec3::new(1.0 - p.y, 2.0 + p.x, p.z);
        let off = far(&ours.verts, &body_at(1.6, &[Move::Pose(name, 0.5)], 100_000, there), &under_the_neck(1.6));
        assert!(off < 2e-5, "{name}: {off}");
    }
}

#[test]
fn a_walk_ends_at_the_point_of_the_scene_in_every_unit() {
    let scene = run("units(\"cm\")\nana = person(at=(100, 0, 0), turn=30, moves=[(\"walk\", (-120, 80, 0))])").expect("a person");
    let end = scene.at(1000.0);
    let bounds = end.get_invariants("ana").expect("a part");
    let middle = |axis: usize| 0.5 * (bounds.bbox_min[axis] + bounds.bbox_max[axis]);
    assert!((middle(0) + 120.0).abs() < 12.0 && (middle(1) - 80.0).abs() < 12.0, "{bounds:?}");
}

#[test]
fn a_look_goes_to_the_point_of_the_scene_in_every_unit_and_on_every_floor() {
    // At (1, 2) and looking along +x, the point is three metres ahead, one to the left and 1.6 over the floor.
    let scene = run("units(\"cm\")\nana = person(height=1.6, at=(100, 200, 30), turn=90, moves=[(\"look\", (400, 300, 190)), (\"stop\", 1)])").expect("a person");
    let there = |p: Vec3| Vec3::new(1.0 - p.y, 2.0 + p.x, p.z + 0.3) * 100.0;
    let alone = |moves: &[Move]| body_at(1.6, moves, 100_000, there);
    let ours = scene.at(1000.0).merged_mesh(Some("ana")).expect("the person");
    // The top of the head hangs little on the face: a tenth of a millimetre or two.
    let shaped = shaped(1.6);
    let top: Vec<usize> = (0..shaped.verts.len()).filter(|at| shaped.verts[*at].z > 0.96 * 1.6).collect();
    let looks = alone(&[Move::Look([1.0, -3.0, 1.6]), Move::Stop(1.0)]);
    assert!(far(&ours.verts, &looks, &top) < 0.05, "{}", far(&ours.verts, &looks, &top));
    assert!(far(&ours.verts, &alone(&[Move::Stop(1.0)]), &top) > 1.0);
}

#[test]
fn a_hand_goes_to_the_point_of_the_scene_in_every_unit_and_on_every_floor() {
    // At (1, 2) and looking along +x, the point is 0.4 m ahead, 0.25 to the left and 1.1 over the floor.
    let scene = run("units(\"cm\")\nana = person(height=1.6, at=(100, 200, 30), turn=90, moves=[(\"reach\", (140, 225, 140)), (\"stop\", 1)])").expect("a person");
    let there = |p: Vec3| Vec3::new(1.0 - p.y, 2.0 + p.x, p.z + 0.3) * 100.0;
    let ours = scene.at(1000.0).merged_mesh(Some("ana")).expect("the person");
    let alone = body_at(1.6, &[Move::Reach([0.25, -0.4, 1.1]), Move::Stop(1.0)], 100_000, there);
    assert!(far(&ours.verts, &alone, &under_the_neck(1.6)) < 2e-3);
    let near = ours.verts.iter().map(|p| (*p - Vec3::new(140.0, 225.0, 140.0)).len()).fold(f64::MAX, f64::min);
    assert!(near < 5.0, "the skin is {near:.1} cm from the point");
}

#[test]
fn the_answer_says_which_hand_reaches_and_how_far_it_stays_from_the_point() {
    let said = |moves: &str| {
        let script = format!("ana = person(moves=[{moves}])");
        let scene = run(&script).expect("a person");
        let warnings = eval_script(&mut Scene::new(), Dialect::Pipe, &script).expect("the same").warnings;
        (scene.motion_text().expect("words about the motion"), warnings.join("\n"))
    };
    let (text, warnings) = said("(\"reach\", (0.25, -0.4, 1.15)), (\"stop\", 1), (\"reach\", (-0.25, -0.4, 1.15))");
    assert!(text.contains("ana reaches with the left hand, then the right hand"), "{text}");
    assert_eq!(warnings, "");

    let (text, warnings) = said("(\"reach\", (0.25, -0.4, 1.15)), (\"reach\", (-0.2, -2, 1.4))");
    assert!(text.contains("left hand, then the right hand"), "{text}");
    let far: f64 = warnings.split(" m from").next().and_then(|start| start.rsplit(' ').next()).and_then(|far| far.parse().ok()).expect("how far");
    // An arm is some 0.7 m long, and the point is 2 m ahead.
    assert!((1.2..1.6).contains(&far) && warnings.contains("right hand") && !warnings.contains("left hand"), "{warnings}");

    assert!(!said("(\"wave\", 1)").0.contains("reaches"));
}

#[test]
fn what_comes_after_the_person_moves_all_of_it_and_a_copy_does_the_same() {
    let scene = run("ana = person(moves=[(\"wave\", 2)]) | rot(0, 0, 90) | move(5, 0, 0)\ninst(ana, at=[(0, 3, 0)], name=\"twin\")").expect("a person");
    let now = scene.at(1.0);
    let there = |p: Vec3| Vec3::new(5.0 - p.y, p.x, p.z);
    let alone = body_at(1.7, &[Move::Wave(2.0)], 30, there);
    let which = under_the_neck(1.7);
    assert!(far(&now.merged_mesh(Some("ana")).expect("ana").verts, &alone, &which) < 2e-5);

    let copy = now.placed_nodes().nth(1).expect("a copy");
    let copied: Vec<Vec3> = copy.mesh.verts.iter().map(|p| copy.trs.apply_point(*p)).collect();
    let beside: Vec<Vec3> = alone.iter().map(|p| *p + Vec3::new(0.0, 3.0, 0.0)).collect();
    assert!(far(&copied, &beside, &which) < 2e-5);
}

#[test]
fn a_person_can_move_while_other_parts_do() {
    let scene = run("ana = person(moves=[(\"wave\", 1)])\nball = sphere(0.1) | move(animate(0, 2, seconds=3), 0, 0)").expect("a scene");
    let timeline = scene.timeline().expect("a motion");
    assert!((timeline.seconds - 3.0).abs() < 1e-9);
    let end = scene.at(3.0);
    assert!((end.get_invariants("ball").expect("a ball").bbox_max[0] - 2.1).abs() < 1e-3);
}

#[test]
fn a_moving_person_that_is_carried_goes_with_both_movements() {
    let scene = run("ana = person(moves=[(\"wave\", 2)]) | move(animate(0, 2, seconds=2), 0, 0)").expect("a scene");
    let there = |p: Vec3| p + Vec3::new(1.0, 0.0, 0.0);
    let now = scene.at(1.0);
    assert!(far(&now.merged_mesh(Some("ana")).expect("ana").verts, &body_at(1.7, &[Move::Wave(2.0)], 30, there), &under_the_neck(1.7)) < 2e-5);
}

#[test]
fn the_answer_says_who_moves_and_who_cannot() {
    let scene = run("ana = person(moves=[(\"wave\", 2)])").expect("a person");
    let text = scene.motion_text().expect("words about the motion");
    assert!(text.contains("2 s") && text.contains("ana"), "{text}");

    for edit in ["add(box(0.2, 0.2, 0.2) | move(2, 0, 0))", "add(box(0.5, 0.5, 0.1) | move(0, 0, 1))", "cut(box(1, 1, 0.1) | move(0, 0, 1))"] {
        let other = format!("ana = person(moves=[(\"wave\", 2)]) | {edit}");
        let scene = run(&other).expect("a person with another shape");
        let warnings = eval_script(&mut Scene::new(), Dialect::Pipe, &other).expect("the same").warnings;
        assert!(warnings.iter().any(|warning| warning.contains("'ana'") && warning.contains("stands still")), "{edit}: {warnings:?}");
        scene.export_scene_glb_bytes(true).expect("a file");
    }
}

#[test]
fn a_wrong_move_says_the_right_ones() {
    let why = |moves: &str| run(&format!("ana = person({moves})")).expect_err("an error");
    for (moves, words) in [
        ("moves=[(\"jump\", 2)]", "stand, sit, crouch"),
        ("moves=[(\"jump\", 2)]", "turn, look, reach, take, put, stop, talk, listen"),
        ("moves=[(\"sit\", (0, 1, 0))]", "takes seconds"),
        ("moves=[(\"sit\", 0)]", "more than 0"),
        ("moves=[(\"look\", 2)]", "look"),
        ("moves=[(\"reach\", 2)]", "reach"),
        ("moves=[(\"sit\", (0, 1, 0))]", "\"reach\""),
        ("moves=[(\"think\", 1), (\"reach\", (-0.25, -0.4, 1.15))]", "chin"),
        ("left_hand=(0.3, -0.4, 1.1), moves=[(\"reach\", (0.25, -0.4, 1.15))]", "left_hand="),
        ("moves=[(\"walk\", (2, 0, 1))]", "z = 1"),
        ("moves=[(\"wave\", 0)]", "more than 0"),
        ("moves=[(\"turn\", 900)]", "-360 to 360"),
        ("moves=[\"wave\"]", "(\"sit\", 2)"),
        ("moves=[(\"stop\", 500)]", "120 seconds"),
        ("moves=[(\"walk\", (90000000, 0, 0))]", "120 seconds"),
        ("pose=\"sit\", moves=[(\"wave\", 2)]", "pose=\"stand\""),
        ("at=[(0, 0, 0), (2, 0, 0)], moves=[(\"wave\", 2)]", "line of their own"),
    ] {
        let error = why(moves);
        assert!(error.contains(words) && error.contains("line 1"), "{moves}: {error}");
    }
    run("ana = person(moves=(\"wave\", 2))").expect("one move without a list");
    run("ana = person(moves=[])").expect("nobody has to move");
}

/// A `.glb` as another program plays it, from its bytes alone.
struct File {
    root: Value,
    binary: Vec<u8>,
}

type Matrix = [[f64; 4]; 4];

fn times(a: &Matrix, b: &Matrix) -> Matrix {
    std::array::from_fn(|row| std::array::from_fn(|column| (0..4).map(|k| a[row][k] * b[k][column]).sum()))
}

fn to_matrix(columns: &[f64]) -> Matrix {
    std::array::from_fn(|row| std::array::from_fn(|column| columns[4 * column + row]))
}

impl File {
    fn of(scene: &Scene) -> Self {
        let glb = scene.export_scene_glb_bytes(true).expect("a file");
        let json = u32::from_le_bytes(glb[12..16].try_into().expect("four bytes")) as usize;
        Self { root: serde_json::from_slice(&glb[20..20 + json]).expect("JSON"), binary: glb[28 + json..].to_vec() }
    }

    fn numbers(&self, accessor: &Value) -> Vec<Vec<f64>> {
        let accessor = &self.root["accessors"][accessor.as_u64().expect("an accessor") as usize];
        let view = &self.root["bufferViews"][accessor["bufferView"].as_u64().expect("a view") as usize];
        let width = match accessor["type"].as_str().expect("a type") { "SCALAR" => 1, "VEC3" => 3, "VEC4" => 4, _ => 16 };
        let start = view["byteOffset"].as_u64().unwrap_or(0) as usize + accessor["byteOffset"].as_u64().unwrap_or(0) as usize;
        let count = accessor["count"].as_u64().expect("a count") as usize;
        let one = |at: usize| match accessor["componentType"].as_u64() {
            Some(5121) => f64::from(self.binary[start + at]) / if accessor["normalized"] == true { 255.0 } else { 1.0 },
            _ => f64::from(f32::from_le_bytes(self.binary[start + 4 * at..][..4].try_into().expect("four bytes"))),
        };
        (0..count).map(|item| (0..width).map(|side| one(item * width + side)).collect()).collect()
    }

    /// Where every node is in the scene, on a moment of the animation.
    fn places(&self, moment: usize) -> Vec<Matrix> {
        let nodes = self.root["nodes"].as_array().expect("nodes");
        let mut own: Vec<[Vec<f64>; 3]> = nodes.iter().map(|node| {
            let read = |name: &str, usual: &[f64]| node[name].as_array().map_or(usual.to_vec(), |list| list.iter().map(|side| side.as_f64().expect("a number")).collect());
            [read("translation", &[0.0; 3]), read("rotation", &[0.0, 0.0, 0.0, 1.0]), read("scale", &[1.0; 3])]
        }).collect();
        for channel in self.root["animations"][0]["channels"].as_array().expect("channels") {
            let sampler = &self.root["animations"][0]["samplers"][channel["sampler"].as_u64().expect("a sampler") as usize];
            let values = self.numbers(&sampler["output"]);
            let path = ["translation", "rotation", "scale"].iter().position(|path| channel["target"]["path"] == *path).expect("a path");
            own[channel["target"]["node"].as_u64().expect("a node") as usize][path] = values[moment.min(values.len() - 1)].clone();
        }
        let local = |[t, q, s]: &[Vec<f64>; 3]| -> Matrix {
            let (x, y, z, w) = (q[0], q[1], q[2], q[3]);
            let turn = [
                [1. - 2. * (y * y + z * z), 2. * (x * y - z * w), 2. * (x * z + y * w)],
                [2. * (x * y + z * w), 1. - 2. * (x * x + z * z), 2. * (y * z - x * w)],
                [2. * (x * z - y * w), 2. * (y * z + x * w), 1. - 2. * (x * x + y * y)],
            ];
            std::array::from_fn(|row| std::array::from_fn(|column| match (row, column) {
                (3, 3) => 1.0,
                (3, _) => 0.0,
                (_, 3) => t[row],
                _ => turn[row][column] * s[column],
            }))
        };
        let mut world = vec![[[0.0; 4]; 4]; nodes.len()];
        let ground: Matrix = to_matrix(&[1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.]);
        let mut left: Vec<(usize, Matrix)> = self.root["scenes"][0]["nodes"].as_array().expect("roots").iter().map(|node| (node.as_u64().expect("a node") as usize, ground)).collect();
        while let Some((node, parent)) = left.pop() {
            world[node] = times(&parent, &local(&own[node]));
            for child in nodes[node]["children"].as_array().into_iter().flatten() {
                left.push((child.as_u64().expect("a node") as usize, world[node]));
            }
        }
        world
    }

    /// The skin of a node at a moment, in metres with y up, as the format says: the node itself does not count.
    fn skin(&self, name: &str, moment: usize) -> Vec<Vec3> {
        let node = self.root["nodes"].as_array().expect("nodes").iter().find(|node| node["name"] == name).expect("the node");
        let skin = &self.root["skins"][node["skin"].as_u64().expect("a skin") as usize];
        let world = self.places(moment);
        let binds = self.numbers(&skin["inverseBindMatrices"]);
        let joints: Vec<Matrix> = skin["joints"].as_array().expect("joints").iter().zip(&binds).map(|(joint, bind)| times(&world[joint.as_u64().expect("a node") as usize], &to_matrix(bind))).collect();
        let mut out = Vec::new();
        for primitive in self.root["meshes"][node["mesh"].as_u64().expect("a mesh") as usize]["primitives"].as_array().expect("primitives") {
            let [at, of, parts] = ["POSITION", "JOINTS_0", "WEIGHTS_0"].map(|name| self.numbers(&primitive["attributes"][name]));
            assert_eq!([of.len(), parts.len()], [at.len(); 2]);
            for ((p, of), parts) in at.iter().zip(&of).zip(&parts) {
                assert!((parts.iter().sum::<f64>() - 1.0).abs() < 1e-6);
                let mut there = [0.0; 3];
                for (joint, part) in of.iter().zip(parts).filter(|(_, part)| **part > 0.0) {
                    let matrix = joints[*joint as usize];
                    for (row, there) in there.iter_mut().enumerate() {
                        *there += part * (matrix[row][0] * p[0] + matrix[row][1] * p[1] + matrix[row][2] * p[2] + matrix[row][3]);
                    }
                }
                out.push(Vec3::from_array(there));
            }
        }
        out
    }
}

/// The scene in the file has y up and metres.
fn in_file(p: Vec3, metres: f64) -> Vec3 {
    Vec3::new(p.x, p.z, -p.y) * metres
}

#[test]
fn a_file_plays_the_same_as_the_scene() {
    for (script, name, metres) in [
        (format!("floor = box(9, 9, 0.1, z0=-0.1)\nana = person(at=(1, 2, 0), turn=90, {VISIT})"), "ana", 1.0),
        ("ana = person(moves=[(\"sit\", 0.5), (\"walk\", (0, -1, 0))])".to_string(), "ana", 1.0),
        ("units(\"cm\")\nana = person(moves=[(\"walk\", (90, 0, 0)), (\"wave\", 1)]) | scale(1.1) | move(animate(0, 50, seconds=2), 0, 30)\ngroup(\"cast\", [\"ana\"])".to_string(), "ana", 0.01),
    ] {
        let scene = run(&script).expect("a scene");
        let file = File::of(&scene);
        // Each position of the file, by the vertices of the scene that are there on two moments.
        let at = |moment: usize| -> Vec<Vec3> {
            let now = scene.at(moment as f64 / Body::MOMENTS);
            now.merged_mesh(Some(name)).expect("the person").verts.iter().map(|p| in_file(*p, metres)).collect()
        };
        let (first, start) = (file.skin(name, 0), at(0));
        let cell = |p: Vec3| [p.x, p.y, p.z].map(|side| (side * 200.0).floor() as i64);
        let mut cells = std::collections::HashMap::<[i64; 3], Vec<usize>>::new();
        for (vert, p) in start.iter().enumerate() {
            cells.entry(cell(*p)).or_default().push(vert);
        }
        let near: Vec<Vec<usize>> = first.iter().map(|p| {
            let [x, y, z] = cell(*p);
            let around = (0..27).filter_map(|n| cells.get(&[x + n % 3 - 1, y + n / 3 % 3 - 1, z + n / 9 - 1])).flatten();
            around.copied().filter(|vert| (start[*vert] - *p).len() < 1e-5).collect()
        }).collect();
        assert!(near.iter().all(|near| !near.is_empty()), "every position of the file is one of the scene at the start");
        for moment in [13, 38, 61] {
            let (ours, theirs) = (at(moment), file.skin(name, moment));
            let off = theirs.iter().zip(&near).map(|(p, near)| near.iter().map(|vert| (ours[*vert] - *p).len()).fold(f64::MAX, f64::min)).fold(0.0, f64::max);
            assert!(off < 3e-5, "moment {moment}: {off}\n{script}");
        }
    }
}

#[test]
fn a_file_has_one_skeleton_for_each_person_with_names_that_somebody_can_read() {
    let scene = run("ana = person(moves=[(\"wave\", 1)])\nleo = person(height=1.9, at=(1, 0, 0), moves=[(\"stop\", 1)])\ninst(ana, at=[(0, 3, 0)], name=\"twin\")").expect("three people");
    let file = File::of(&scene);
    assert_eq!(file.root["skins"].as_array().expect("skins").len(), 3);
    let joints = file.root["skins"][0]["joints"].as_array().expect("joints");
    let name = |joint: &Value| file.root["nodes"][joint.as_u64().expect("a node") as usize]["name"].as_str().expect("a name").to_string();
    let names: Vec<String> = joints.iter().map(name).collect();
    assert!(["hips", "left_hand", "right_knee", "head"].iter().all(|known| names.iter().any(|name| name == known)), "{names:?}");
    // A still person stays a plain mesh.
    let still = File::of(&run("ana = person()").expect("a person"));
    assert!(still.root["skins"].is_null() && still.root["animations"].is_null());
}

#[test]
fn a_player_gets_the_people_in_the_order_of_the_scene_every_time() {
    // `zoe` comes first in the script, and the parts of a scene go by their names.
    let people = ["zoe", "ana", "bea", "caio", "davi"];
    let script: Vec<String> = people.iter().enumerate().map(|(i, name)| format!("{name} = person(height={}, at=({i}, 0, 0), moves=[(\"stop\", 1)])", 1.6 + 0.05 * i as f64)).collect();
    let scene = run(&script.join("\n")).expect("five people");
    // By chance the right order would come once in 120 times.
    for round in 0..5 {
        let mut screen = Screen::default();
        // The second time every body is known already.
        for look in 0..2 {
            let shown = screen.show(&scene);
            let name = |mesh: &str| shown.nodes.iter().find(|node| node.mesh == mesh).expect("the mesh of a node").name.clone();
            let names: Vec<String> = screen.performance().people.iter().map(|person| name(&person.mesh)).collect();
            assert_eq!(names, ["ana", "bea", "caio", "davi", "zoe"], "round {round}, look {look}");
        }
    }
}
